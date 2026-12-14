#!/usr/bin/env node
import { runHook } from "../src/hook.js";

await runHook((input) => [
  ...(input.invocationNum === 0 && input.initialNumSteps > 1 ? [{ type: "resume", input }] : []),
  { type: "flush", input },
]);
