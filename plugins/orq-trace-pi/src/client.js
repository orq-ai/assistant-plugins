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

function settingsEndpoint() {
  try {
    const value = JSON.parse(fs.readFileSync(settingsFile(), "utf8"))?.endpoint;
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
