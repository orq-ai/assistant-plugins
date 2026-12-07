#!/usr/bin/env node
// Verify `sync-shared.mjs --check` exits 0 when copies match and exits 1,
// naming the file, after one copied file is edited. The edited copy is
// restored afterwards.
//
// Usage: node test-sync-check.mjs

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = path.join(import.meta.dirname, "../..");
const script = path.join(root, "scripts/sync-shared.mjs");
const copy = path.join(root, "plugins/trace-hooks/src/redact.js");

function check() {
  return spawnSync(process.execPath, [script, "--check"], { encoding: "utf8" });
}

const clean = check();
assert.equal(clean.status, 0, `expected in-sync before edit: ${clean.stderr}`);

const original = fs.readFileSync(copy);
try {
  fs.appendFileSync(copy, "\n// drift\n");
  const drifted = check();
  assert.equal(drifted.status, 1, "expected exit 1 on drift");
  assert.match(drifted.stderr, /plugins\/trace-hooks\/src\/redact\.js/, "names the drifted file");
  assert.equal(fs.readFileSync(copy, "utf8").endsWith("// drift\n"), true, "--check must not rewrite");
} finally {
  fs.writeFileSync(copy, original);
}

assert.equal(check().status, 0, "in sync again after restore");
console.log("PASS sync --check");
