#!/usr/bin/env node
// Verify links.bashOutput accepts every tool-response shape and yields the same text.
//
// Usage: node test-bash-output.mjs

import assert from "node:assert/strict";
import path from "node:path";

const linksUrl = `file://${path.join(import.meta.dirname, "../../plugins/trace-hooks/src/links.js").replaceAll("\\", "/")}`;
const { bashOutput } = await import(linksUrl);

const text = "[main abc1234] feat: add thing";
assert.equal(bashOutput(text), text, "string");
assert.equal(bashOutput({ stdout: text, stderr: "" }), text + "\n", "{stdout,stderr}");
assert.equal(bashOutput({ stdout: text }), text, "{stdout}");
assert.equal(bashOutput({ output: text }), text, "{output}");
assert.equal(bashOutput(null), "", "null");
assert.equal(bashOutput({}), "", "empty object");
assert.equal(bashOutput(42), "", "number");

console.log("PASS bashOutput shapes");
