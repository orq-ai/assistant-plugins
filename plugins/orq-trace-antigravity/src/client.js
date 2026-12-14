import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { boolEnv } from "./common.js";
import { isFactsMode } from "./mode.js";

const PLUGIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fromEnv(name) {
  const value = process.env[name];
  return typeof value === "string" && value !== "" ? value : null;
}

export function pluginRoot() {
  return fromEnv("PLUGIN_ROOT") || PLUGIN_DIR;
}

export function pluginDataDir() {
  return fromEnv("PLUGIN_DATA") || path.join(pluginRoot(), "data");
}

function readSettings() {
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(pluginRoot(), "orq.json"), "utf8"));
    return settings && typeof settings === "object" ? settings : {};
  } catch {
    return {};
  }
}

function settingString(settings, name) {
  const value = settings[name];
  return typeof value === "string" && value !== "" ? value : null;
}

// The key and the endpoint always come from one source: the env pair, else the
// plugin's orq.json, else the env key alone with the default endpoint.
function credentials() {
  const envKey = fromEnv("ORQ_API_KEY");
  const envEndpoint = fromEnv("ORQ_OTLP_ENDPOINT");
  if (envKey && envEndpoint) return { apiKey: envKey, endpoint: envEndpoint };
  const settings = readSettings();
  const fileKey = settingString(settings, "apiKey");
  if (fileKey) return { apiKey: fileKey, endpoint: settingString(settings, "endpoint") };
  return { apiKey: envKey, endpoint: null };
}

export function resolveConfig() {
  const { apiKey, endpoint } = credentials();
  return {
    apiKey,
    endpoint,
    mode: isFactsMode() ? "facts" : "full",
    disabled: boolEnv("ORQ_TRACE_DISABLED"),
  };
}

export const client = {
  agent: "antigravity",
  sdkName: "orq-antigravity",
  serviceName: "antigravity",
  honorsOtelEnv: false,
  pairsEndpointWithKey: true,
  stateDir: pluginDataDir,
  apiKey() {
    return credentials().apiKey;
  },
  endpoint() {
    return credentials().endpoint;
  },
  setOptions() {},
};
