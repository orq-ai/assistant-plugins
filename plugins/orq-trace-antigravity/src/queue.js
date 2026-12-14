import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { pluginDataDir } from "./client.js";

const WORKER_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "worker.js");

export function jobsDir() {
  return path.join(pluginDataDir(), "orq_jobs");
}

export function workerLockPath() {
  return path.join(pluginDataDir(), "worker.lock");
}

export function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export async function workerRunning() {
  let raw;
  try {
    raw = await fs.readFile(workerLockPath(), "utf8");
  } catch {
    return false;
  }
  const pid = Number.parseInt(raw, 10);
  return Number.isInteger(pid) && processAlive(pid);
}

let jobSequence = 0;

export async function writeJob(job) {
  const dir = jobsDir();
  await fs.mkdir(dir, { recursive: true });
  const sequence = String(jobSequence++).padStart(4, "0");
  const name = `${String(Date.now()).padStart(15, "0")}-${process.pid}-${sequence}-${Math.random().toString(36).slice(2, 8)}`;
  const tmp = path.join(dir, `${name}.tmp`);
  await fs.writeFile(tmp, JSON.stringify({ attempts: 0, ...job }), "utf8");
  await fs.rename(tmp, path.join(dir, `${name}.json`));
}

export function spawnWorker() {
  const child = spawn(process.execPath, [WORKER_PATH], {
    detached: true,
    stdio: "ignore",
    env: process.env,
    windowsHide: true,
  });
  child.on("error", () => {});
  child.unref();
}

export async function enqueueJob(job) {
  await writeJob(job);
  if (!(await workerRunning())) spawnWorker();
}
