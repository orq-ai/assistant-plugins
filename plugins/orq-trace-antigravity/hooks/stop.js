#!/usr/bin/env node
import { runHook } from "../src/hook.js";

await runHook((input) => [{ type: "flush", input }]);
