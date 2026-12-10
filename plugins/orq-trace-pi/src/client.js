import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SETTINGS_FILE = fileURLToPath(new URL("../orq-settings.json", import.meta.url));

function fromEnv(name) {
  const value = process.env[name];
  return typeof value === "string" && value !== "" ? value : null;
}

function stateHome() {
  return fromEnv("XDG_STATE_HOME") || path.join(os.homedir(), ".local", "state");
}

function settingsEndpoint() {
  try {
    const value = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"))?.endpoint;
    return typeof value === "string" && value !== "" ? value : null;
  } catch {
    return null;
  }
}

export const client = {
  agent: "pi",
  sdkName: "orq-pi",
  serviceName: "pi",
  honorsOtelEnv: false,
  pairsEndpointWithKey: false,
  stateDir() {
    return fromEnv("ORQ_PI_STATE_DIR") || path.join(stateHome(), "orq", "pi");
  },
  apiKey() {
    return fromEnv("ORQ_API_KEY");
  },
  endpoint() {
    return settingsEndpoint();
  },
  setOptions() {},
};
