import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pluginDataDir } from "./client.js";
import { jobsDir, processAlive, workerLockPath } from "./queue.js";
import { refreshConversation, resumeConversation, startConversation } from "./session.js";
import { withSessionLock } from "./state.js";

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 500;

async function flushConversation(input) {
  await withSessionLock(input.conversationId, async () => {});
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
  if (!stat || (holder !== null && processAlive(holder))) return;
  if (Date.now() - stat.mtimeMs < LOCK_STALE_MS) return;
  const aside = `${lock}.stale-${process.pid}`;
  try {
    await fs.rename(lock, aside);
  } catch {
    return;
  }
  const moved = await lockHolder(aside);
  if (moved !== null && processAlive(moved)) await fs.link(aside, lock).catch(() => {});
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
      await handler(job.input);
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
