#!/usr/bin/env node
import { runHook } from "../src/hook.js";

await runHook((input) => [
  ...(input.invocationNum === 0 ? [{ type: "resume", input }] : []),
  { type: "flush", input },
]);
