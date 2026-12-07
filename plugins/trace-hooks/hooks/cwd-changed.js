#!/usr/bin/env node
import { handleCwdChanged, runSafely } from "../src/handlers.js";

await runSafely(handleCwdChanged);
