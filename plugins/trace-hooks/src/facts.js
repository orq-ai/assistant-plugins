import fs from "node:fs";

import { attr, boolEnv, compact, doubleAttr } from "./common.js";
import { getCheckedOutBranch, getGitCommit, getRemoteUrl } from "./git.js";
import { createLogRecord } from "./otlp.js";
import { deepRedact } from "./redact.js";

const SESSION_FACT_EVENT = "orq.conversation.session_fact";
const LINK_EVENT = "orq.conversation.link";
const END_REASONS = new Set(["clear", "resume", "logout", "prompt_input_exit", "other"]);
const THREAD_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export function vcsAttributes(cwd, { withRevision = false } = {}) {
  if (!cwd) return [];
  return compact([
    attr("vcs.repository.url.full", getRemoteUrl(cwd)),
    attr("vcs.ref.head.name", getCheckedOutBranch(cwd)),
    withRevision ? attr("vcs.ref.head.revision", getGitCommit(cwd)) : null,
  ]);
}

function sessionTitleAttribute(title) {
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

export function startFactRecord(sessionId, payload, cwd) {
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

export function exportThreadId(sessionId) {
  const envFile = process.env.CLAUDE_ENV_FILE;
  if (!envFile || !THREAD_ID_PATTERN.test(sessionId)) return;
  try {
    fs.appendFileSync(envFile, `export ORQ_THREAD_ID=${sessionId}\n`, "utf8");
  } catch (err) {
    process.stderr.write(`[orq-trace] WARN: could not write CLAUDE_ENV_FILE: ${err?.message}\n`);
  }
}
