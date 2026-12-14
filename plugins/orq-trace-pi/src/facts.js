import { attr, boolEnv, compact, doubleAttr } from "./common.js";
import { getCheckedOutBranch, getGitCommit, getRemoteUrl } from "./git.js";
import { createLogRecord } from "./otlp.js";
import { deepRedact } from "./redact.js";

const SESSION_FACT_EVENT = "orq.conversation.session_fact";
const LINK_EVENT = "orq.conversation.link";
const END_REASONS = new Set(["clear", "resume", "logout", "prompt_input_exit", "other"]);

export function vcsAttributes(cwd, { withRevision = false } = {}) {
  if (!cwd) return [];
  return compact([
    attr("vcs.repository.url.full", getRemoteUrl(cwd)),
    attr("vcs.ref.head.name", getCheckedOutBranch(cwd)),
    withRevision ? attr("vcs.ref.head.revision", getGitCommit(cwd)) : null,
  ]);
}

export function sessionTitleAttribute(title) {
  if (typeof title !== "string" || !title || boolEnv("TRACE_ORQ_REDACT_CONTENT")) return null;
  return attr("orq.session.title", deepRedact(title));
}

function resumeAttributes(payload) {
  if (payload.source !== "resume" && payload.source !== "fork") return [];
  const idleSeconds = Number(payload.seconds_since_last_response);
  return compact([
    Number.isFinite(idleSeconds) ? attr("orq.session.resume.idle_seconds", Math.round(idleSeconds)) : null,
    typeof payload.prompt_cache_likely_expired === "boolean"
      ? attr("orq.session.resume.cache_expired", payload.prompt_cache_likely_expired)
      : null,
    doubleAttr("orq.session.resume.cache_write_usd", Number(payload.estimated_cache_write_usd)),
  ]);
}

// The coding subscription the agent is signed in with, as read by the plugin
// from the agent itself. orq records it for the session's owner whichever way
// the session bills. Windows are optional usage limits (used percent, reset
// time in epoch seconds, window length in minutes).
export function subscriptionAttributes(subscription) {
  if (!subscription?.provider || !subscription.accountRef || !subscription.plan) return [];
  const prefix = "orq.session.subscription.";
  return compact([
    attr(`${prefix}provider`, subscription.provider),
    attr(`${prefix}product`, subscription.product),
    attr(`${prefix}account_ref`, subscription.accountRef),
    attr(`${prefix}plan`, subscription.plan),
    attr(`${prefix}plan_tier`, subscription.planTier),
    ...(subscription.windows ?? []).flatMap((window) => [
      doubleAttr(`${prefix}window.${window.id}.used_percent`, window.usedPercent),
      Number.isInteger(window.resetsAt) ? attr(`${prefix}window.${window.id}.resets_at`, window.resetsAt) : null,
      Number.isInteger(window.windowMinutes)
        ? attr(`${prefix}window.${window.id}.window_minutes`, window.windowMinutes)
        : null,
    ]),
  ]);
}

export function startFactRecord(sessionId, payload, cwd, subscription = null) {
  return createLogRecord({
    eventName: SESSION_FACT_EVENT,
    attributes: compact([
      attr("gen_ai.conversation.id", sessionId),
      attr("orq.session.fact", "start"),
      attr("orq.session.source", payload.source),
      attr("gen_ai.request.model", payload.model || payload.model_name),
      sessionTitleAttribute(payload.session_title),
      attr("orq.session.permission_mode", payload.permission_mode),
      ...resumeAttributes(payload),
      ...vcsAttributes(cwd, { withRevision: true }),
      ...subscriptionAttributes(subscription),
    ]),
  });
}

export function endFactRecord(sessionId, reason) {
  return createLogRecord({
    eventName: SESSION_FACT_EVENT,
    attributes: compact([
      attr("gen_ai.conversation.id", sessionId),
      attr("orq.session.fact", "end"),
      attr("orq.session.end_reason", END_REASONS.has(reason) ? reason : "other"),
    ]),
  });
}

export function cwdFactRecord(sessionId, cwd) {
  return createLogRecord({
    eventName: SESSION_FACT_EVENT,
    attributes: compact([
      attr("gen_ai.conversation.id", sessionId),
      attr("orq.session.fact", "cwd"),
      ...vcsAttributes(cwd, { withRevision: true }),
    ]),
  });
}

export function linkRecord(sessionId, { kind, ref, toolUseId, cwd }) {
  return createLogRecord({
    eventName: LINK_EVENT,
    attributes: compact([
      attr("gen_ai.conversation.id", sessionId),
      attr("orq.link.kind", kind),
      attr("orq.link.ref", ref),
      attr("orq.link.source", "agent"),
      ...vcsAttributes(cwd),
      attr("gen_ai.tool.call.id", toolUseId),
    ]),
  });
}
