import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pluginDataDir } from "./client.js";
import { jobsDir, workerLockPath } from "./queue.js";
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

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

async function acquireLock() {
  const lock = workerLockPath();
  await fs.mkdir(path.dirname(lock), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fh = await fs.open(lock, "wx");
      await fh.writeFile(String(process.pid));
      await fh.close();
      return true;
    } catch (err) {
      if (err?.code !== "EEXIST") return false;
      const pid = Number.parseInt(await fs.readFile(lock, "utf8").catch(() => ""), 10);
      if (Number.isInteger(pid) && processAlive(pid)) return false;
      await fs.unlink(lock).catch(() => {});
    }
  }
  return false;
}

async function releaseLock() {
  await fs.unlink(workerLockPath()).catch(() => {});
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

async function drain() {
  for (let names = await pendingJobs(); names.length > 0; names = await pendingJobs()) {
    for (const name of names) {
      const file = path.join(jobsDir(), name);
      const job = await readJob(file);
      if (job) {
        await runJob(job).catch((err) => debugLog(`job ${name} failed: ${err?.message || err}`));
      } else {
        await debugLog(`discarded unreadable job ${name}`);
      }
      await fs.unlink(file).catch(() => {});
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
