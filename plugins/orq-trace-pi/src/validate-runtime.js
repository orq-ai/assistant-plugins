import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(path.join(import.meta.dirname, ".."));
const required = [
  "index.js",
  "package.json",
  "src/session.js",
  "src/spans.js",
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

console.log("orq-trace-pi runtime files verified");
