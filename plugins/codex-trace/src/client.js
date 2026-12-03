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
    const settings = JSON.parse(fs.readFileSync(path.join(codexHome(), "orq", "codex-trace.json"), "utf8"));
    return settings && typeof settings === "object" ? settings : {};
  } catch {
    return {};
  }
}

function settingString(name) {
  const value = readSettings()[name];
  return typeof value === "string" && value !== "" ? value : null;
}

export const client = {
  agent: "codex",
  sdkName: "orq-codex",
  stateDir() {
    return fromEnv("ORQ_CODEX_STATE_DIR") || path.join(codexHome(), "orq", "state");
  },
  apiKey() {
    return settingString("api_key") || fromEnv("ORQ_API_KEY");
  },
  endpoint() {
    return settingString("endpoint");
  },
  setOptions() {},
};
