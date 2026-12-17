import { readStdinJson } from "./common.js";
import { resolveConfig } from "./client.js";
import { enqueueJob } from "./queue.js";
import { jobRouting } from "./routing.js";

const KEPT_FIELDS = [
  "conversationId",
  "rootConversationId",
  "invocationNum",
  "modelName",
  "transcriptPath",
  "lastUserInput",
  "cwd",
  "workspacePaths",
  "hookEventName",
  "fullyIdle",
];

function trimInput(input) {
  const kept = {};
  for (const key of KEPT_FIELDS) if (input[key] !== undefined) kept[key] = input[key];
  return kept;
}

function finish() {
  process.stdout.write("{}\n", () => process.exit(0));
}

// Hooks block Antigravity, so they only queue work for the worker. They always
// print {} and exit 0, whatever happens.
export async function runHook(jobsFor) {
  try {
    const input = trimInput(await readStdinJson());
    const config = resolveConfig();
    if (!config.disabled && config.apiKey) {
      if (input.conversationId) {
        for (const job of jobsFor(input)) await enqueueJob({ ...job, agyPid: process.ppid, ...jobRouting(job.type) });
      }
    }
  } catch (err) {
    process.stderr.write(`[orq-trace] hook error: ${err?.message || err}\n`);
  }
  finish();
}
