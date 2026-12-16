import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pluginDataDir } from "./client.js";
import { isFactsMode } from "./mode.js";
import { sendLogRecords, sendSpans } from "./otlp.js";
import { bootTimeMs, jobsDir, processAlive, workerLockPath } from "./queue.js";
import { replayTranscript } from "./replay.js";
import { newState, refreshConversation, resumeConversation, startConversation } from "./session.js";
import { loadSessionState, saveSessionState, withSessionLock } from "./state.js";

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 500;

async function readTranscript(transcriptPath) {
  try {
    return await fs.readFile(transcriptPath, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
}

async function addToRootTotals(rootConversationId, added) {
  await withSessionLock(rootConversationId, async () => {
    const root = await loadSessionState(rootConversationId);
    if (!root) return;
    root.totalTurns = (root.totalTurns ?? 0) + added.turns;
    root.totalToolCalls = (root.totalToolCalls ?? 0) + added.toolCalls;
    await saveSessionState(rootConversationId, root);
  });
}

// The cursor and totals are saved inside the lock, before anything is sent,
// as in Codex: the send can outlast the lock's stale window, and sendSpans
// queues what it cannot deliver rather than throwing.
async function flushConversation(input) {
  if (!input.transcriptPath) return;
  let batch = null;
  await withSessionLock(input.conversationId, async () => {
    const text = await readTranscript(input.transcriptPath);
    if (text === null) return;
    let state = (await loadSessionState(input.conversationId)) ?? newState(input);
    const completeLines = text.split("\n").length - 1;
    if (Math.max(state.cursor ?? 0, state.scannedLine ?? 0) > completeLines) {
      await debugLog(`transcript of ${input.conversationId} has ${completeLines} lines, behind cursor ${state.cursor ?? 0}: re-reading from line 0`);
      state = { ...state, cursor: 0, scannedLine: 0, lastModelIndex: -1, lastErrorIndex: -1, messageCount: 0 };
    }
    batch = replayTranscript(text, state, input);
    await saveSessionState(input.conversationId, batch.next);
  });
  if (!batch) return;

  const { spans, links, next, added, unknown } = batch;
  for (const { line, type } of unknown) {
    await debugLog(`skipped transcript line ${line + 1} of ${input.conversationId}: unknown step type ${type}`);
  }
  await sendLogRecords(links);
  if (!input.factsMode) await sendSpans(spans);
  if (next.subagent && (added.turns > 0 || added.toolCalls > 0)) {
    await addToRootTotals(next.rootConversationId, added);
  }
}

const HANDLERS = {
  start: startConversation,
  resume: resumeConversation,
  refresh: refreshConversation,
  flush: flushConversation,
};

async function debugLog(line) {
  try {
    await fs.mkdir(pluginDataDir(), { recursive: true });
    await fs.appendFile(
      path.join(pluginDataDir(), "debug.log"),
      `${new Date().toISOString()} ${line}\n`,
      "utf8",
    );
  } catch {}
}

const LOCK_STALE_MS = 5000;

async function lockHolder(lock) {
  const pid = Number.parseInt(await fs.readFile(lock, "utf8").catch(() => ""), 10);
  return Number.isInteger(pid) ? pid : null;
}

// The lock is hard-linked from a file that already holds the pid, so it never
// exists empty. A lock is broken only when its holder is dead and it is old;
// it is moved aside first, and put back if it turns out to be a live one.
async function breakStaleLock(lock) {
  const holder = await lockHolder(lock);
  const stat = await fs.stat(lock).catch(() => null);
  if (!stat) return;
  const beforeBoot = stat.mtimeMs < bootTimeMs();
  if (!beforeBoot) {
    if (holder !== null && processAlive(holder)) return;
    if (Date.now() - stat.mtimeMs < LOCK_STALE_MS) return;
  }
  const aside = `${lock}.stale-${process.pid}`;
  try {
    await fs.rename(lock, aside);
  } catch {
    return;
  }
  const moved = await lockHolder(aside);
  if (!beforeBoot && moved !== null && processAlive(moved)) await fs.link(aside, lock).catch(() => {});
  await fs.unlink(aside).catch(() => {});
}

async function acquireLock() {
  const lock = workerLockPath();
  await fs.mkdir(path.dirname(lock), { recursive: true });
  const tmp = `${lock}.${process.pid}.tmp`;
  await fs.writeFile(tmp, String(process.pid), "utf8");
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await fs.link(tmp, lock);
        return true;
      } catch (err) {
        if (err?.code !== "EEXIST") return false;
        await breakStaleLock(lock);
      }
    }
    return false;
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
}

async function releaseLock() {
  await fs.unlink(workerLockPath()).catch(() => {});
}

async function recoverOrphanClaims() {
  const names = await fs.readdir(jobsDir()).catch(() => []);
  for (const name of names) {
    const match = /^(.*)\.claim-(\d+)$/.exec(name);
    if (!match || processAlive(Number(match[2]))) continue;
    await fs.rename(path.join(jobsDir(), name), path.join(jobsDir(), `${match[1]}.json`)).catch(() => {});
  }
}

async function pendingJobs() {
  const names = await fs.readdir(jobsDir()).catch(() => []);
  return names.filter((name) => name.endsWith(".json")).sort();
}

async function readJob(file) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return null;
  }
}

async function runJob(job) {
  const handler = HANDLERS[job.type];
  if (!handler || !job.input?.conversationId) throw new Error(`unusable job ${job.type}`);
  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      await handler({
        ...job.input,
        agyPid: job.agyPid ?? null,
        launchThreadId: job.launchThreadId ?? null,
        factsMode: job.factsMode ?? isFactsMode(),
        billing: job.billing ?? null,
      });
      return;
    } catch (err) {
      lastError = err;
      if (attempt < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * attempt));
    }
  }
  await debugLog(
    `dropped ${job.type} job for ${job.input.conversationId} after ${MAX_ATTEMPTS} attempts: ${lastError?.message || lastError}`,
  );
}

async function claimJob(name) {
  const file = path.join(jobsDir(), name);
  const claimed = `${file.slice(0, -".json".length)}.claim-${process.pid}`;
  try {
    await fs.rename(file, claimed);
    return claimed;
  } catch {
    return null;
  }
}

async function drain() {
  await recoverOrphanClaims();
  for (let names = await pendingJobs(); names.length > 0; names = await pendingJobs()) {
    for (const name of names) {
      const claimed = await claimJob(name);
      if (!claimed) continue;
      const job = await readJob(claimed);
      if (job) {
        await runJob(job).catch((err) => debugLog(`job ${name} failed: ${err?.message || err}`));
      } else {
        await debugLog(`discarded unreadable job ${name}`);
      }
      await fs.unlink(claimed).catch(() => {});
    }
  }
}

export async function runWorker() {
  if (!(await acquireLock())) return;
  try {
    await drain();
  } finally {
    await releaseLock();
  }
  // A hook may have queued a job between the last drain and the release,
  // seeing the lock still held and so not starting a worker.
  if ((await pendingJobs()).length > 0) await runWorker();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await runWorker();
  } catch (err) {
    await debugLog(`worker error: ${err?.message || err}`);
  }
}
