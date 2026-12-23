#!/usr/bin/env node
// Copies shared/*.js into each plugin's src/. Each plugin installs on its own
// from its own directory, so the copies are committed; shared/ is the source.
// --check changes nothing, names each drifted file and exits 1.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const sharedDir = path.join(root, "shared");
const targets = [
  "plugins/trace-hooks/src",
  "plugins/orq-trace-codex/src",
  "plugins/orq-trace-opencode/src",
  "plugins/orq-trace-pi/src",
  "plugins/orq-trace-antigravity/src",
];
const check = process.argv.includes("--check");

const files = fs.readdirSync(sharedDir).filter((name) => name.endsWith(".js"));
const drifted = [];

for (const target of targets) {
  const targetDir = path.join(root, target);
  if (!fs.existsSync(targetDir)) continue;
  for (const name of files) {
    const source = fs.readFileSync(path.join(sharedDir, name));
    const destination = path.join(targetDir, name);
    const current = fs.existsSync(destination) ? fs.readFileSync(destination) : null;
    if (current && current.equals(source)) continue;
    drifted.push(`${target}/${name}`);
    if (!check) fs.writeFileSync(destination, source);
  }
}

if (check) {
  for (const file of drifted) console.error(`drift: ${file}`);
  if (drifted.length > 0) process.exit(1);
  console.log("shared copies are in sync");
} else {
  console.log(drifted.length ? `synced ${drifted.length} file(s)` : "already in sync");
}
