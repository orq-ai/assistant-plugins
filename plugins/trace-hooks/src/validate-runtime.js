import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(path.join(import.meta.dirname, ".."));
const required = [
  "hooks/session-start.js",
  "hooks/session-end.js",
  "hooks/cwd-changed.js",
  "hooks/post-tool-use.js",
  "hooks/pre-compact.js",
  "hooks/stop.js",
  "hooks/subagent-stop.js",
  "src/handlers.js",
  "src/client.js",
  "src/common.js",
  "src/config.js",
  "src/otlp.js",
  "src/state.js",
  "src/transcript.js",
  "src/redact.js",
  "src/mode.js",
  "src/facts.js",
  "src/git.js",
  "src/links.js",
  "src/active-threads.js",
  "src/version.js",
];

for (const rel of required) {
  const full = path.join(root, rel);
  await fs.access(full);
}

console.log("orq-claude-plugin runtime files verified");
