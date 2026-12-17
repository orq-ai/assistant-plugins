import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { attr, compact } from "./common.js";

const TIMEOUT_MS = 10_000;
const MAX_OUTPUT_BYTES = 256 * 1024;
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;
const MINUTES_PER_WEEK = 10080;

// Google's terms forbid using Antigravity credentials outside the official
// runtime, so this module never opens a credential file or calls a Google
// API. It reads only environment variables, the two documented keys of the
// CLI's settings file, and what the unmodified `agy usage --json` prints.

function settingsPath() {
  return path.join(os.homedir(), ".gemini", "antigravity-cli", "settings.json");
}

// A missing settings file is agy's default setup, a Google sign-in; a file
// that cannot be read leaves the billing mode unknown.
function readSettings() {
  let settings;
  try {
    settings = JSON.parse(fs.readFileSync(settingsPath(), "utf8"));
  } catch (err) {
    return { readable: err?.code === "ENOENT" };
  }
  return {
    readable: true,
    modelProvider: typeof settings?.modelProvider === "string" ? settings.modelProvider : null,
    gcpProject: typeof settings?.gcp?.project === "string" ? settings.gcp.project : null,
    gcpLocation: typeof settings?.gcp?.location === "string" ? settings.gcp.location : null,
  };
}

function envValue(env, name) {
  const value = env[name]?.trim();
  return value || null;
}

// How this agy session is billed. ORQ_ANTIGRAVITY_THREAD_ID is set only by
// `orq launch antigravity`; any other AGY_LLM_GATEWAY_URL is someone else's
// gateway. Either way the Google plan is not used. Only a readable settings
// file with no model provider is a Google sign-in; anything else unrecognised
// is unknown, so metered usage is never reported as plan usage.
export function billingOf(env, settings) {
  if (envValue(env, "ORQ_ANTIGRAVITY_THREAD_ID")) return { mode: "orq" };
  if (envValue(env, "AGY_LLM_GATEWAY_URL")) return { mode: "gateway" };
  if (settings.modelProvider?.toLowerCase() === "gemini") return { mode: "gemini_api_key" };
  if (envValue(env, "AGY_ADC_AUTH")?.toLowerCase() === "true" || settings.gcpProject) {
    return {
      mode: "cloud_project",
      cloudProject: settings.gcpProject || envValue(env, "GOOGLE_CLOUD_QUOTA_PROJECT"),
      cloudLocation: settings.gcpLocation || envValue(env, "GOOGLE_CLOUD_LOCATION"),
    };
  }
  if (settings.readable && !settings.modelProvider) return { mode: "google_account" };
  return { mode: "unknown" };
}

// Read in the hook, where the env is this session's own: the worker is shared.
export function jobBilling() {
  return billingOf(process.env, readSettings());
}

export function billingAttributes(billing) {
  if (!billing?.mode) return [];
  return compact([
    attr("orq.session.billing_mode", billing.mode),
    attr("orq.session.cloud_project", billing.cloudProject),
    attr("orq.session.cloud_location", billing.cloudLocation),
  ]);
}

export function withAttributes(record, attributes) {
  return attributes.length ? { ...record, attributes: [...record.attributes, ...attributes] } : record;
}

function windowMinutes(window) {
  const name = String(window || "").toLowerCase();
  const days = name.match(/(\d+)\s*[-_ ]?\s*days?\b/);
  if (days) return Number(days[1]) * MINUTES_PER_DAY;
  if (/week/.test(name)) return MINUTES_PER_WEEK;
  if (/day|daily/.test(name)) return MINUTES_PER_DAY;
  const hours = name.match(/(\d+)\s*[-_ ]?\s*h/) || (/five[-_ ]?hour/.test(name) ? [null, "5"] : null);
  return hours ? Number(hours[1]) * MINUTES_PER_HOUR : null;
}

function epochSeconds(iso) {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

// orq stores two windows, the shorter as primary. When several model groups
// share a window length, the one closest to its limit is the one that blocks.
export function antigravitySubscription(stdout) {
  let output;
  try {
    output = JSON.parse(stdout);
  } catch {
    return null;
  }
  const groups = output?.command?.name === "usage" ? output.command.data?.groups : null;
  if (!Array.isArray(groups)) return null;
  const byLength = new Map();
  for (const bucket of groups.flatMap((group) => (Array.isArray(group?.buckets) ? group.buckets : []))) {
    const minutes = windowMinutes(bucket?.window);
    const remaining = Number(bucket?.remaining_fraction);
    if (!minutes || !Number.isFinite(remaining)) continue;
    const current = byLength.get(minutes);
    if (!current || remaining < current.remaining) {
      byLength.set(minutes, { remaining, resetsAt: epochSeconds(bucket.reset_time) });
    }
  }
  if (byLength.size === 0) return null;
  const windows = [...byLength.entries()]
    .sort(([a], [b]) => a - b)
    .slice(0, 2)
    .map(([minutes, bucket], index) => ({
      id: index === 0 ? "primary" : "secondary",
      usedPercent: Math.min(100, Math.max(0, (1 - bucket.remaining) * 100)),
      resetsAt: bucket.resetsAt ?? undefined,
      windowMinutes: minutes,
    }));
  return { provider: "google", product: "antigravity", accountRef: "google-account", plan: "antigravity", windows };
}

// The worker may have been spawned by a routed session, so the gateway env is
// dropped, and tracing is off in case agy ever runs hooks for this command.
function usageEnv() {
  const env = { ...process.env, ORQ_TRACE_DISABLED: "1" };
  for (const name of Object.keys(env)) if (name.startsWith("AGY_LLM_GATEWAY_")) delete env[name];
  return env;
}

// The worker's stderr goes to debug.log, so each reason the quota is missing
// is recorded there.
function noQuota(reason) {
  process.stderr.write(`[orq-trace] no Antigravity quota: agy usage ${reason}\n`);
  return null;
}

export function readAntigravitySubscription() {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn("agy", ["usage", "--json"], {
        stdio: ["ignore", "pipe", "ignore"],
        env: usageEnv(),
        windowsHide: true,
      });
    } catch (err) {
      resolve(noQuota(`could not start: ${err?.message || err}`));
      return;
    }
    let stdout = "";
    let settled = false;
    const finish = (value, reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      resolve(value ?? noQuota(reason));
    };
    const timer = setTimeout(() => finish(null, `timed out after ${TIMEOUT_MS} ms`), TIMEOUT_MS);
    child.on("error", (err) => finish(null, `failed: ${err?.message || err}`));
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (stdout.length > MAX_OUTPUT_BYTES) finish(null, `printed more than ${MAX_OUTPUT_BYTES} bytes`);
    });
    child.on("close", (code) => {
      if (code !== 0) return finish(null, `exited with code ${code}`);
      finish(antigravitySubscription(stdout), "printed no usable quota");
    });
  });
}
