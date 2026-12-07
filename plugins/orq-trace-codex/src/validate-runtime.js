import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(path.join(import.meta.dirname, ".."));
const required = [
  ".codex-plugin/plugin.json",
  "hooks/hooks.json",
  "hooks/session-start.js",
  "hooks/user-prompt-submit.js",
  "hooks/post-tool-use.js",
  "hooks/stop.js",
  "hooks/pre-compact.js",
  "hooks/subagent-stop.js",
  "hooks/session-end.js",
  "src/handlers.js",
  "src/replay.js",
  "src/rollout.js",
  "src/messages.js",
  "src/client.js",
  "src/common.js",
  "src/config.js",
  "src/otlp.js",
  "src/state.js",
  "src/redact.js",
  "src/mode.js",
  "src/facts.js",
  "src/git.js",
  "src/links.js",
  "src/active-threads.js",
  "src/version.js",
];

for (const rel of required) {
  await fs.access(path.join(root, rel));
}

console.log("orq-trace-codex runtime files verified");
