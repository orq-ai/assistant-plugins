import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function fromEnv(name) {
  const value = process.env[name];
  return typeof value === "string" && value !== "" ? value : null;
}

function codexHome() {
  return fromEnv("CODEX_HOME") || path.join(os.homedir(), ".codex");
}

function readSettings() {
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(codexHome(), "orq", "orq-trace-codex.json"), "utf8"));
    return settings && typeof settings === "object" ? settings : {};
  } catch {
    return {};
  }
}

function settingString(settings, name) {
  const value = settings[name];
  return typeof value === "string" && value !== "" ? value : null;
}

// The key and the endpoint always come from one source. `orq launch codex`
// sets both env vars for the chosen profile, so that pair wins; otherwise the
// key file written by `orq connect` supplies both. A file key without an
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
  agent: "codex",
  sdkName: "orq-codex",
  serviceName: "codex",
  honorsOtelEnv: false,
  pairsEndpointWithKey: true,
  stateDir() {
    return fromEnv("ORQ_CODEX_STATE_DIR") || path.join(codexHome(), "orq", "state");
  },
  apiKey() {
    return credentials().apiKey;
  },
  endpoint() {
    return credentials().endpoint;
  },
  setOptions() {},
};
