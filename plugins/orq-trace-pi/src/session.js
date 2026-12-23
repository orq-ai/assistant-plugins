import { boolEnv } from "./common.js";
import { getApiKey } from "./config.js";
import { addActiveThread, removeActiveThread } from "./active-threads.js";
import { endFactRecord, linkRecord, startFactRecord } from "./facts.js";
import { getCheckedOutBranch, getGitDirectory, resolveCommitSha } from "./git.js";
import { commandMatchesKind, commitShortShas, pullRequestUrl } from "./links.js";
import { isFactsMode } from "./mode.js";
import { buildBatchPayload, buildLogsPayload, currentDestination, sendLogRecords, sendSpans } from "./otlp.js";
import { chatSpan, contentText, partsMessages, rootSpan, toolCallCount, toolSpan } from "./spans.js";
import { enqueuePayload, loadSessionState, pruneStaleFiles, saveSessionState } from "./state.js";

const ORQ_PROVIDER = "orq";
const SESSION_HEADER = "x-session-id";
const SHUTDOWN_DEADLINE_MS = 1500;
const START_SOURCES = { startup: "startup", new: "startup", resume: "resume", fork: "fork" };
const END_REASONS = { quit: "prompt_input_exit", new: "clear", resume: "resume", fork: "other" };
// After these Pi keeps running, so the outbox worker finishes on its own.
const CONTINUING_REASONS = new Set(["new", "resume", "fork", "reload"]);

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

// Pi awaits every extension handler, so a handler that posted to orq would hold
// the turn, the tool call or the quit for as long as the request takes. Handlers
// only add to this outbox; one worker posts in order, off Pi's path.
function createOutbox() {
  const items = [];
  let worker = null;

  async function run() {
    while (items.length > 0) {
      const item = items[0];
      await safely("sending session data", () =>
        item.spans ? sendSpans(item.spans) : sendLogRecords(item.records),
      );
      if (items[0] === item) items.shift();
    }
    worker = null;
  }

  function add(item) {
    if ((item.spans ?? item.records).length === 0) return;
    items.push(item);
    worker ??= run();
  }

  // For a shutdown that ends the process. Waits for the worker up to the
  // deadline; what has not been confirmed by then goes to the on-disk queue,
  // which the next session's first send drains. Not for a shutdown Pi survives:
  // the request still in flight would queue its own data again when it fails.
  async function settle(deadlineMs) {
    let timer;
    const expired = new Promise((resolve) => {
      timer = setTimeout(resolve, deadlineMs);
    });
    await Promise.race([worker ?? Promise.resolve(), expired]);
    clearTimeout(timer);
    for (const item of items.splice(0)) {
      await safely("queueing unsent session data", () =>
        enqueuePayload({
          orqDestination: currentDestination(),
          payload: item.spans ? buildBatchPayload(item.spans) : buildLogsPayload(item.records),
        }),
      );
    }
  }

  return { add, settle };
}

// Pi calls setup() again for every new, resumed or forked session, and may load
// this module again to do it. One outbox per process, so the quit that ends the
// process settles what every earlier session of it still has unsent.
const OUTBOX_KEY = Symbol.for("orq-trace-pi.outbox");

function processOutbox() {
  globalThis[OUTBOX_KEY] ??= createOutbox();
  return globalThis[OUTBOX_KEY];
}

function sessionIdOf(ctx) {
  const sessionId = ctx?.sessionManager?.getSessionId?.();
  return typeof sessionId === "string" && sessionId !== "" ? sessionId : null;
}

function addSessionHeader(event, ctx) {
  if (ctx?.model?.provider !== ORQ_PROVIDER || !event?.headers) return;
  const sessionId = sessionIdOf(ctx);
  if (sessionId) event.headers[SESSION_HEADER] = sessionId;
}

// The header groups the router's own traces into a thread, so without a key the
// session looks captured while its session, model and tool spans are missing.
// Said once, through Pi's UI when there is one: stderr prints over the TUI.
function warnMissingKey(ctx) {
  const message =
    "orq session capture is off: no orq API key found. Run `orq connect pi capture`, or export ORQ_API_KEY. " +
    "Calls to the orq router still group into a thread, but no session, model or tool spans are sent.";
  try {
    if (ctx?.hasUI && typeof ctx.ui?.notify === "function") {
      ctx.ui.notify(message, "warning");
      return;
    }
  } catch {}
  process.stderr.write(`[orq-trace] WARN: ${message}\n`);
}

function linkRefs(command, output, failed, cwd) {
  const refs = [];
  if (commandMatchesKind("commit", command)) {
    for (const shortSha of commitShortShas(output)) {
      const sha = resolveCommitSha(cwd, shortSha);
      if (sha) refs.push({ kind: "commit", ref: sha });
    }
  }
  if (commandMatchesKind("push", command) && !failed) {
    const branch = getCheckedOutBranch(cwd);
    if (branch) refs.push({ kind: "push", ref: branch });
  }
  if (commandMatchesKind("pr", command)) {
    const url = pullRequestUrl(output);
    if (url) refs.push({ kind: "pr", ref: url });
  }
  return refs;
}

export function setup(pi) {
  if (!boolEnv("ORQ_TRACE_DISABLED") && !getApiKey()) {
    let warned = false;
    pi.on("before_provider_headers", (event, ctx) => {
      addSessionHeader(event, ctx);
      if (warned || ctx?.model?.provider !== ORQ_PROVIDER) return;
      warned = true;
      warnMissingKey(ctx);
    });
    return;
  }
  pi.on("before_provider_headers", addSessionHeader);
  if (boolEnv("ORQ_TRACE_DISABLED")) return;
  pruneStaleFiles().catch(() => {});

  let open = null;
  const outbox = processOutbox();

  async function onStart(event, ctx) {
    const sessionId = sessionIdOf(ctx);
    if (!sessionId) return;
    const cwd = ctx.cwd || process.cwd();
    const gitDir = getGitDirectory(cwd);
    const state = (await loadSessionState(sessionId).catch(() => null)) ?? {};
    // Pi ends a session before it starts the next one. If a start ever arrives
    // without that end, what the open session collected is sent, not dropped.
    if (open) await safely("building the session spans", () => flush(open));
    open = { sessionId, cwd, gitDir, state, context: [], pending: [], tools: new Map(), model: ctx.model?.id };
    if (gitDir) {
      await safely("registering the open session", () => addActiveThread(gitDir, sessionId));
    }
    const source = START_SOURCES[event?.reason];
    if (!source) return;
    outbox.add({ records: [startFactRecord(sessionId, { source, model: ctx.model?.id }, cwd)] });
  }

  function onContext(event) {
    if (open) open.context = event?.messages ?? [];
  }

  function onAgentStart() {
    if (open) open.state.total_turns = (open.state.total_turns ?? 0) + 1;
  }

  function nextWindow(state, inputCount) {
    const shrunk = inputCount < (state.segment_messages ?? 0);
    if (shrunk) {
      state.segment = (state.segment ?? 0) + 1;
      state.segment_messages = 0;
    }
    const messageFrom = state.segment_messages ?? 0;
    state.segment_messages = inputCount + 1;
    return {
      segment: state.segment ?? 0,
      messageFrom,
      inputCount,
      messageTo: inputCount + 1,
      compacted: shrunk,
    };
  }

  function onMessageEnd(event) {
    const message = event?.message;
    if (!open || isFactsMode() || message?.role !== "assistant") return;
    const input = partsMessages(open.context);
    const window = nextWindow(open.state, input.length);
    const span = chatSpan({
      sessionId: open.sessionId,
      cwd: open.cwd,
      message,
      input: input.slice(window.messageFrom),
      window,
    });
    open.pending.push(span);
    open.model = message.model || open.model;
    open.state.started_at_ns = open.state.started_at_ns ?? span.startTimeUnixNano;
    open.state.total_tool_calls = (open.state.total_tool_calls ?? 0) + toolCallCount(message);
  }

  function onToolStart(event) {
    if (!open || typeof event?.toolCallId !== "string") return;
    open.tools.set(event.toolCallId, { args: event.args, startMs: Date.now() });
  }

  function onToolEnd(event) {
    const session = open;
    if (!session || typeof event?.toolCallId !== "string") return;
    const started = session.tools.get(event.toolCallId);
    session.tools.delete(event.toolCallId);
    const endMs = Date.now();
    const resultText = contentText(event.result?.content);
    if (!isFactsMode()) {
      session.pending.push(
        toolSpan({
          sessionId: session.sessionId,
          tool: {
            callId: event.toolCallId,
            parentCallId: event.parentToolCallId,
            name: event.toolName,
            args: started?.args,
            resultText,
            isError: event.isError === true,
            startMs: started?.startMs ?? endMs - (event.durationMs ?? 0),
            endMs,
          },
        }),
      );
    }
    const command = started?.args?.command;
    if (typeof command !== "string") return;
    const refs = linkRefs(command, resultText, event.isError === true, session.cwd);
    outbox.add({
      records: refs.map((link) =>
        linkRecord(session.sessionId, { ...link, toolUseId: event.toolCallId, cwd: session.cwd }),
      ),
    });
  }

  async function flush(session) {
    if (!session || session.pending.length === 0) return;
    const spans = session.pending;
    session.pending = [];
    await safely("saving the session state", () => saveSessionState(session.sessionId, session.state));
    const root = rootSpan({
      sessionId: session.sessionId,
      startTimeNs: session.state.started_at_ns,
      cwd: session.cwd,
      model: session.model,
      totalTurns: session.state.total_turns ?? 0,
      totalToolCalls: session.state.total_tool_calls ?? 0,
    });
    outbox.add({ spans: [root, ...spans] });
  }

  async function onShutdown(event) {
    const closing = open;
    open = null;
    if (!closing) return;
    await safely("building the session spans", () => flush(closing));
    if (closing.gitDir) {
      await safely("removing the open session", () =>
        removeActiveThread(closing.gitDir, closing.sessionId),
      );
    }
    const reason = END_REASONS[event?.reason];
    if (reason) outbox.add({ records: [endFactRecord(closing.sessionId, reason)] });
    if (!CONTINUING_REASONS.has(event?.reason)) await outbox.settle(SHUTDOWN_DEADLINE_MS);
  }

  pi.on("session_start", (event, ctx) =>
    safely("recording the session start", () => onStart(event, ctx)),
  );
  pi.on("context", onContext);
  pi.on("agent_start", onAgentStart);
  pi.on("message_end", (event) => {
    try {
      onMessageEnd(event);
    } catch (err) {
      warnFailure("recording a model call", err);
    }
  });
  pi.on("tool_execution_start", onToolStart);
  pi.on("tool_execution_end", (event) => {
    try {
      onToolEnd(event);
    } catch (err) {
      warnFailure("recording a tool call", err);
    }
  });
  pi.on("agent_settled", () => safely("building the session spans", () => flush(open)));
  pi.on("session_shutdown", (event) =>
    safely("recording the session end", () => onShutdown(event)),
  );
}
