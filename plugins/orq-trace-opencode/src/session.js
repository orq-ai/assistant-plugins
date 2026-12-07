import { client } from "./client.js";
import { boolEnv } from "./common.js";
import { getApiKey } from "./config.js";
import { addActiveThread, removeActiveThread } from "./active-threads.js";
import { endFactRecord, linkRecord, startFactRecord } from "./facts.js";
import { getCheckedOutBranch, getGitDirectory, resolveCommitSha } from "./git.js";
import { bashOutput, commandMatchesKind, commitShortShas, pullRequestUrl } from "./links.js";
import { sendLogRecords } from "./otlp.js";
import { pruneStaleFiles } from "./state.js";

const SESSION_END_TIMEOUT_MS = 1500;
const CLEANUP_LOOP_WAIT_MS = 1500;
const RESUBSCRIBE_MIN_DELAY_MS = 1000;
const RESUBSCRIBE_MAX_DELAY_MS = 30000;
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
  const abort = new AbortController();

  const directoryOf = (event) =>
    event.data?.location?.directory || event.location?.directory || defaultDirectory;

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

  async function onCreated(event) {
    const sessionId = event.data.sessionID;
    const cwd = directoryOf(event);
    await register(sessionId, cwd);
    if (abort.signal.aborted) return;
    await sendLogRecords([
      startFactRecord(sessionId, { source: "startup", session_title: event.data.title }, cwd),
    ]);
  }

  async function onRefresh(event) {
    const sessionId = event.data.sessionID;
    const known = sessions.has(sessionId);
    const cwd = sessions.get(sessionId)?.cwd || directoryOf(event);
    await register(sessionId, cwd);
    if (known || abort.signal.aborted) return;
    await sendLogRecords([startFactRecord(sessionId, { source: "resume" }, cwd)]);
  }

  async function onDeleted(event) {
    const sessionId = event.data.sessionID;
    const known = sessions.get(sessionId);
    sessions.delete(sessionId);
    if (known?.gitDir) {
      await safely("removing the open session", () => removeActiveThread(known.gitDir, sessionId));
    }
    await sendLogRecords([endFactRecord(sessionId, "other")], {
      drain: false,
      timeoutMs: SESSION_END_TIMEOUT_MS,
    });
  }

  async function onEvent(event) {
    if (event.type === "session.created") return onCreated(event);
    if (event.type === "session.deleted") return onDeleted(event);
    if (REFRESH_EVENT_TYPES.has(event.type)) return onRefresh(event);
    if (event.type === "session.inbox.enqueued" && event.data.item?.type === "user") {
      return onRefresh(event);
    }
  }

  async function onToolExecuted(event) {
    const command = event.input?.command;
    if (event.status !== "completed" || typeof command !== "string") return;
    const cwd = sessions.get(event.sessionID)?.cwd || defaultDirectory;
    const refs = linkRefs(command, event.result, cwd);
    await sendLogRecords(refs.map((link) => linkRecord(event.sessionID, { ...link, cwd })));
  }

  const hook = await ctx.tool.hook("execute.after", (event) =>
    safely("recording a git link", () => onToolExecuted(event)),
  );

  async function consumeEvents() {
    const events = ctx.event.subscribe({ types: SESSION_EVENT_TYPES, signal: abort.signal });
    for await (const event of events) {
      if (abort.signal.aborted) return;
      await safely(`handling ${event.type}`, () => onEvent(event));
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
    await hook?.dispose?.().catch(() => {});
    await Promise.race([
      loop,
      new Promise((resolve) => setTimeout(resolve, CLEANUP_LOOP_WAIT_MS).unref()),
    ]);
    const open = [...sessions.entries()];
    sessions.clear();
    for (const [sessionId, { gitDir }] of open) {
      if (gitDir) {
        await safely("removing the open session", () => removeActiveThread(gitDir, sessionId));
      }
    }
    if (open.length === 0) return;
    await safely("sending session end facts", () =>
      sendLogRecords(
        open.map(([sessionId]) => endFactRecord(sessionId, "other")),
        { drain: false, timeoutMs: SESSION_END_TIMEOUT_MS },
      ),
    );
  };
}
