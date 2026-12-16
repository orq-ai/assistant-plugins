import { addActiveThread } from "./active-threads.js";
import { startFactRecord } from "./facts.js";
import { getGitDirectory } from "./git.js";
import { sendLogRecords } from "./otlp.js";
import { loadSessionState, saveSessionState, withSessionLock } from "./state.js";
import { billingAttributes, readAntigravitySubscription, withAttributes } from "./subscription.js";

const TITLE_MAX_CHARS = 200;
const USER_REQUEST_TAG = /<\/?USER_REQUEST>/g;

// A routed `orq launch antigravity` run is one thread, shared with the gateway calls.
export function rootIdOf(input) {
  return input.launchThreadId || input.rootConversationId || input.conversationId;
}

export function isSubagent(input) {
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

function factRecord(input, source, subscription = null) {
  const payload = { source, model_name: input.modelName, session_title: titleOf(input) };
  const record = startFactRecord(rootIdOf(input), payload, cwdOf(input), subscription);
  return withAttributes(record, billingAttributes(input.billing));
}

// Only a Google sign-in bills against a plan quota; the other modes are metered.
async function subscriptionOf(input) {
  return input.billing?.mode === "google_account" ? readAntigravitySubscription() : null;
}

export function newState(input) {
  return {
    conversationId: input.conversationId,
    rootConversationId: rootIdOf(input),
    subagent: isSubagent(input),
    agyPid: input.agyPid ?? null,
    cursor: 0,
    startedAt: new Date().toISOString(),
  };
}

async function rememberAgyPid(state, input) {
  if (input.agyPid == null || state.agyPid === input.agyPid) return;
  await saveSessionState(input.conversationId, { ...state, agyPid: input.agyPid });
}

async function startLocked(input) {
  const state = await loadSessionState(input.conversationId);
  if (state) return rememberAgyPid(state, input);
  const subagent = isSubagent(input);
  if (!subagent) await sendLogRecords([factRecord(input, "startup", await subscriptionOf(input))]);
  await saveSessionState(input.conversationId, newState(input));
}

export async function startConversation(input) {
  await withSessionLock(input.conversationId, () => startLocked(input));
  await registerOpenSession(input);
}

async function resumeLocked(input) {
  const state = await loadSessionState(input.conversationId);
  if (!state) return startLocked(input);
  const newProcess = state.agyPid != null && input.agyPid != null && state.agyPid !== input.agyPid;
  await rememberAgyPid(state, input);
  if (newProcess && !state.subagent) await sendLogRecords([factRecord(input, "resume")]);
}

export async function resumeConversation(input) {
  await withSessionLock(input.conversationId, () => resumeLocked(input));
  await registerOpenSession(input);
}

export async function refreshConversation(input) {
  await withSessionLock(input.conversationId, async () => {
    const state = await loadSessionState(input.conversationId);
    if (state) await rememberAgyPid(state, input);
  });
  await registerOpenSession(input);
}
