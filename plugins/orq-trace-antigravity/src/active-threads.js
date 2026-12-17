import fs from "node:fs/promises";
import path from "node:path";

import { client } from "./client.js";
import { getActiveProfile } from "./config.js";
import { withFileLock } from "./state.js";

const ACTIVE_FILE_NAME = "orq-open-threads.json";
const MAX_ENTRY_AGE_MS = 24 * 60 * 60 * 1000;

function activeFilePath(gitDir) {
  return path.join(gitDir, ACTIVE_FILE_NAME);
}

// Only a missing or empty file reads as no threads. Anything else we cannot
// read is left alone: rewriting it would drop other sessions or a newer schema.
async function readActiveThreads(file) {
  let raw;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return {};
    throw err;
  }
  if (!raw.trim()) return {};
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(`${ACTIVE_FILE_NAME} is not valid JSON; leaving it unchanged`);
  }
  if (data?.version !== 1 || !data.threads || typeof data.threads !== "object") {
    throw new Error(`${ACTIVE_FILE_NAME} has an unsupported format; leaving it unchanged`);
  }
  return data.threads;
}

function pruneStaleThreads(threads, nowMs) {
  return Object.fromEntries(
    Object.entries(threads).filter(([, entry]) => {
      const updatedMs = Date.parse(entry?.updated_at);
      return Number.isFinite(updatedMs) && nowMs - updatedMs <= MAX_ENTRY_AGE_MS;
    }),
  );
}

async function writeActiveThreads(file, threads) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify({ version: 1, threads })}\n`, "utf8");
  try {
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
}

async function updateActiveThreads(gitDir, update) {
  const file = activeFilePath(gitDir);
  await withFileLock(`${file}.lock`, file, async () => {
    const nowMs = Date.now();
    const threads = pruneStaleThreads(await readActiveThreads(file), nowMs);
    update(threads, new Date(nowMs).toISOString());
    await writeActiveThreads(file, threads);
  });
}

function activeEntry(previous, now) {
  return {
    agent: client.agent,
    started_at: previous?.started_at || now,
    updated_at: now,
    profile: getActiveProfile(),
  };
}

export async function addActiveThread(gitDir, sessionId, previousEntry = null) {
  await updateActiveThreads(gitDir, (threads, now) => {
    threads[sessionId] = activeEntry(previousEntry ?? threads[sessionId], now);
  });
}

export async function removeActiveThread(gitDir, sessionId) {
  const file = activeFilePath(gitDir);
  try {
    await fs.access(file);
  } catch {
    return null;
  }
  let removed = null;
  await updateActiveThreads(gitDir, (threads) => {
    removed = threads[sessionId] ?? null;
    delete threads[sessionId];
  });
  return removed;
}

export async function moveActiveThread(fromGitDir, toGitDir, sessionId) {
  if (fromGitDir === toGitDir) {
    return;
  }
  const previous = fromGitDir ? await removeActiveThread(fromGitDir, sessionId) : null;
  if (toGitDir) {
    await addActiveThread(toGitDir, sessionId, previous);
  }
}
