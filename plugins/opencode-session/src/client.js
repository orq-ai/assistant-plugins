import os from "node:os";
import path from "node:path";

let pluginOptions = {};

function fromEnv(name) {
  const value = process.env[name];
  return typeof value === "string" && value !== "" ? value : null;
}

function stateHome() {
  return fromEnv("XDG_STATE_HOME") || path.join(os.homedir(), ".local", "state");
}

export const client = {
  agent: "opencode",
  sdkName: "orq-opencode",
  serviceName: "opencode",
  honorsOtelEnv: false,
  pairsEndpointWithKey: false,
  stateDir() {
    return fromEnv("ORQ_OPENCODE_STATE_DIR") || path.join(stateHome(), "orq", "opencode");
  },
  apiKey() {
    return fromEnv("ORQ_API_KEY");
  },
  endpoint() {
    const value = pluginOptions.endpoint;
    return typeof value === "string" && value !== "" ? value : null;
  },
  setOptions(options) {
    pluginOptions = options && typeof options === "object" ? options : {};
  },
};
