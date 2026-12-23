import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function settingsFile() {
  const agentDir = process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
  return path.join(agentDir, "orq", "orq-trace-pi.json");
}

function fromEnv(name) {
  const value = process.env[name];
  return typeof value === "string" && value !== "" ? value : null;
}

function stateHome() {
  return fromEnv("XDG_STATE_HOME") || path.join(os.homedir(), ".local", "state");
}

function readSettings() {
  try {
    const settings = JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
    return settings && typeof settings === "object" ? settings : {};
  } catch {
    return {};
  }
}

function settingString(settings, name) {
  const value = settings[name];
  return typeof value === "string" && value !== "" ? value : null;
}

// The key and the endpoint always come from one source. `orq launch pi` sets
// both env vars for the chosen profile, so that pair wins; otherwise the file
// written by `orq connect pi capture` supplies both. A file key without an
// endpoint, or an env key alone, falls back to the default endpoint.
function credentials() {
  const envKey = fromEnv("ORQ_API_KEY");
  const envEndpoint = fromEnv("ORQ_OTLP_ENDPOINT");
  if (envKey && envEndpoint) return { apiKey: envKey, endpoint: envEndpoint };
  const settings = readSettings();
  const fileKey = settingString(settings, "api_key");
  if (fileKey) return { apiKey: fileKey, endpoint: settingString(settings, "endpoint") };
  return { apiKey: envKey, endpoint: null };
}

export const client = {
  agent: "pi",
  sdkName: "orq-pi",
  serviceName: "pi",
  honorsOtelEnv: false,
  pairsEndpointWithKey: true,
  stateDir() {
    return fromEnv("ORQ_PI_STATE_DIR") || path.join(stateHome(), "orq", "pi");
  },
  apiKey() {
    return credentials().apiKey;
  },
  endpoint() {
    return credentials().endpoint;
  },
  setOptions() {},
};
