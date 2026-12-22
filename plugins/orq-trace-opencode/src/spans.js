import { createHash } from "node:crypto";

import { attr, compact, nowUnixNano, stableSpanId, toStringValue, truncateBytes } from "./common.js";
import { getGitBranch, getGitCommit, getRepoRelativeCwd } from "./git.js";
import { boundMessages } from "./messages.js";
import { createSpan } from "./otlp.js";
import { sanitizeContent } from "./redact.js";

const ROOT_SPAN_NAME = "orq.opencode.session";
const FRAMEWORK_NAME = "opencode";
const TOOL_PAYLOAD_MAX_BYTES = 1024 * 1024;
const STATUS_ERROR = 2;
const SPAN_KIND_INTERNAL = 1;
const SPAN_KIND_CLIENT = 3;
// OpenCode's provider ids, where they differ from the gen_ai.system name orq prices by.
const PROVIDER_SYSTEMS = { "claude-agent": "anthropic" };
const FINISH_REASONS = { "tool-calls": "tool_call", stop: "stop", length: "length", "content-filter": "content_filter" };

export function traceIdFor(sessionId) {
  return createHash("sha256").update(`orq-opencode:${sessionId}`).digest("hex").slice(0, 32);
}

export function rootSpanIdFor(sessionId) {
  return stableSpanId(traceIdFor(sessionId), "root");
}

function capToolPayload(value) {
  return truncateBytes(toStringValue(sanitizeContent(value)), TOOL_PAYLOAD_MAX_BYTES);
}

function threadSpan(sessionId, { spanId, parentSpanId, name, kind = SPAN_KIND_INTERNAL, startTimeUnixNano, endTimeUnixNano, attributes }) {
  return createSpan({
    traceId: traceIdFor(sessionId),
    spanId,
    parentSpanId: parentSpanId ?? undefined,
    name,
    kind,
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

function sanitizePart(part) {
  if (part.type === "tool_call") return { ...part, arguments: sanitizeContent(part.arguments) };
  if (part.type === "tool_call_response") return { ...part, response: sanitizeContent(part.response) };
  return { ...part, content: sanitizeContent(part.content) };
}

function sanitizeMessage(message) {
  return { ...message, parts: message.parts.map(sanitizePart) };
}

function msToUnixNano(ms) {
  return String(BigInt(Math.trunc(ms)) * 1_000_000n);
}

function usageAttrs(tokens) {
  if (!tokens) return [];
  const cacheRead = tokens.cache?.read ?? 0;
  const cacheWrite = tokens.cache?.write ?? 0;
  const reasoning = tokens.reasoning ?? 0;
  const input = (tokens.input ?? 0) + cacheRead + cacheWrite;
  const output = (tokens.output ?? 0) + reasoning;
  return [
    attr("gen_ai.usage.input_tokens", input),
    attr("gen_ai.usage.output_tokens", output),
    attr("gen_ai.usage.total_tokens", input + output),
    attr("orq.usage.input_includes_cache", true),
    attr("gen_ai.usage.prompt_tokens", input),
    attr("gen_ai.usage.completion_tokens", output),
    attr("gen_ai.usage.cache_read.input_tokens", cacheRead),
    attr("gen_ai.usage.cache_write.input_tokens", cacheWrite),
    attr("gen_ai.usage.reasoning.output_tokens", reasoning),
  ];
}

// One model step of a session that did not go through the orq router, in the
// root session's trace; a subagent's step names the child session as its agent.
export function buildChatSpan(rootId, call) {
  const modelName = call.model?.id || FRAMEWORK_NAME;
  const providerId = call.model?.providerID;
  const system = PROVIDER_SYSTEMS[providerId] ?? providerId ?? null;
  const subagent = call.sessionId !== rootId;
  const hasToolCalls = call.output.some((part) => part.type === "tool_call");
  const finishReason = call.error
    ? "error"
    : (FINISH_REASONS[call.finish] ?? (call.finish || (hasToolCalls ? "tool_call" : "stop")));
  const { messages: input } = boundMessages(call.inputs.map(sanitizeMessage));
  const output = sanitizeMessage({ role: "assistant", parts: call.output, finish_reason: finishReason });
  const span = threadSpan(rootId, {
    spanId: stableSpanId(traceIdFor(rootId), `chat:${call.assistantMessageID}`),
    parentSpanId: rootSpanIdFor(rootId),
    name: `chat ${modelName}`,
    kind: SPAN_KIND_CLIENT,
    startTimeUnixNano: msToUnixNano(call.startedMs),
    endTimeUnixNano: msToUnixNano(call.endedMs),
    attributes: [
      attr("orq.span.kind", "llm"),
      attr("orq.trace.framework.name", FRAMEWORK_NAME),
      attr("gen_ai.operation.name", "chat"),
      attr("gen_ai.system", system),
      attr("gen_ai.provider.name", system),
      attr("gen_ai.request.model", modelName),
      attr("gen_ai.response.model", modelName),
      attr("gen_ai.response.finish_reasons", [finishReason]),
      ...usageAttrs(call.tokens),
      attr("orq.coding_assistant.call", subagent ? "subagent" : "main"),
      attr("gen_ai.agent.id", subagent ? call.sessionId : null),
      attr("orq.conversation.event_id", `${call.sessionId}:${call.assistantMessageID}`),
      attr("orq.conversation.segment", call.segment),
      attr("orq.conversation.branch", 0),
      attr("orq.conversation.message_from", call.messageFrom),
      attr("orq.conversation.message_to", call.messageTo),
      attr("orq.conversation.input_count", call.inputCount),
      attr("orq.conversation.user_turn", call.userTurn === true),
      attr("gen_ai.input.messages", JSON.stringify(input)),
      attr("gen_ai.output.messages", JSON.stringify([output])),
    ],
  });
  if (call.error) span.status = { code: STATUS_ERROR, message: truncateBytes(toStringValue(sanitizeContent(call.error)), 1024) };
  return span;
}
