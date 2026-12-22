import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { debugLog } from "./common.js";
import { PLUGIN_NAME, PLUGIN_VERSION } from "./version.js";

const TIMEOUT_MS = 15_000;

function noPlan(reason) {
  debugLog(`[orq-trace] no ChatGPT plan: codex app-server ${reason}\n`).catch(() => {});
  return null;
}

// readChatGPTSubscription asks `codex app-server` for the ChatGPT account
// (account/read) and its usage limits (account/rateLimits/read), the requests
// Codex's own clients use. It returns null for an API-key login, a missing
// codex binary or any failure, and reads no credential itself. An abort
// signal kills the read in a long-lived host.
export function readChatGPTSubscription({ signal } = {}) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(noPlan("aborted"));
    let child;
    try {
      child = spawn("codex", ["app-server"], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    } catch (err) {
      resolve(noPlan(`could not start: ${err?.message || err}`));
      return;
    }
    let account = null;
    let settled = false;
    const finish = (value, reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      child.kill();
      resolve(value ?? noPlan(reason));
    };
    const onAbort = () => finish(null, "aborted");
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => finish(null, `timed out after ${TIMEOUT_MS} ms`), TIMEOUT_MS);
    const send = (message) => {
      if (child.stdin.writable) child.stdin.write(`${JSON.stringify(message)}\n`);
    };
    child.on("error", (err) => finish(null, `failed: ${err?.message || err}`));
    child.on("exit", (code) => finish(null, `exited with code ${code}`));
    child.stdin.on("error", (err) => finish(null, `stdin failed: ${err?.message || err}`));
    createInterface({ input: child.stdout }).on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (message?.id === 1) {
        if (!("result" in message)) return finish(null, "rejected initialize");
        send({ method: "initialized" });
        send({ id: 2, method: "account/read", params: { refreshToken: false } });
      } else if (message?.id === 2) {
        account = message.result ?? null;
        if (account?.account?.type !== "chatgpt") return finish(null, "reports no ChatGPT login");
        send({ id: 3, method: "account/rateLimits/read", params: null });
      } else if (message?.id === 3) {
        finish(codexSubscription(account, message.result), "returned no plan");
      }
    });
    send({
      id: 1,
      method: "initialize",
      params: { clientInfo: { name: PLUGIN_NAME, version: PLUGIN_VERSION } },
    });
  });
}

export function codexSubscription(accountResult, rateLimitsResult) {
  const account = accountResult?.account;
  if (account?.type !== "chatgpt") return null;
  const limits = rateLimitsResult?.rateLimits;
  const accountRef =
    accountResult?.workspaceRouting?.chatgptAccountId || rateLimitsResult?.accountId || account.accountId;
  const plan = account.planType || limits?.planType;
  if (!accountRef || !plan) return null;
  const sameAllowance = !limits?.limitId || limits.limitId === "codex";
  return {
    provider: "openai",
    product: "codex",
    accountRef,
    plan,
    windows: sameAllowance
      ? [rateLimitWindow("primary", limits?.primary), rateLimitWindow("secondary", limits?.secondary)].filter(Boolean)
      : [],
  };
}

function rateLimitWindow(id, window) {
  if (!window || typeof window.usedPercent !== "number" || !Number.isFinite(window.usedPercent)) return null;
  return {
    id,
    usedPercent: window.usedPercent,
    resetsAt: Number.isInteger(window.resetsAt) ? window.resetsAt : undefined,
    windowMinutes: Number.isInteger(window.windowDurationMins) ? window.windowDurationMins : undefined,
  };
}
