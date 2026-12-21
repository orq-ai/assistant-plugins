import { createHash } from "node:crypto";

import { attr, compact, nowUnixNano, stableSpanId, toStringValue, truncateBytes } from "./common.js";
import { getGitBranch, getGitCommit, getRemoteUrl, getRepoRelativeCwd } from "./git.js";
import { boundMessages, textPartsMessage, toolResponsePartsMessage } from "./messages.js";
import { createSpan } from "./otlp.js";
import { sanitizeContent } from "./redact.js";

const ROOT_SPAN_NAME = "orq.pi.session";
const FRAMEWORK_NAME = "pi";
const TOOL_PAYLOAD_MAX_BYTES = 1024 * 1024;
const STATUS_CODE_ERROR = 2;
const STATUS_MESSAGE_MAX_BYTES = 1024;
const FINISH_REASONS = { stop: "stop", toolUse: "tool_call", length: "length", error: "error", aborted: "error" };

export function traceIdFor(sessionId) {
  return createHash("sha256").update(`orq-pi:${sessionId}`).digest("hex").slice(0, 32);
}

export function rootSpanIdFor(sessionId) {
  return stableSpanId(traceIdFor(sessionId), "root");
}

function msToUnixNano(ms) {
  return (BigInt(Math.round(ms)) * 1000000n).toString();
}

export function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (block?.type === "text") return block.text;
      if (block?.type === "image") return "[image]";
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function assistantParts(content) {
  const parts = [];
  for (const block of Array.isArray(content) ? content : []) {
    if (block?.type === "text" && block.text) {
      parts.push({ type: "text", content: block.text });
    } else if (block?.type === "thinking" && block.thinking && !block.redacted) {
      parts.push({ type: "reasoning", content: block.thinking });
    } else if (block?.type === "toolCall") {
      parts.push({ type: "tool_call", id: block.id, name: block.name, arguments: block.arguments ?? {} });
    }
  }
  return parts;
}

function partsMessage(message) {
  if (message?.role === "user" || message?.role === "system") {
    return textPartsMessage(message.role, contentText(message.content));
  }
  if (message?.role === "toolResult") {
    return toolResponsePartsMessage(message.toolCallId, contentText(message.content));
  }
  if (message?.role === "assistant") {
    const parts = assistantParts(message.content);
    return parts.length > 0 ? { role: "assistant", parts } : null;
  }
  return null;
}

export function partsMessages(messages) {
  return (Array.isArray(messages) ? messages : []).map(partsMessage).filter(Boolean);
}

export function toolCallCount(message) {
  return assistantParts(message?.content).filter((part) => part.type === "tool_call").length;
}

function sanitizePart(part) {
  if (part.type === "tool_call") {
    return { ...part, arguments: sanitizeContent(part.arguments) };
  }
  if (part.type === "tool_call_response") {
    return { ...part, response: sanitizeContent(part.response) };
  }
  return { ...part, content: sanitizeContent(part.content) };
}

function sanitizeMessage(message) {
  return { ...message, parts: message.parts.map(sanitizePart) };
}

function usageAttrs(usage = {}) {
  const cacheRead = usage.cacheRead ?? 0;
  const cacheWrite = usage.cacheWrite ?? 0;
  const input = (usage.input ?? 0) + cacheRead + cacheWrite;
  const output = usage.output ?? 0;
  return compact([
    attr("gen_ai.usage.input_tokens", input),
    attr("gen_ai.usage.output_tokens", output),
    attr("gen_ai.usage.total_tokens", input + output),
    attr("orq.usage.input_includes_cache", true),
    attr("gen_ai.usage.prompt_tokens", input),
    attr("gen_ai.usage.completion_tokens", output),
    attr("gen_ai.usage.cache_read.input_tokens", cacheRead),
    attr("gen_ai.usage.cache_write.input_tokens", cacheWrite),
    attr("gen_ai.usage.reasoning.output_tokens", usage.reasoning ?? 0),
  ]);
}

function errorStatus(message) {
  return {
    code: STATUS_CODE_ERROR,
    message: truncateBytes(toStringValue(sanitizeContent(message)), STATUS_MESSAGE_MAX_BYTES),
  };
}

function threadSpan(sessionId, { spanId, parentSpanId, name, kind, startTimeUnixNano, endTimeUnixNano, attributes, status }) {
  const span = createSpan({
    traceId: traceIdFor(sessionId),
    spanId,
    parentSpanId: parentSpanId ?? undefined,
    name,
    kind,
    startTimeUnixNano,
    endTimeUnixNano,
    attributes: compact([...attributes, attr("orq.thread_id", sessionId)]),
  });
  if (status) span.status = status;
  return span;
}

export function chatSpan({ sessionId, cwd, message, input, window }) {
  const model = message.model || FRAMEWORK_NAME;
  const startMs = typeof message.timestamp === "number" ? message.timestamp : Date.now();
  const endMs = typeof message.durationMs === "number" ? startMs + message.durationMs : Date.now();
  const { messages: boundedInput } = boundMessages(input.map(sanitizeMessage));
  const output = {
    role: "assistant",
    parts: assistantParts(message.content).map(sanitizePart),
    finish_reason: FINISH_REASONS[message.stopReason] || "stop",
  };

  return threadSpan(sessionId, {
    spanId: stableSpanId(traceIdFor(sessionId), `chat:${message.responseId ?? ""}:${startMs}`),
    parentSpanId: rootSpanIdFor(sessionId),
    name: `chat ${model}`,
    kind: 3,
    startTimeUnixNano: msToUnixNano(startMs),
    endTimeUnixNano: msToUnixNano(Math.max(startMs, endMs)),
    status: message.stopReason === "error" ? errorStatus(message.errorMessage || "model call failed") : null,
    attributes: [
      attr("orq.span.kind", "llm"),
      attr("orq.trace.framework.name", FRAMEWORK_NAME),
      attr("gen_ai.operation.name", "chat"),
      attr("gen_ai.system", message.provider),
      attr("gen_ai.provider.name", message.provider),
      attr("gen_ai.request.model", model),
      attr("gen_ai.response.model", message.responseModel || model),
      attr("gen_ai.response.id", message.responseId),
      attr("gen_ai.response.finish_reasons", [output.finish_reason]),
      attr("orq.coding_assistant.call", "main"),
      attr("vcs.repository.url.full", cwd ? getRemoteUrl(cwd) : null),
      attr("orq.conversation.segment", window.segment),
      attr("orq.conversation.branch", 0),
      attr("orq.conversation.message_from", window.messageFrom),
      attr("orq.conversation.message_to", window.messageTo),
      attr("orq.conversation.input_count", window.inputCount),
      window.compacted ? attr("gen_ai.conversation.compacted", true) : null,
      attr("gen_ai.input.messages", JSON.stringify(boundedInput)),
      attr("gen_ai.output.messages", JSON.stringify([output])),
      ...usageAttrs(message.usage),
    ],
  });
}

function capToolPayload(value) {
  return truncateBytes(toStringValue(sanitizeContent(value)), TOOL_PAYLOAD_MAX_BYTES);
}

export function toolSpan({ sessionId, tool }) {
  const traceId = traceIdFor(sessionId);
  const args = capToolPayload(tool.args);
  const result = capToolPayload(tool.resultText);
  return threadSpan(sessionId, {
    spanId: stableSpanId(traceId, `tool:${tool.callId}`),
    parentSpanId: tool.parentCallId ? stableSpanId(traceId, `tool:${tool.parentCallId}`) : rootSpanIdFor(sessionId),
    name: `execute_tool ${tool.name}`,
    kind: 1,
    startTimeUnixNano: msToUnixNano(tool.startMs),
    endTimeUnixNano: msToUnixNano(Math.max(tool.startMs, tool.endMs)),
    status: tool.isError ? errorStatus(tool.resultText || "tool call failed") : null,
    attributes: [
      attr("orq.span.kind", "tool"),
      attr("orq.trace.framework.name", FRAMEWORK_NAME),
      attr("gen_ai.tool.name", tool.name),
      attr("gen_ai.tool.call.id", tool.callId),
      attr("gen_ai.tool.call.arguments", args),
      attr("gen_ai.tool.call.result", result),
      attr("gen_ai.input", args),
      attr("gen_ai.output", result),
    ],
  });
}

export function rootSpan({ sessionId, startTimeNs, cwd, model, totalTurns, totalToolCalls }) {
  return threadSpan(sessionId, {
    spanId: rootSpanIdFor(sessionId),
    parentSpanId: null,
    name: ROOT_SPAN_NAME,
    kind: 1,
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
