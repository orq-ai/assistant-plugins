import os from "node:os";
import path from "node:path";

function fromEnv(name) {
  const value = process.env[name];
  return typeof value === "string" && value !== "" ? value : null;
}

export const client = {
  agent: "claude-code",
  sdkName: "orq-claude-code",
  serviceName: "claude-code",
  honorsOtelEnv: true,
  pairsEndpointWithKey: false,
  // os.homedir(), not HOME || USERPROFILE: on Windows a shell such as Git Bash
  // sets HOME to a different directory than USERPROFILE, so the two launches
  // would keep separate session state and replay queues.
  stateDir() {
    return process.env.ORQ_CLAUDE_STATE_DIR || path.join(os.homedir(), ".claude", "state");
  },
  apiKey() {
    return fromEnv("CLAUDE_PLUGIN_OPTION_ORQ_API_KEY") || fromEnv("ORQ_API_KEY");
  },
  endpoint() {
    return null;
  },
  setOptions() {},
};
