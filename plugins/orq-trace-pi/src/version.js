import { readFileSync } from "node:fs";

function readManifest() {
  try {
    return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) ?? {};
  } catch {
    return {};
  }
}

const manifest = readManifest();

export const PLUGIN_VERSION = typeof manifest.version === "string" ? manifest.version : "unknown";
export const PLUGIN_NAME = typeof manifest.name === "string" ? manifest.name : "orq-trace";
