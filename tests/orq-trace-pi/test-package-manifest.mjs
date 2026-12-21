#!/usr/bin/env node
// Verify the root package.json, which is the Pi package manifest. A user who
// runs `pi install git:github.com/orq-ai/assistant-plugins` gets whatever its
// `pi` key lists, so a moved or renamed extension would install cleanly and
// then capture nothing. Dropping the `pi` key is worse: Pi falls back to its
// conventional directories and loads every skill under skills/.
//
// Usage: node test-package-manifest.mjs

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "../..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

assert.ok(manifest.keywords?.includes("pi-package"), 'root package.json must keep the "pi-package" keyword');
assert.ok(manifest.pi && typeof manifest.pi === "object", 'root package.json must keep the "pi" key');
assert.deepEqual(
  Object.keys(manifest.pi),
  ["extensions"],
  'the "pi" key lists extensions only: a skills, prompts or themes entry would load them into Pi',
);

const extensions = manifest.pi.extensions;
assert.ok(Array.isArray(extensions) && extensions.length > 0, "pi.extensions must list at least one extension");

for (const entry of extensions) {
  const file = path.resolve(root, entry);
  assert.ok(file.startsWith(root + path.sep), `${entry} must stay inside the repository`);
  assert.ok(fs.existsSync(file), `${entry} does not exist`);
  const extension = (await import(pathToFileURL(file).href)).default;
  assert.equal(typeof extension, "function", `${entry} must default-export the extension function`);
}

console.log(`root Pi package manifest verified (${extensions.length} extension)`);
