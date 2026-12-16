import { createHash } from "node:crypto";

import { attr, compact, nowUnixNano, toStringValue, truncateBytes } from "./common.js";
import { getGitBranch, getGitCommit, getRepoRelativeCwd } from "./git.js";
import { boundMessages, textPartsMessage, toolResponsePartsMessage } from "./messages.js";
import { createSpan } from "./otlp.js";
import { sanitizeContent } from "./redact.js";

const ROOT_SPAN_NAME = "orq.antigravity.session";
const FRAMEWORK_NAME = "antigravity";
const TOOL_PAYLOAD_MAX_BYTES = 1024 * 1024;
const STATUS_CODE_ERROR = 2;
const STATUS_MESSAGE_MAX_BYTES = 1024;

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

export function traceIdFor(rootConversationId) {
  return sha256(`orq-antigravity:${rootConversationId}`).slice(0, 32);
}

export function rootSpanIdFor(rootConversationId) {
  return sha256(`orq-antigravity:${rootConversationId}`).slice(0, 16);
}

export function spanIdFor(key) {
  return sha256(key).slice(0, 16);
}

export function toolCallIdFor(conversationId, modelIndex, position) {
  return `${conversationId}:${modelIndex}:${position}`;
}

export function subagentSpanIdFor(subagentConversationId) {
  return spanIdFor(subagentConversationId);
}

function providerOf(model) {
  if (/^gemini/i.test(model)) return "gcp.gemini";
  if (/^claude/i.test(model)) return "anthropic";
  if (/^gpt/i.test(model)) return "openai";
  return null;
}

function sanitizePart(part) {
  if (part.type === "tool_call") return { ...part, arguments: sanitizeContent(part.arguments) };
  if (part.type === "tool_call_response") return { ...part, response: sanitizeContent(part.response) };
  return { ...part, content: sanitizeContent(part.content) };
}

function sanitizeMessage(message) {
  return { ...message, parts: message.parts.map(sanitizePart) };
}

function capToolPayload(value) {
  return truncateBytes(toStringValue(sanitizeContent(value)), TOOL_PAYLOAD_MAX_BYTES);
}

function errorStatus(message) {
  return {
    code: STATUS_CODE_ERROR,
    message: truncateBytes(message, STATUS_MESSAGE_MAX_BYTES),
  };
}

function contentErrorStatus(content) {
  return errorStatus(toStringValue(sanitizeContent(content)));
}

export function inputMessages(steps) {
  return compact(
    steps.map((step) => {
      if (step.kind === "user") return textPartsMessage("user", step.text);
      if (step.kind === "system") return textPartsMessage("system", step.text);
      if (step.kind === "tool_result") return toolResponsePartsMessage(step.toolCallId, step.output);
      return null;
    }),
  );
}

function outputMessage(conversationId, model) {
  const parts = compact([
    model.thinking ? { type: "reasoning", content: model.thinking } : null,
    model.text ? { type: "text", content: model.text } : null,
    ...model.toolCalls.map((call, position) => ({
      type: "tool_call",
      id: toolCallIdFor(conversationId, model.index, position),
      name: call.name,
      arguments: call.args,
    })),
  ]);
  return { role: "assistant", parts, finish_reason: model.toolCalls.length > 0 ? "tool_call" : "stop" };
}

function usageAttrs(usage) {
  const input = usage.input + usage.cacheRead;
  return compact([
    attr("gen_ai.usage.input_tokens", input),
    attr("gen_ai.usage.output_tokens", usage.output),
    attr("gen_ai.usage.total_tokens", input + usage.output),
    attr("orq.usage.input_includes_cache", true),
    attr("gen_ai.usage.prompt_tokens", input),
    attr("gen_ai.usage.completion_tokens", usage.output),
    attr("gen_ai.usage.cache_read.input_tokens", usage.cacheRead),
  ]);
}

function threadSpan(context, { spanId, parentSpanId, name, kind, startTimeUnixNano, endTimeUnixNano, attributes, status }) {
  const span = createSpan({
    traceId: context.traceId,
    spanId,
    parentSpanId: parentSpanId ?? undefined,
    name,
    kind,
    startTimeUnixNano,
    endTimeUnixNano,
    attributes: compact([...attributes, attr("orq.thread_id", context.rootConversationId)]),
  });
  if (status) span.status = status;
  return span;
}

function errorSpan(context, step) {
  const eventId = `${context.conversationId}:${step.index}`;
  return threadSpan(context, {
    spanId: spanIdFor(eventId),
    parentSpanId: context.parentSpanId,
    name: "error",
    kind: 1,
    startTimeUnixNano: step.time,
    endTimeUnixNano: step.time,
    status: contentErrorStatus(step.error || "error"),
    attributes: [
      attr("orq.trace.framework.name", FRAMEWORK_NAME),
      attr("orq.coding_assistant.call", context.subagent ? "subagent" : "main"),
      attr("gen_ai.agent.id", context.subagent ? context.conversationId : null),
      attr("orq.conversation.event_id", eventId),
    ],
  });
}

function chatSpan(context, call) {
  const { model } = call;
  const modelName = model.model || FRAMEWORK_NAME;
  const provider = providerOf(modelName);
  const { messages: input } = boundMessages(inputMessages(call.inputs).map(sanitizeMessage));
  const output = sanitizeMessage(outputMessage(context.conversationId, model));
  return threadSpan(context, {
    spanId: spanIdFor(`${context.conversationId}:${model.index}`),
    parentSpanId: context.parentSpanId,
    name: `chat ${modelName}`,
    kind: 3,
    startTimeUnixNano: model.time,
    endTimeUnixNano: call.endTime,
    status: model.status === "ERROR" ? errorStatus("model call failed") : null,
    attributes: [
      attr("orq.span.kind", "llm"),
      attr("orq.trace.framework.name", FRAMEWORK_NAME),
      attr("gen_ai.operation.name", "chat"),
      attr("gen_ai.system", provider),
      attr("gen_ai.provider.name", provider),
      attr("gen_ai.request.model", modelName),
      attr("gen_ai.response.model", modelName),
      attr("gen_ai.response.finish_reasons", [output.finish_reason]),
      attr("orq.billing.caller_credentials", context.callerCredentials || null),
      attr("orq.coding_assistant.call", context.subagent ? "subagent" : "main"),
      attr("gen_ai.agent.id", context.subagent ? context.conversationId : null),
      attr("vcs.repository.url.full", context.originUrl),
      attr("orq.conversation.event_id", `${context.conversationId}:${model.index}`),
      attr("orq.conversation.segment", 0),
      attr("orq.conversation.branch", 0),
      attr("orq.conversation.message_from", call.messageFrom),
      attr("orq.conversation.message_to", call.messageTo),
      attr("orq.conversation.input_count", call.inputCount),
      attr("orq.conversation.user_turn", call.userTurn === true),
      attr("gen_ai.input.messages", JSON.stringify(input)),
      attr("gen_ai.output.messages", JSON.stringify([output])),
      ...usageAttrs(model.usage),
    ],
  });
}

function toolErrorStatus(result) {
  if (!result) return null;
  if (result.status === "ERROR") return contentErrorStatus(result.error || "tool call failed");
  if (result.exitCode !== null && result.exitCode !== 0) return errorStatus(`exit code ${result.exitCode}`);
  return null;
}

function toolSpan(context, call, position) {
  const { model } = call;
  const tool = model.toolCalls[position];
  const result = call.results[position];
  const callId = toolCallIdFor(context.conversationId, model.index, position);
  const args = capToolPayload(tool.args);
  const output = capToolPayload(result?.output ?? "");
  const start = result?.time ?? call.endTime;
  return threadSpan(context, {
    spanId: spanIdFor(callId),
    parentSpanId: context.parentSpanId,
    name: `execute_tool ${tool.name}`,
    kind: 1,
    startTimeUnixNano: start,
    endTimeUnixNano: result?.endTime ?? start,
    status: toolErrorStatus(result),
    attributes: [
      attr("orq.span.kind", "tool"),
      attr("orq.trace.framework.name", FRAMEWORK_NAME),
      attr("gen_ai.tool.name", tool.name),
      attr("gen_ai.tool.call.id", callId),
      attr("gen_ai.tool.call.arguments", args),
      attr("gen_ai.tool.call.result", output),
      attr("gen_ai.input", args),
      attr("gen_ai.output", output),
    ],
  });
}

function subagentSpan(context, subagent) {
  const input = compact([textPartsMessage("user", sanitizeContent(subagent.prompt ?? ""))]);
  const output = compact([textPartsMessage("assistant", sanitizeContent(subagent.reply ?? ""))]);
  return threadSpan(context, {
    spanId: subagent.spanId,
    parentSpanId: subagent.parentSpanId,
    name: `subagent.${subagent.typeName || "subagent"}`,
    kind: 1,
    startTimeUnixNano: subagent.startTime,
    endTimeUnixNano: subagent.endTime,
    attributes: [
      attr("orq.span.kind", "agent"),
      attr("orq.trace.framework.name", FRAMEWORK_NAME),
      attr("gen_ai.operation.name", "invoke_agent"),
      attr("gen_ai.agent.id", subagent.conversationId),
      attr("gen_ai.agent.name", subagent.role),
      attr("antigravity.subagent.type", subagent.typeName),
      attr("gen_ai.tool.call.id", subagent.toolCallId),
      input.length ? attr("gen_ai.input.messages", JSON.stringify(input)) : null,
      output.length ? attr("gen_ai.output.messages", JSON.stringify(output)) : null,
    ],
  });
}

export function buildSpans({
  conversationId,
  rootConversationId,
  calls,
  errors,
  subagents,
  traceId,
  parentSpanId,
  originUrl = null,
  callerCredentials = false,
}) {
  const context = {
    traceId,
    conversationId,
    rootConversationId,
    parentSpanId,
    subagent: conversationId !== rootConversationId,
    originUrl,
    callerCredentials,
  };
  return [
    ...calls.flatMap((call) => [
      chatSpan(context, call),
      ...call.model.toolCalls.map((_, position) => toolSpan(context, call, position)),
    ]),
    ...errors.map((step) => errorSpan(context, step)),
    ...subagents.map((subagent) => subagentSpan(context, subagent)),
  ];
}

export function buildRootSpan({ rootConversationId, startTimeNs, cwd, model, totalTurns, totalToolCalls }) {
  const provider = providerOf(model || "");
  return threadSpan(
    { traceId: traceIdFor(rootConversationId), rootConversationId },
    {
      spanId: rootSpanIdFor(rootConversationId),
      parentSpanId: null,
      name: ROOT_SPAN_NAME,
      kind: 1,
      startTimeUnixNano: startTimeNs,
      endTimeUnixNano: nowUnixNano(),
      attributes: [
        attr("orq.span.kind", "workflow"),
        attr("gen_ai.operation.name", ROOT_SPAN_NAME),
        attr("gen_ai.system", provider),
        attr("gen_ai.provider.name", provider),
        attr("orq.trace.framework.name", FRAMEWORK_NAME),
        attr("metadata.session_id", rootConversationId),
        attr("metadata.permission_mode", ""),
        attr("metadata.cwd", cwd ? getRepoRelativeCwd(cwd) : null),
        attr("metadata.model", model || ""),
        attr("metadata.git.commit", cwd ? getGitCommit(cwd) : null),
        attr("metadata.git.branch", cwd ? getGitBranch(cwd) : null),
        attr("metadata.total_turns", totalTurns),
        attr("metadata.total_tool_calls", totalToolCalls),
      ],
    },
  );
}
