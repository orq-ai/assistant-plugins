import { addActiveThread } from "./active-threads.js";
import { startFactRecord } from "./facts.js";
import { getGitDirectory } from "./git.js";
import { sendLogRecords } from "./otlp.js";
import { loadSessionState, saveSessionState, withSessionLock } from "./state.js";

const TITLE_MAX_CHARS = 200;
const USER_REQUEST_TAG = /<\/?USER_REQUEST>/g;

function rootIdOf(input) {
  return input.rootConversationId || input.conversationId;
}

function isSubagent(input) {
  return Boolean(input.rootConversationId) && input.conversationId !== input.rootConversationId;
}

function cwdOf(input) {
  return input.cwd || input.workspacePaths?.[0] || process.cwd();
}

function titleOf(input) {
  if (typeof input.lastUserInput !== "string") return null;
  const firstLine = input.lastUserInput
    .replace(USER_REQUEST_TAG, "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
  return firstLine ? firstLine.slice(0, TITLE_MAX_CHARS) : null;
}

function warnFailure(action, err) {
  process.stderr.write(`[orq-trace] WARN: ${action} failed: ${err?.message || err}\n`);
}

// The thread is the root conversation, so a subagent registers its root.
async function registerOpenSession(input) {
  try {
    const gitDir = getGitDirectory(cwdOf(input));
    if (gitDir) await addActiveThread(gitDir, rootIdOf(input));
  } catch (err) {
    warnFailure("registering the open session", err);
  }
}

function factRecord(input, source) {
  const payload = { source, model_name: input.modelName, session_title: titleOf(input) };
  return startFactRecord(rootIdOf(input), payload, cwdOf(input), null);
}

function newState(input, { freshStart }) {
  return {
    conversationId: input.conversationId,
    rootConversationId: rootIdOf(input),
    subagent: isSubagent(input),
    cursor: 0,
    freshStart,
    startedAt: new Date().toISOString(),
  };
}

async function startLocked(input) {
  if (await loadSessionState(input.conversationId)) return;
  const subagent = isSubagent(input);
  if (!subagent) await sendLogRecords([factRecord(input, "startup")]);
  await saveSessionState(input.conversationId, newState(input, { freshStart: !subagent }));
}

export async function startConversation(input) {
  await withSessionLock(input.conversationId, () => startLocked(input));
  await registerOpenSession(input);
}

// A new conversation fires SessionStart and then PreInvocation 0, so the
// first PreInvocation 0 after a start is not a resume.
async function resumeLocked(input) {
  const state = await loadSessionState(input.conversationId);
  if (!state) return startLocked(input);
  if (state.freshStart) {
    await saveSessionState(input.conversationId, { ...state, freshStart: false });
    return;
  }
  if (!state.subagent) await sendLogRecords([factRecord(input, "resume")]);
}

export async function resumeConversation(input) {
  await withSessionLock(input.conversationId, () => resumeLocked(input));
  await registerOpenSession(input);
}

export async function refreshConversation(input) {
  await registerOpenSession(input);
}
