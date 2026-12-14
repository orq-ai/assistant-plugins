import { readStdinJson } from "./common.js";
import { resolveConfig } from "./client.js";
import { enqueueJob } from "./queue.js";

function finish() {
  process.stdout.write("{}\n", () => process.exit(0));
}

// Hooks block Antigravity, so they only queue work for the worker. They always
// print {} and exit 0, whatever happens.
export async function runHook(jobsFor) {
  try {
    const input = await readStdinJson();
    const config = resolveConfig();
    if (!config.disabled && config.apiKey) {
      if (input.conversationId) {
        for (const job of jobsFor(input)) await enqueueJob({ ...job, agyPid: process.ppid });
      }
    }
  } catch (err) {
    process.stderr.write(`[orq-trace] hook error: ${err?.message || err}\n`);
  }
  finish();
}
