import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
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

// A worker touches its lock after every job, and no job runs this long, so an
// older lock is stale even when its pid now belongs to another process.
export const LOCK_STALE_MS = 5 * 60 * 1000;

export function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export function bootTimeMs() {
  return Date.now() - os.uptime() * 1000;
}

export async function workerRunning() {
  let raw;
  let stat;
  try {
    raw = await fs.readFile(workerLockPath(), "utf8");
    stat = await fs.stat(workerLockPath());
  } catch {
    return false;
  }
  if (stat.mtimeMs < bootTimeMs() || Date.now() - stat.mtimeMs > LOCK_STALE_MS) return false;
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

// The worker's stderr goes to debug.log, so the shared modules' send warnings
// are kept.
function openDebugLog() {
  try {
    mkdirSync(pluginDataDir(), { recursive: true });
    return openSync(path.join(pluginDataDir(), "debug.log"), "a");
  } catch {
    return null;
  }
}

export function spawnWorker() {
  const fd = openDebugLog();
  try {
    const child = spawn(process.execPath, [WORKER_PATH], {
      detached: true,
      stdio: ["ignore", "ignore", fd ?? "ignore"],
      env: process.env,
      windowsHide: true,
    });
    child.on("error", () => {});
    child.unref();
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

export async function enqueueJob(job) {
  await writeJob(job);
  if (!(await workerRunning())) spawnWorker();
}
