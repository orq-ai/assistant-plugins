import { isoToUnixNano, toStringValue } from "./common.js";
import { textPartsMessage, toolResponsePartsMessage } from "./messages.js";

export const MIN_CLI_VERSION = [0, 148, 0];

const OUTPUT_ITEM_TYPES = new Set([
  "reasoning",
  "function_call",
  "custom_tool_call",
  "local_shell_call",
  "web_search_call",
  "tool_search_call",
]);
const TOOL_CALL_TYPES = new Set(["function_call", "custom_tool_call", "local_shell_call", "tool_search_call"]);
const TOOL_OUTPUT_TYPES = new Set(["function_call_output", "custom_tool_call_output", "tool_search_output"]);
const INPUT_ROLES = { user: "user", developer: "system", system: "system" };

export function isSupportedCliVersion(cliVersion) {
  const parts = String(cliVersion ?? "")
    .split("-")[0]
    .split(".")
    .map(Number);
  if (parts.length < 3 || parts.some((part) => !Number.isInteger(part))) return false;
  for (let index = 0; index < MIN_CLI_VERSION.length; index++) {
    if (parts[index] !== MIN_CLI_VERSION[index]) return parts[index] > MIN_CLI_VERSION[index];
  }
  return true;
}

function isOutputItem(payload) {
  return payload.type === "message" ? payload.role === "assistant" : OUTPUT_ITEM_TYPES.has(payload.type);
}

function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (typeof part?.text === "string" ? part.text : ""))
    .filter(Boolean)
    .join("\n");
}

function outputText(output) {
  if (typeof output === "string") return output;
  if (Array.isArray(output)) return contentText(output);
  return output == null ? "" : JSON.stringify(output);
}

function toolDescription(payload) {
  switch (payload.type) {
    case "function_call":
      return { name: payload.name, arguments: toStringValue(payload.arguments) };
    case "custom_tool_call":
      return { name: payload.name, arguments: toStringValue(payload.input) };
    case "local_shell_call":
      return { name: "local_shell", arguments: JSON.stringify(payload.action ?? {}) };
    default:
      return { name: "tool_search", arguments: JSON.stringify(payload.arguments ?? {}) };
  }
}

function toolOutputOf(payload) {
  return payload.type === "tool_search_output" ? JSON.stringify(payload.tools ?? []) : outputText(payload.output);
}

function parseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function inputMessages(items) {
  const messages = [];
  for (const item of items) {
    if (item.type === "message") {
      const role = INPUT_ROLES[item.role];
      const message = role ? textPartsMessage(role, contentText(item.content)) : null;
      if (message) messages.push(message);
    } else if (TOOL_OUTPUT_TYPES.has(item.type)) {
      messages.push(toolResponsePartsMessage(item.call_id ?? item.id, toolOutputOf(item)));
    }
  }
  return messages;
}

function outputParts(item) {
  if (item.type === "message") {
    const text = contentText(item.content);
    return text ? [{ type: "text", content: text }] : [];
  }
  if (item.type === "reasoning") {
    const text = (item.summary ?? [])
      .map((entry) => entry?.text)
      .filter(Boolean)
      .join("\n");
    return text ? [{ type: "reasoning", content: text }] : [];
  }
  if (item.type === "web_search_call") {
    return [{ type: "tool_call", id: item.id ?? "web_search", name: "web_search", arguments: item.action ?? {} }];
  }
  const { name, arguments: args } = toolDescription(item);
  return [{ type: "tool_call", id: item.call_id ?? item.id, name, arguments: parseJson(args) }];
}

export function outputMessage(items) {
  const parts = items.flatMap(outputParts);
  const calls = parts.some((part) => part.type === "tool_call");
  return { role: "assistant", parts, finish_reason: calls ? "tool_call" : "stop" };
}

function sourceParentThreadId(meta) {
  const source = meta.source;
  const spawn = source?.subagent?.thread_spawn ?? source?.sub_agent?.thread_spawn;
  return spawn?.parent_thread_id ?? meta.parent_thread_id ?? null;
}

function usageOf(record) {
  const usage = record.usage ?? {};
  return {
    inputTokens: usage.input_tokens ?? 0,
    cachedInputTokens: usage.cached_input_tokens ?? 0,
    cacheWriteInputTokens: usage.cache_write_input_tokens ?? 0,
    outputTokens: usage.output_tokens ?? 0,
    reasoningOutputTokens: usage.reasoning_output_tokens ?? 0,
  };
}

// A complete line that is not JSON is skipped, not thrown: the cursor only
// advances after a successful parse, so a throw would stall the session.
function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

export function parseRollout(text, { fromLine = 0 } = {}) {
  const lines = text.split("\n").slice(0, -1);
  const meta = { cliVersion: null, originUrl: null, threadId: null, sessionId: null, parentThreadId: null };
  const calls = [];
  const toolsByCallId = new Map();
  const finishedTools = [];

  const badLines = [];
  let model = null;
  let turnId = null;
  let segment = 0;
  let segmentMessages = 0;
  let compacted = false;
  let pending = [];
  let previousRecordNs = null;

  const closeCall = (record, timestamp, lineIndex) => {
    const endTimeNs = isoToUnixNano(timestamp);
    const input = pending.filter((entry) => !entry.output).map((entry) => entry.payload);
    const output = pending.filter((entry) => entry.output).map((entry) => entry.payload);
    const responseId = record.response_id ?? null;
    for (const entry of pending) {
      if (entry.output) toolsByCallId.get(entry.payload.call_id ?? entry.payload.id)?.link(responseId);
    }

    let startTimeNs = pending[0]?.timestampNs ?? previousRecordNs ?? endTimeNs;
    if (BigInt(startTimeNs) > BigInt(endTimeNs)) startTimeNs = endTimeNs;

    const messageFrom = segmentMessages;
    const inputCount = messageFrom + inputMessages(input).length;
    segmentMessages = inputCount + 1;

    calls.push({
      responseId,
      turnId: record.turn_id ?? turnId,
      threadId: record.thread_id ?? meta.threadId,
      model,
      segment,
      lineIndex,
      messageFrom,
      inputCount,
      messageTo: segmentMessages,
      compacted,
      startTimeNs,
      endTimeNs,
      input,
      output,
      usage: usageOf(record),
    });

    pending = [];
    compacted = false;
    previousRecordNs = endTimeNs;
  };

  const addResponseItem = (payload, timestamp, lineIndex) => {
    const timestampNs = isoToUnixNano(timestamp);
    pending.push({ payload, timestampNs, output: isOutputItem(payload) });

    if (TOOL_CALL_TYPES.has(payload.type)) {
      const callId = payload.call_id ?? payload.id;
      if (!callId) return;
      const tool = {
        callId,
        ...toolDescription(payload),
        output: null,
        responseId: null,
        startTimeNs: timestampNs,
        endTimeNs: null,
        lineIndex,
        link(responseId) {
          tool.responseId = responseId;
        },
      };
      toolsByCallId.set(callId, tool);
    } else if (TOOL_OUTPUT_TYPES.has(payload.type)) {
      const tool = toolsByCallId.get(payload.call_id);
      if (!tool || tool.output !== null) return;
      tool.output = toolOutputOf(payload);
      tool.endTimeNs = timestampNs;
      tool.lineIndex = lineIndex;
      finishedTools.push(tool);
    }
  };

  lines.forEach((line, lineIndex) => {
    if (!line.trim()) return;
    const record = parseLine(line);
    if (!record || typeof record !== "object") {
      badLines.push(lineIndex + 1);
      return;
    }
    const { timestamp, type, payload } = record;
    if (!payload || typeof payload !== "object") return;

    if (type === "session_meta") {
      meta.cliVersion = payload.cli_version ?? meta.cliVersion;
      meta.originUrl ??= payload.git?.repository_url ?? null;
      meta.threadId ??= payload.id ?? null;
      meta.sessionId ??= payload.session_id ?? null;
      meta.parentThreadId ??= sourceParentThreadId(payload);
    } else if (type === "turn_context") {
      model = payload.model ?? model;
      turnId = payload.turn_id ?? turnId;
    } else if (type === "response_item") {
      addResponseItem(payload, timestamp, lineIndex);
    } else if (type === "token_usage_record") {
      closeCall(payload, timestamp, lineIndex);
    } else if (type === "compacted") {
      segment += 1;
      segmentMessages = 0;
      compacted = true;
    }
  });

  const tools = finishedTools
    .filter((tool) => tool.lineIndex >= fromLine)
    .map(({ link, lineIndex, ...tool }) => ({ ...tool, lineIndex }));

  return {
    calls: calls.filter((call) => call.lineIndex >= fromLine),
    tools,
    meta,
    badLines,
    nextLine: lines.length,
  };
}
