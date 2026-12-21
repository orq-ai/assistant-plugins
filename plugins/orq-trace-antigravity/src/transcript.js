import { isoToUnixNano } from "./common.js";

const KINDS = {
  USER_INPUT: "user",
  PLANNER_RESPONSE: "model",
  GENERIC: "tool_result",
  SYSTEM_MESSAGE: "system",
  ERROR_MESSAGE: "error",
};
const USER_REQUEST = /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/;
const TOOL_TIMES = /^Created At: ([^\n]*)\nCompleted At: ([^\n]*)(?:\n|$)/;
const SUBAGENT_REPLY =
  /\bsender=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b[^\n]*?\bcontent=([\s\S]*?)\n?<\/SYSTEM_MESSAGE>/i;

function parseJson(line) {
  try {
    const value = JSON.parse(line);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function stringOf(value) {
  return typeof value === "string" ? value : "";
}

function count(value) {
  return Number.isFinite(value) ? value : 0;
}

function toolCallsOf(record) {
  if (!Array.isArray(record.tool_calls)) return [];
  return record.tool_calls
    .filter((call) => call && typeof call === "object")
    .map((call) => ({ name: typeof call.name === "string" && call.name ? call.name : "unknown", args: call.args ?? {} }));
}

function describeStep(step, record) {
  const content = stringOf(record.content);
  switch (step.kind) {
    case "user":
      step.text = USER_REQUEST.exec(content)?.[1] ?? content;
      break;
    case "model":
      step.model = typeof record.model === "string" ? record.model : null;
      step.usage = {
        input: count(record.input_tokens),
        cacheRead: count(record.cache_read_tokens),
        output: count(record.output_tokens),
      };
      step.text = content;
      step.thinking = stringOf(record.thinking);
      step.toolCalls = toolCallsOf(record);
      break;
    case "tool_result": {
      const times = TOOL_TIMES.exec(content);
      step.output = times ? content.slice(times[0].length) : content;
      if (times) {
        step.time = isoToUnixNano(times[1]);
        step.endTime = isoToUnixNano(times[2]);
      }
      step.exitCode = Number.isInteger(record.exit_code) ? record.exit_code : null;
      step.error = stringOf(record.error) || null;
      break;
    }
    case "system": {
      step.text = content;
      const reply = SUBAGENT_REPLY.exec(content);
      if (reply) step.subagentReply = { conversationId: reply[1].toLowerCase(), text: reply[2] };
      break;
    }
    default:
      step.error = stringOf(record.error) || content;
  }
  return step;
}

export function parseTranscript(text, fromLine = 0) {
  const lines = text.split("\n");
  const complete = lines.length - 1;
  const steps = [];
  const unknown = [];
  for (let line = fromLine; line < complete; line++) {
    if (!lines[line].trim()) continue;
    const record = parseJson(lines[line]);
    const kind = record ? KINDS[record.type] : undefined;
    if (!kind) {
      unknown.push({ line, type: record ? String(record.type) : "not JSON" });
      continue;
    }
    const step = {
      line,
      index: Number.isInteger(record.step_index) ? record.step_index : line,
      kind,
      time: isoToUnixNano(record.created_at),
      status: typeof record.status === "string" ? record.status : "DONE",
    };
    steps.push(describeStep(step, record));
  }
  return { steps, nextLine: Math.max(fromLine, complete), skipped: unknown.length, unknown };
}
