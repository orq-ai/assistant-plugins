#!/usr/bin/env node
import { handlePostToolUse, runSafely } from "../src/handlers.js";

const linkKind = process.argv[2];

await runSafely(() => handlePostToolUse(linkKind));
