import { execFile } from "node:child_process";

import { debugLog } from "./common.js";

const TIMEOUT_MS = 10_000;

// A session routed through the orq AI Router carries the orq key in these.
// `claude auth status` would then describe that credential instead of the
// claude.ai login stored on this machine, so they are removed for the read.
const ROUTING_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS"];

// readClaudeSubscription returns the Claude plan this machine is signed in
// with, or null for an API-key login, a missing claude binary or any failure.
// It reads no credential, only what `claude auth status --json` prints. An
// abort signal kills the read in a long-lived host.
export function readClaudeSubscription({ signal } = {}) {
  const env = { ...process.env };
  for (const name of ROUTING_ENV) delete env[name];
  return new Promise((resolve) => {
    execFile(
      "claude",
      ["auth", "status", "--json"],
      { env, timeout: TIMEOUT_MS, windowsHide: true, signal },
      (err, stdout) => {
        const subscription = claudeSubscription(stdout);
        if (!subscription) {
          const reason = err ? err.message || String(err) : "printed no claude.ai plan";
          debugLog(`[orq-trace] no Claude plan: claude auth status ${reason}\n`).catch(() => {});
        }
        resolve(subscription);
      },
    );
  });
}

export function claudeSubscription(stdout) {
  let status;
  try {
    status = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!status?.loggedIn || status.authMethod !== "claude.ai" || !status.orgId || !status.subscriptionType) {
    return null;
  }
  return {
    provider: "anthropic",
    product: "claude_code",
    accountRef: status.orgId,
    plan: status.subscriptionType,
    planTier: typeof status.planTier === "string" && status.planTier ? status.planTier : undefined,
  };
}
