import { client } from "./client.js";
import { readChatGPTSubscription } from "./chatgpt-subscription.js";
import { readClaudeSubscription } from "./claude-subscription.js";
import { boolEnv, debugLog, nowUnixNano, toStringValue } from "./common.js";
import { createConversation } from "./conversation.js";
import { getApiKey } from "./config.js";
import { addActiveThread, removeActiveThread } from "./active-threads.js";
import { endFactRecord, linkRecord, startFactRecord, subscriptionAttributes } from "./facts.js";
import { getCheckedOutBranch, getGitDirectory, resolveCommitSha } from "./git.js";
import {
  bashOutput,
  commandMatchesKind,
  commitShortShas,
  isLinearTool,
  linearTicketIds,
  pullRequestUrl,
} from "./links.js";
import { isFactsMode } from "./mode.js";
import { sendLogRecords, sendSpans } from "./otlp.js";
import { buildChatSpan, buildRootSpan, buildToolSpan } from "./spans.js";
import { deleteSessionState, loadSessionState, pruneStaleFiles, saveSessionState } from "./state.js";

const SESSION_END_TIMEOUT_MS = 1500;
const CLEANUP_LOOP_WAIT_MS = 1500;
const RESUBSCRIBE_MIN_DELAY_MS = 1000;
const RESUBSCRIBE_MAX_DELAY_MS = 30000;
const MAX_SESSION_DEPTH = 32;
const SPAN_FLUSH_THRESHOLD = 50;
const NEW_SESSION_WINDOW_MS = 60_000;
const ORQ_ROUTER_PATH = "/v3/router";
const REQUEST_KIND_HEADER = "x-orq-coding-request-kind";
const ROOT_SESSION_HEADER = "x-orq-coding-root-session-id";
const COMPACTION_KIND = "compaction";
// OpenCode names an MCP tool `<server>_<tool>`; the shared check knows only
// the `mcp__<server>__<tool>` form of Claude Code and Codex.
const OPENCODE_LINEAR_TOOL = /^linear/i;
const REFRESH_EVENT_TYPES = new Set([
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
]);
const SESSION_EVENT_TYPES = [
  "session.created",
  "session.deleted",
  "session.inbox.enqueued",
  ...REFRESH_EVENT_TYPES,
];
// Model steps of sessions that do not go through the orq router become chat
// spans; a routed step is left to the router's call.
const CONVERSATION_EVENT_TYPES = [
  "session.inbox.delivered",
  "session.inbox.cancelled",
  "session.step.started",
  "session.step.ended",
  "session.step.failed",
  "session.text.ended",
  "session.reasoning.ended",
  "session.tool.input.started",
  "session.tool.called",
  "session.compaction.ended",
];

function warnFailure(action, err) {
  process.stderr.write(`[orq-trace] WARN: ${action} failed: ${err?.message || err}\n`);
}

async function safely(action, fn) {
  try {
    await fn();
  } catch (err) {
    warnFailure(action, err);
  }
}

function resultText(result) {
  if (!result || typeof result !== "object") return "";
  const parts = [bashOutput(result.output)];
  if (typeof result.content === "string") parts.push(result.content);
  else if (Array.isArray(result.content)) {
    for (const block of result.content) {
      if (typeof block?.text === "string") parts.push(block.text);
    }
  }
  return parts.filter(Boolean).join("\n");
}

// A failed command still completes as a tool call, so a failed push is
// recognised by its exit code when the result carries one, else by git's own
// failure lines (as in orq-trace-codex).
const GIT_FAILURE_LINE = /^(?:fatal|error): /m;

function exitCodeOf(result) {
  const code = result?.metadata?.exit ?? result?.metadata?.exitCode ?? result?.exitCode ?? result?.exit;
  return typeof code === "number" ? code : null;
}

function commandFailed(result) {
  const code = exitCodeOf(result);
  if (code !== null) return code !== 0;
  return GIT_FAILURE_LINE.test(resultText(result));
}

function linearRefs(tool, input, result) {
  if (!isLinearTool(tool) && !OPENCODE_LINEAR_TOOL.test(tool ?? "")) return [];
  return linearTicketIds(input, result).map((ref) => ({ kind: "ticket", ref }));
}

function linkRefs(command, result, cwd) {
  const refs = [];
  if (commandMatchesKind("commit", command)) {
    for (const shortSha of commitShortShas(resultText(result))) {
      const sha = resolveCommitSha(cwd, shortSha);
      if (sha) refs.push({ kind: "commit", ref: sha });
    }
  }
  if (commandMatchesKind("push", command) && !commandFailed(result)) {
    const branch = getCheckedOutBranch(cwd);
    if (branch) refs.push({ kind: "push", ref: branch });
  }
  if (commandMatchesKind("pr", command)) {
    const url = pullRequestUrl(resultText(result));
    if (url) refs.push({ kind: "pr", ref: url });
  }
  return refs;
}

// Only calls bound for the orq AI Router carry the orq coding headers; a
// provider OpenCode calls directly never sees them.
function isOrqRouter(baseURL) {
  if (typeof baseURL !== "string" || baseURL === "") return false;
  try {
    return new URL(baseURL).pathname.replace(/\/+$/, "").endsWith(ORQ_ROUTER_PATH);
  } catch {
    return false;
  }
}

function epochMillis(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value?.epochMillis === "number") return value.epochMillis;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function modelName(model) {
  if (!model?.id) return null;
  return model.providerID ? `${model.providerID}/${model.id}` : model.id;
}

// The plan a model call can bill against. OpenCode's `claude-agent` provider
// runs on Claude Code's login, which the Claude reader reports. Its `openai`
// provider bills a ChatGPT plan only when signed in with ChatGPT (an OAuth
// connection); with an API key it bills the key. `anthropic` is API-key
// billing, and a route through orq, OpenRouter or another gateway bills its
// own credential, so they read no plan.
const CLAUDE_PROVIDER = "claude-agent";
const OPENAI_PROVIDER = "openai";

function subscriptionProvider(model) {
  const provider = model?.providerID;
  return provider === CLAUDE_PROVIDER || provider === OPENAI_PROVIDER ? provider : null;
}

async function signedInWithChatGPT(connections) {
  if (typeof connections?.active !== "function") return false;
  try {
    const connection = await connections.active(OPENAI_PROVIDER);
    return connection?.type === "credential" && connection.method === "oauth";
  } catch (err) {
    await debugLog(`[orq-trace-opencode] reading the openai connection failed: ${err?.message || err}\n`);
    return false;
  }
}

async function readSubscription(provider, signal, connections) {
  if (boolEnv("ORQ_TRACE_NO_PLAN")) return null;
  if (provider === CLAUDE_PROVIDER) return readClaudeSubscription({ signal });
  if (provider === OPENAI_PROVIDER && (await signedInWithChatGPT(connections))) {
    return readChatGPTSubscription({ signal });
  }
  return null;
}

function withSubscription(record, subscription) {
  const attributes = subscriptionAttributes(subscription);
  return attributes.length ? { ...record, attributes: [...record.attributes, ...attributes] } : record;
}

function waitAtMost(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms).unref())]);
}

function sleepUnlessAborted(ms, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

export async function setup(ctx) {
  client.setOptions(ctx.options);
  if (boolEnv("ORQ_TRACE_DISABLED") || !getApiKey()) return () => {};
  pruneStaleFiles().catch(() => {});
  try {
    return await startSession(ctx);
  } catch (err) {
    warnFailure("starting the session plugin", err);
    return () => {};
  }
}

async function startSession(ctx) {
  const defaultDirectory = ctx.location?.directory || process.cwd();
  const sessions = new Map();
  const parents = new Map();
  const roots = new Map();
  const toolStarts = new Map();
  const pendingSpans = [];
  const conversation = createConversation();
  const routedBySession = new Map();
  const toolNames = new Map();
  const plans = new Map();
  const hooks = [];
  const abort = new AbortController();
  const spansEnabled = !isFactsMode();
  const startedAtMs = Date.now();
  let work = Promise.resolve();
  let modelHooked = false;
  const restoredLines = new Set();

  // Network, subprocess and git work runs on one ordered chain that neither
  // the event loop nor OpenCode's hooks wait for, so a slow orq never delays
  // a tool call and a child's session.created is recorded before its calls.
  function enqueue(action, fn) {
    work = work.then(() => safely(action, fn));
  }

  // One plan read per provider per process, outside the send queue, so a slow
  // `claude` or `codex` never holds back spans, links or other sessions.
  function planFor(provider) {
    if (!plans.has(provider)) plans.set(provider, readSubscription(provider, abort.signal, ctx.integration?.connection));
    return plans.get(provider);
  }

  const directoryOf = (event) =>
    event.data?.location?.directory || event.location?.directory || defaultDirectory;

  function rootOf(sessionId) {
    let current = sessionId;
    for (let depth = 0; depth < MAX_SESSION_DEPTH && parents.has(current); depth++) {
      current = parents.get(current);
    }
    return current !== sessionId || roots.has(sessionId) ? current : null;
  }

  async function sessionInfo(sessionId) {
    if (typeof ctx.session?.get !== "function") return null;
    try {
      return await ctx.session.get({ sessionID: sessionId });
    } catch (err) {
      await debugLog(`[orq-trace-opencode] session.get ${sessionId} failed: ${err?.message || err}\n`);
      return null;
    }
  }

  // A session seen first through a later event (`opencode run` creates it
  // before the plugin subscribes, or the session is resumed) is classified
  // here. Totals for a resumed one come from the state saved by an earlier
  // process; without it the root span is not sent, so a partial count never
  // replaces the thread's totals. One created around or after this process
  // started is new, and all of its totals are counted here.
  async function resolveUnknown(sessionId, state) {
    const info = await sessionInfo(sessionId);
    if (typeof info?.parentID === "string" && info.parentID !== "") {
      roots.delete(sessionId);
      parents.set(sessionId, info.parentID);
      state.isChild = true;
      return;
    }
    const saved = spansEnabled ? await loadSessionState(sessionId) : null;
    for (const [lineId, line] of Object.entries(saved?.lines ?? {})) {
      conversation.restore(lineId, line);
      restoredLines.add(lineId);
    }
    state.lineIds = Object.keys(saved?.lines ?? {});
    if (saved) {
      state.startTimeNs = saved.started_at_ns ?? state.startTimeNs;
      state.totalTurns += saved.total_turns ?? 0;
      state.totalToolCalls += saved.total_tool_calls ?? 0;
      state.model ??= saved.model ?? null;
      state.totalsKnown = true;
      return;
    }
    const createdAt = epochMillis(info?.time?.created);
    if (createdAt !== null && createdAt >= startedAtMs - NEW_SESSION_WINDOW_MS) {
      conversation.restore(sessionId, { numbered: true });
      state.isNew = true;
      state.totalsKnown = true;
      state.startTimeNs = String(BigInt(Math.trunc(createdAt)) * 1_000_000n);
      state.title = typeof info.title === "string" ? info.title : undefined;
    }
  }

  function trackRoot(sessionId, cwd, resumed) {
    const state = {
      startTimeNs: nowUnixNano(),
      cwd,
      model: null,
      provider: modelHooked ? null : "",
      pendingStart: null,
      totalTurns: 0,
      totalToolCalls: 0,
      totalsKnown: !resumed,
      isChild: false,
      isNew: false,
      lineIds: [],
      ready: null,
    };
    roots.set(sessionId, state);
    // A subagent first seen at its own step keeps the numbers its root restored.
    if (resumed && !restoredLines.has(sessionId)) conversation.restore(sessionId, { numbered: false });
    state.ready = resumed ? resolveUnknown(sessionId, state) : Promise.resolve();
    return state;
  }

  async function rootSpanFor(sessionId) {
    const state = roots.get(sessionId);
    if (!state) return null;
    await state.ready;
    if (!state.totalsKnown || !roots.has(sessionId)) return null;
    await saveSessionState(sessionId, {
      started_at_ns: state.startTimeNs,
      total_turns: state.totalTurns,
      total_tool_calls: state.totalToolCalls,
      model: state.model,
      lines: conversation.lines([sessionId, ...childrenOf(sessionId), ...state.lineIds]),
    });
    return buildRootSpan({ sessionId, ...state });
  }

  async function flushSpans(rootIds) {
    if (!spansEnabled) return;
    const spans = pendingSpans.splice(0);
    for (const rootId of rootIds) {
      const span = await rootSpanFor(rootId);
      if (span) spans.push(span);
    }
    if (spans.length > 0) await sendSpans(spans);
  }

  async function register(sessionId, cwd) {
    const previous = sessions.get(sessionId);
    const gitDir = getGitDirectory(cwd);
    sessions.set(sessionId, { cwd, gitDir });
    // A file we cannot update must not stop the session's facts from going out.
    await safely("registering the open session", async () => {
      if (previous?.gitDir && previous.gitDir !== gitDir) {
        await removeActiveThread(previous.gitDir, sessionId);
      }
      if (gitDir) await addActiveThread(gitDir, sessionId);
    });
    if (abort.signal.aborted && gitDir) {
      sessions.delete(sessionId);
      await safely("removing the open session", () => removeActiveThread(gitDir, sessionId));
    }
  }

  // A root's start or resume fact is built when the session is seen, so its
  // time and git state are that moment's, and waits for the first model call
  // to carry the plan of the provider that call goes to (Claude or ChatGPT).
  // A root that ends before any model call sends it without a plan.
  async function startRoot(sessionId, title, cwd, source = "startup") {
    await register(sessionId, cwd);
    if (abort.signal.aborted) return;
    const record = startFactRecord(sessionId, { source, session_title: title }, cwd);
    const state = roots.get(sessionId);
    if (!state) {
      await sendLogRecords([record]);
      return;
    }
    state.pendingStart = record;
    if (state.provider !== null) releaseStart(sessionId, state);
  }

  function releaseStart(sessionId, state) {
    if (!state.pendingStart) return;
    if (!state.provider) {
      enqueue("starting the session", () => sendStart(state, null));
      return;
    }
    planFor(state.provider).then((subscription) =>
      enqueue("starting the session", () => sendStart(state, subscription)),
    );
  }

  function takeStartFact(state, subscription = null) {
    const record = state?.pendingStart;
    if (!record) return null;
    state.pendingStart = null;
    return withSubscription(record, subscription);
  }

  async function sendStart(state, subscription) {
    const record = takeStartFact(state, subscription);
    if (record) await sendLogRecords([record]);
  }

  async function resumeRoot(sessionId, state) {
    await state.ready;
    if (state.isChild) return;
    if (state.isNew) return startRoot(sessionId, state.title, state.cwd);
    return startRoot(sessionId, undefined, state.cwd, "resume");
  }

  // Subagents never fire session.deleted and aborted tools never finish, so
  // what they left is dropped with their root.
  function childrenOf(sessionId) {
    return [...parents.keys()].filter((child) => rootOf(child) === sessionId);
  }

  function forgetRoot(sessionId) {
    const children = childrenOf(sessionId);
    for (const id of [sessionId, ...children, ...(roots.get(sessionId)?.lineIds ?? [])]) {
      conversation.forget(id);
      restoredLines.delete(id);
      routedBySession.delete(id);
    }
    for (const child of children) parents.delete(child);
    for (const [callId, start] of toolStarts) {
      if (start.rootId === sessionId) toolStarts.delete(callId);
    }
    roots.delete(sessionId);
  }

  async function endRoot(sessionId) {
    await sendStart(roots.get(sessionId), null);
    await flushSpans([sessionId]);
    forgetRoot(sessionId);
    const known = sessions.get(sessionId);
    sessions.delete(sessionId);
    if (known?.gitDir) {
      await safely("removing the open session", () => removeActiveThread(known.gitDir, sessionId));
    }
    await safely("removing the session state", () => deleteSessionState(sessionId));
    await sendLogRecords([endFactRecord(sessionId, "other")], {
      drain: false,
      timeoutMs: SESSION_END_TIMEOUT_MS,
    });
  }

  function touch(event) {
    const sessionId = event.data.sessionID;
    if (parents.has(sessionId)) return rootOf(sessionId);
    const state = roots.get(sessionId);
    if (!state) {
      const resumed = trackRoot(sessionId, directoryOf(event), true);
      enqueue("resuming the session", () => resumeRoot(sessionId, resumed));
    } else if (sessions.has(sessionId)) {
      enqueue("registering the open session", () => register(sessionId, sessions.get(sessionId).cwd));
    }
    return sessionId;
  }

  function onConversationEvent(event) {
    const { sessionID: sessionId, assistantMessageID } = event.data;
    switch (event.type) {
      case "session.inbox.enqueued": {
        const { type, payload } = event.data.item ?? {};
        if (type === "user" || type === "synthetic") {
          conversation.queuePrompt(sessionId, event.data.inboxID, payload?.text, { injected: type === "synthetic" });
        }
        return;
      }
      case "session.inbox.delivered":
        conversation.deliverPrompt(sessionId, event.data.inboxID);
        return;
      case "session.inbox.cancelled":
        conversation.cancelPrompt(sessionId, event.data.inboxID);
        return;
      case "session.step.started": {
        if (!roots.has(sessionId) && !parents.has(sessionId)) touch(event);
        const routed = modelHooked ? routedBySession.get(sessionId) === true : true;
        routedBySession.delete(sessionId);
        conversation.stepStarted(sessionId, {
          assistantMessageID,
          model: event.data.model,
          startedMs: event.data.started ?? Date.now(),
          routed,
          main: !parents.has(sessionId),
        });
        return;
      }
      case "session.text.ended":
      case "session.reasoning.ended": {
        const type = event.type === "session.text.ended" ? "text" : "reasoning";
        if (event.data.text) conversation.addOutput(sessionId, assistantMessageID, { type, content: event.data.text });
        return;
      }
      case "session.tool.input.started":
        toolNames.set(event.data.id, event.data.name);
        return;
      case "session.tool.called":
        conversation.addOutput(sessionId, assistantMessageID, {
          type: "tool_call",
          id: event.data.id,
          name: toolNames.get(event.data.id) ?? "tool",
          arguments: event.data.input ?? {},
        });
        toolNames.delete(event.data.id);
        return;
      case "session.step.ended":
      case "session.step.failed": {
        const failed = event.type === "session.step.failed";
        const rootId = rootOf(sessionId) ?? sessionId;
        const ending = {
          finish: event.data.finish,
          tokens: event.data.tokens,
          error: failed ? event.data.error?.message || "model call failed" : null,
        };
        const step = conversation.stepEnded(sessionId, assistantMessageID, ending);
        if (!step) return;
        // Numbered on the send queue, after a resumed root has loaded its saved numbers.
        enqueue("recording a model call", async () => {
          await roots.get(rootId)?.ready;
          const call = conversation.numberCall(step);
          if (!call) return;
          pendingSpans.push(buildChatSpan(rootOf(sessionId) ?? rootId, call));
          if (pendingSpans.length >= SPAN_FLUSH_THRESHOLD) await flushSpans([]);
        });
        return;
      }
      case "session.compaction.ended":
        enqueue("starting a new segment", () => conversation.compacted(sessionId));
        return;
    }
  }

  function onEvent(event) {
    const sessionId = event.data.sessionID;
    if (spansEnabled && (event.type === "session.inbox.enqueued" || CONVERSATION_EVENT_TYPES.includes(event.type))) {
      onConversationEvent(event);
      if (event.type !== "session.inbox.enqueued") return;
    }
    if (event.type === "session.created") {
      if (event.data.parentID) {
        parents.set(sessionId, event.data.parentID);
        return;
      }
      const cwd = directoryOf(event);
      trackRoot(sessionId, cwd, false);
      enqueue("starting the session", () => startRoot(sessionId, event.data.title, cwd));
      return;
    }
    if (event.type === "session.deleted") {
      if (parents.delete(sessionId)) return;
      enqueue("ending the session", () => endRoot(sessionId));
      return;
    }
    if (REFRESH_EVENT_TYPES.has(event.type)) {
      const rootId = touch(event);
      if (rootId) enqueue("sending session spans", () => flushSpans([rootId]));
      return;
    }
    if (event.type === "session.inbox.enqueued" && event.data.item?.type === "user") {
      if (parents.has(sessionId)) return;
      touch(event);
      const state = roots.get(sessionId);
      if (state) state.totalTurns += 1;
    }
  }

  function onToolStarted(event) {
    toolStarts.set(event.id, { rootId: rootOf(event.sessionID) ?? event.sessionID, startTimeNs: nowUnixNano() });
  }

  function recordToolSpan(event, rootId) {
    const endTimeNs = nowUnixNano();
    const startTimeNs = toolStarts.get(event.id)?.startTimeNs ?? endTimeNs;
    toolStarts.delete(event.id);
    const state = roots.get(rootId);
    if (state) state.totalToolCalls += 1;
    if (!spansEnabled) return;
    const output = event.status === "completed" ? resultText(event.result) || toStringValue(event.result) : event.error?.message || event.error || "tool error";
    conversation.addToolResult(event.sessionID, event.id, output);
    pendingSpans.push(
      buildToolSpan({
        rootId,
        agentId: event.sessionID !== rootId ? event.sessionID : null,
        callId: event.id,
        tool: event.tool,
        input: event.input,
        result: event.status === "completed" ? event.result : null,
        error: event.status === "error" ? event.error || "tool error" : null,
        startTimeNs,
        endTimeNs,
      }),
    );
    if (pendingSpans.length >= SPAN_FLUSH_THRESHOLD) enqueue("sending tool spans", () => flushSpans([]));
  }

  async function sendLinks(rootId, event) {
    const cwd = sessions.get(rootId)?.cwd || roots.get(rootId)?.cwd || defaultDirectory;
    const command = event.input?.command;
    const refs =
      typeof command === "string"
        ? linkRefs(command, event.result, cwd)
        : linearRefs(event.tool, event.input, event.result);
    await sendLogRecords(refs.map((link) => linkRecord(rootId, { ...link, toolUseId: event.id, cwd })));
  }

  function onToolExecuted(event) {
    const rootId = rootOf(event.sessionID) ?? event.sessionID;
    try {
      recordToolSpan(event, rootId);
    } catch (err) {
      warnFailure("recording a tool span", err);
    }
    if (event.status !== "completed") return;
    enqueue("recording links", () => sendLinks(rootId, event));
  }

  function onModelRequest(input) {
    if (input.kind === "primary") routedBySession.set(input.sessionID, isOrqRouter(input.baseURL));
    const rootId = rootOf(input.sessionID);
    if (rootId === input.sessionID && input.kind === "primary") {
      const state = roots.get(rootId);
      state.model = modelName(input.model) ?? state.model;
      if (state.provider === null) {
        state.provider = subscriptionProvider(input.model) ?? "";
        releaseStart(rootId, state);
      }
    }
    if (rootId && input.kind === COMPACTION_KIND) enqueue("sending session spans", () => flushSpans([rootId]));
    if (!input.headers || !isOrqRouter(input.baseURL)) return;
    if (input.kind) input.headers[REQUEST_KIND_HEADER] = input.kind;
    if (rootId && rootId !== input.sessionID) input.headers[ROOT_SESSION_HEADER] = rootId;
  }

  function guarded(action, fn) {
    return (input) => {
      try {
        fn(input);
      } catch (err) {
        warnFailure(action, err);
      }
    };
  }

  // Each hook is optional: an OpenCode build without one keeps the rest.
  async function addHook(domain, name, fn) {
    if (typeof domain?.hook !== "function") return false;
    try {
      hooks.push(await domain.hook(name, fn));
      return true;
    } catch (err) {
      warnFailure(`registering ${name}`, err);
      return false;
    }
  }

  await addHook(ctx.tool, "execute.after", guarded("recording a tool call", onToolExecuted));
  if (spansEnabled) await addHook(ctx.tool, "execute.before", guarded("timing a tool call", onToolStarted));
  // Without the model call hook no call ever releases a held start fact, so
  // every root sends it at once, without a plan.
  modelHooked = await addHook(ctx.session, "model.request", guarded("tagging a model call", onModelRequest));

  async function consumeEvents() {
    const types = spansEnabled ? [...SESSION_EVENT_TYPES, ...CONVERSATION_EVENT_TYPES] : SESSION_EVENT_TYPES;
    const events = ctx.event.subscribe({ types, signal: abort.signal });
    for await (const event of events) {
      if (abort.signal.aborted) return;
      try {
        onEvent(event);
      } catch (err) {
        warnFailure(`handling ${event.type}`, err);
      }
    }
  }

  const loop = (async () => {
    let delay = RESUBSCRIBE_MIN_DELAY_MS;
    while (!abort.signal.aborted) {
      const startedAt = Date.now();
      try {
        await consumeEvents();
      } catch (err) {
        if (abort.signal.aborted) return;
        warnFailure("reading session events", err);
      }
      if (Date.now() - startedAt > RESUBSCRIBE_MAX_DELAY_MS) delay = RESUBSCRIBE_MIN_DELAY_MS;
      await sleepUnlessAborted(delay, abort.signal);
      delay = Math.min(delay * 2, RESUBSCRIBE_MAX_DELAY_MS);
    }
  })();

  return async function cleanup() {
    abort.abort();
    for (const hook of hooks) await hook?.dispose?.().catch(() => {});
    await waitAtMost(loop, CLEANUP_LOOP_WAIT_MS);
    await waitAtMost(work, CLEANUP_LOOP_WAIT_MS);
    const open = [...sessions.entries()];
    sessions.clear();
    const starts = open.map(([sessionId]) => takeStartFact(roots.get(sessionId))).filter(Boolean);
    for (const [sessionId, { gitDir }] of open) {
      if (gitDir) {
        await safely("removing the open session", () => removeActiveThread(gitDir, sessionId));
      }
    }
    if (open.length > 0) {
      await safely("sending session end facts", () =>
        sendLogRecords(
          [...starts, ...open.map(([sessionId]) => endFactRecord(sessionId, "other"))],
          { drain: false, timeoutMs: SESSION_END_TIMEOUT_MS },
        ),
      );
    }
    await waitAtMost(
      safely("sending session spans", () => flushSpans(open.map(([sessionId]) => sessionId))),
      SESSION_END_TIMEOUT_MS,
    );
    roots.clear();
  };
}
