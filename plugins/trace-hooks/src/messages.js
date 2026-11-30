// OTel GenAI semconv messages: { role, parts: [...] }.
//
// The orq backend stores gen_ai.input.messages / gen_ai.output.messages
// verbatim and pairs tool calls with their results on the part `id`, so this
// shape is what makes tool output render in span detail and in the thread view.

import { toStringValue, truncateBytes } from "./common.js";

export function textPartsMessage(role, content, { injected = false } = {}) {
  const text = toStringValue(content);
  if (!text) {
    return null;
  }
  const part = { type: "text", content: text };
  if (injected) part["orq.injected"] = true;
  return { role, parts: [part] };
}

export function toolResponsePartsMessage(toolCallId, response) {
  return {
    role: "tool",
    parts: [
      {
        type: "tool_call_response",
        id: toolCallId,
        response: toStringValue(response),
      },
    ],
  };
}

export const SPAN_INPUT_MAX_BYTES = 512 * 1024;

// Largest a single part may be once a span's input has to shrink. Prose keeps
// the bigger allowance. Tool payloads get a small one because the execute_tool
// span that produced them still has them whole.
const PART_MAX_BYTES = 32 * 1024;
const TOOL_PART_MAX_BYTES = 2 * 1024;

function payloadFieldOf(part) {
  if (part.type === "tool_call_response") return "response";
  if (part.type === "tool_call") return "arguments";
  return "content";
}

function isToolPart(part) {
  return part.type === "tool_call" || part.type === "tool_call_response";
}

function shrinkPart(part) {
  const field = payloadFieldOf(part);
  const limit = isToolPart(part) ? TOOL_PART_MAX_BYTES : PART_MAX_BYTES;
  const raw = part[field];
  const value = typeof raw === "string" ? raw : raw === undefined ? "" : JSON.stringify(raw);
  if (Buffer.byteLength(value, "utf8") <= limit) {
    return part;
  }
  return { ...part, [field]: truncateBytes(value, limit) };
}

function shrinkMessage(message) {
  return { ...message, parts: (message.parts ?? []).map(shrinkPart) };
}

const sizeOf = (value) => Buffer.byteLength(JSON.stringify(value), "utf8");

export function boundMessages(messages, maxBytes = SPAN_INPUT_MAX_BYTES) {
  if (sizeOf(messages) <= maxBytes) {
    return { messages, truncated: false };
  }
  const shrunk = messages.map(shrinkMessage);
  return { messages: shrunk, truncated: sizeOf(shrunk) !== sizeOf(messages) };
}
