import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(path.join(import.meta.dirname, ".."));
const required = [
  "plugin.json",
  "hooks.json",
  "hooks/session-start.js",
  "hooks/pre-invocation.js",
  "hooks/post-tool-use.js",
  "hooks/post-invocation.js",
  "hooks/stop.js",
  "src/hook.js",
  "src/client.js",
  "src/queue.js",
  "src/worker.js",
  "src/session.js",
  "src/transcript.js",
  "src/replay.js",
  "src/spans.js",
  "src/common.js",
  "src/config.js",
  "src/otlp.js",
  "src/state.js",
  "src/redact.js",
  "src/mode.js",
  "src/routing.js",
  "src/subscription.js",
  "src/facts.js",
  "src/git.js",
  "src/links.js",
  "src/active-threads.js",
  "src/version.js",
];

for (const rel of required) {
  await fs.access(path.join(root, rel));
}

console.log("orq-trace-antigravity runtime files verified");
