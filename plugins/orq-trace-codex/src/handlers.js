import { getApiKey } from "./config.js";
import { boolEnv, readStdinJson } from "./common.js";
import { addActiveThread, removeActiveThread } from "./active-threads.js";
import { endFactRecord, linkRecord, startFactRecord } from "./facts.js";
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
import { sendLogRecords } from "./otlp.js";
import { flushTranscript, startTranscriptCursor } from "./replay.js";
import { pruneStaleFiles } from "./state.js";
import { readChatGPTSubscription } from "./chatgpt-subscription.js";

const SESSION_END_TIMEOUT_MS = 1500;
const NEW_SESSION_SOURCES = new Set(["startup", "resume", "clear", "fork"]);
// Codex hands PostToolUse only the command's output, with no exit code, so a
// failed push is recognised by git's own failure lines.
const GIT_FAILURE_LINE = /^(?:fatal|error): /m;

function gitCommandFailed(output) {
  return GIT_FAILURE_LINE.test(output);
}

function warnFailure(action, err) {
  process.stderr.write(`[orq-trace] WARN: ${action} failed: ${err?.message || err}\n`);
}

async function refreshOpenSession(sessionId, cwd) {
  try {
    const gitDir = getGitDirectory(cwd);
    if (gitDir) await addActiveThread(gitDir, sessionId);
  } catch (err) {
    warnFailure("registering the open session", err);
  }
}

async function closeOpenSession(sessionId, cwd) {
  try {
    const gitDir = getGitDirectory(cwd);
    if (gitDir) await removeActiveThread(gitDir, sessionId);
  } catch (err) {
    warnFailure("removing the open session", err);
  }
}

async function handleRefresh() {
  const payload = await readStdinJson();
  if (!payload.session_id) return;
  await refreshOpenSession(payload.session_id, payload.cwd || process.cwd());
}

export async function handleSessionStart() {
  const payload = await readStdinJson();
  const sessionId = payload.session_id;
  if (!sessionId) return;

  // Awaited, unlike orq-trace, so a resumed session's cursor older than the
  // prune window goes before startTranscriptCursor looks for it and is
  // recreated at the end of the rollout, rather than removed afterwards.
  await pruneStaleFiles().catch(() => {});

  const cwd = payload.cwd || process.cwd();
  await refreshOpenSession(sessionId, cwd);
  await startTranscriptCursor(sessionId, payload.transcript_path).catch((err) =>
    warnFailure("starting the transcript cursor", err),
  );

  if (!NEW_SESSION_SOURCES.has(payload.source)) return;
  await sendLogRecords([startFactRecord(sessionId, payload, cwd, await readChatGPTSubscription())]);
}

async function handleRefreshAndFlush(transcriptPathOf, agentIdOf = () => null) {
  const payload = await readStdinJson();
  if (!payload.session_id) return;
  await refreshOpenSession(payload.session_id, payload.cwd || process.cwd());
  if (isFactsMode()) return;
  await flushTranscript(payload.session_id, transcriptPathOf(payload), {
    agentId: agentIdOf(payload),
    payload,
  });
}

const mainTranscriptPath = (payload) => payload.transcript_path;

export const handleUserPromptSubmit = handleRefresh;
export const handleStop = () => handleRefreshAndFlush(mainTranscriptPath);
export const handlePreCompact = () => handleRefreshAndFlush(mainTranscriptPath);
export const handleSubagentStop = () =>
  handleRefreshAndFlush(
    (payload) => payload.agent_transcript_path,
    (payload) => payload.agent_id,
  );

function bashLinkRefs(command, toolResponse, cwd) {
  const refs = [];
  if (commandMatchesKind("commit", command)) {
    for (const shortSha of commitShortShas(bashOutput(toolResponse))) {
      const sha = resolveCommitSha(cwd, shortSha);
      if (sha) refs.push({ kind: "commit", ref: sha });
    }
  }
  if (commandMatchesKind("push", command) && !gitCommandFailed(bashOutput(toolResponse))) {
    const branch = getCheckedOutBranch(cwd);
    if (branch) refs.push({ kind: "push", ref: branch });
  }
  if (commandMatchesKind("pr", command)) {
    const url = pullRequestUrl(bashOutput(toolResponse));
    if (url) refs.push({ kind: "pr", ref: url });
  }
  return refs;
}

function linkRefsFor(payload, cwd) {
  if (payload.tool_name === "Bash") {
    return bashLinkRefs(payload.tool_input?.command, payload.tool_response, cwd);
  }
  if (isLinearTool(payload.tool_name)) {
    return linearTicketIds(payload.tool_input, payload.tool_response).map((ref) => ({
      kind: "ticket",
      ref,
    }));
  }
  return [];
}

export async function handlePostToolUse() {
  const payload = await readStdinJson();
  const sessionId = payload.session_id;
  if (!sessionId) return;

  const cwd = payload.cwd || process.cwd();
  const toolUseId = payload.tool_use_id;
  const refs = linkRefsFor(payload, cwd);
  await sendLogRecords(refs.map((link) => linkRecord(sessionId, { ...link, toolUseId, cwd })));
}

export async function handleSessionEnd() {
  const payload = await readStdinJson();
  const sessionId = payload.session_id;
  if (!sessionId) return;

  await closeOpenSession(sessionId, payload.cwd || process.cwd());
  await sendLogRecords([endFactRecord(sessionId, "other")], {
    drain: false,
    timeoutMs: SESSION_END_TIMEOUT_MS,
  });
}

export async function runSafely(handler, { fullModeOnly = false } = {}) {
  try {
    if (boolEnv("ORQ_TRACE_DISABLED") || !getApiKey()) return;
    if (fullModeOnly && isFactsMode()) return;
    await handler();
  } catch (err) {
    process.stderr.write(`[orq-trace] hook error: ${err?.message || err}\n`);
    if (boolEnv("ORQ_DEBUG")) {
      process.stderr.write(`[orq-trace] ${err?.stack}\n`);
    }
  }
}
