import { createHash } from "node:crypto";

import { attr, compact, nowUnixNano, stableSpanId, toStringValue, truncateBytes } from "./common.js";
import { getGitBranch, getGitCommit, getRepoRelativeCwd } from "./git.js";
import { createSpan } from "./otlp.js";
import { sanitizeContent } from "./redact.js";

const ROOT_SPAN_NAME = "orq.opencode.session";
const FRAMEWORK_NAME = "opencode";
const TOOL_PAYLOAD_MAX_BYTES = 1024 * 1024;
const STATUS_ERROR = 2;

export function traceIdFor(sessionId) {
  return createHash("sha256").update(`orq-opencode:${sessionId}`).digest("hex").slice(0, 32);
}

export function rootSpanIdFor(sessionId) {
  return stableSpanId(traceIdFor(sessionId), "root");
}

function capToolPayload(value) {
  return truncateBytes(toStringValue(sanitizeContent(value)), TOOL_PAYLOAD_MAX_BYTES);
}

function threadSpan(sessionId, { spanId, parentSpanId, name, startTimeUnixNano, endTimeUnixNano, attributes }) {
  return createSpan({
    traceId: traceIdFor(sessionId),
    spanId,
    parentSpanId: parentSpanId ?? undefined,
    name,
    kind: 1,
    startTimeUnixNano,
    endTimeUnixNano,
    attributes: compact([...attributes, attr("orq.thread_id", sessionId)]),
  });
}

export function buildRootSpan({ sessionId, startTimeNs, cwd, model, totalTurns, totalToolCalls }) {
  return threadSpan(sessionId, {
    spanId: rootSpanIdFor(sessionId),
    parentSpanId: null,
    name: ROOT_SPAN_NAME,
    startTimeUnixNano: startTimeNs,
    endTimeUnixNano: nowUnixNano(),
    attributes: [
      attr("orq.span.kind", "workflow"),
      attr("gen_ai.operation.name", ROOT_SPAN_NAME),
      attr("orq.trace.framework.name", FRAMEWORK_NAME),
      attr("metadata.session_id", sessionId),
      attr("metadata.cwd", cwd ? getRepoRelativeCwd(cwd) : null),
      attr("metadata.model", model || ""),
      attr("metadata.git.commit", cwd ? getGitCommit(cwd) : null),
      attr("metadata.git.branch", cwd ? getGitBranch(cwd) : null),
      attr("metadata.total_turns", totalTurns),
      attr("metadata.total_tool_calls", totalToolCalls),
    ],
  });
}

export function buildToolSpan({ rootId, agentId, callId, tool, input, result, error, startTimeNs, endTimeNs }) {
  const args = capToolPayload(input);
  const output = capToolPayload(error ? error.message || error : result);
  const span = threadSpan(rootId, {
    spanId: stableSpanId(traceIdFor(rootId), `tool:${callId}`),
    parentSpanId: rootSpanIdFor(rootId),
    name: `execute_tool ${tool}`,
    startTimeUnixNano: startTimeNs,
    endTimeUnixNano: endTimeNs,
    attributes: [
      attr("orq.span.kind", "tool"),
      attr("orq.trace.framework.name", FRAMEWORK_NAME),
      attr("gen_ai.agent.id", agentId),
      attr("gen_ai.tool.name", tool),
      attr("gen_ai.tool.call.id", callId),
      attr("gen_ai.tool.call.arguments", args),
      attr("gen_ai.tool.call.result", output),
      attr("gen_ai.input", args),
      attr("gen_ai.output", output),
    ],
  });
  if (error) span.status = { code: STATUS_ERROR, message: truncateBytes(String(error.message || error), 1024) };
  return span;
}
