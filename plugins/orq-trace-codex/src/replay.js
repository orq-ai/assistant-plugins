import { createHash } from "node:crypto";
import fs from "node:fs/promises";

import { attr, compact, nowUnixNano, stableSpanId, toStringValue, truncateBytes } from "./common.js";
import { getGitBranch, getGitCommit, getRepoRelativeCwd, stripUrlCredentials } from "./git.js";
import { boundMessages } from "./messages.js";
import { isFactsMode } from "./mode.js";
import { createSpan, sendSpans } from "./otlp.js";
import { inputMessages, isSupportedCliVersion, outputMessage, parseRollout } from "./rollout.js";
import { sanitizeContent } from "./redact.js";
import { loadSessionState, saveSessionState, withSessionLock } from "./state.js";

const ROOT_SPAN_NAME = "orq.codex.session";
const FRAMEWORK_NAME = "codex";
const TOOL_PAYLOAD_MAX_BYTES = 1024 * 1024;

export function traceIdFor(sessionId) {
  return createHash("sha256").update(`orq-codex:${sessionId}`).digest("hex").slice(0, 32);
}

export function rootSpanIdFor(sessionId) {
  return stableSpanId(traceIdFor(sessionId), "root");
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

function capToolPayload(value) {
  return truncateBytes(toStringValue(sanitizeContent(value)), TOOL_PAYLOAD_MAX_BYTES);
}

function usageAttrs(usage) {
  const total = usage.inputTokens + usage.outputTokens;
  return compact([
    attr("gen_ai.usage.input_tokens", usage.inputTokens),
    attr("gen_ai.usage.output_tokens", usage.outputTokens),
    attr("gen_ai.usage.total_tokens", total),
    attr("orq.usage.input_includes_cache", true),
    attr("gen_ai.usage.prompt_tokens", usage.inputTokens),
    attr("gen_ai.usage.completion_tokens", usage.outputTokens),
    attr("gen_ai.usage.cache_read.input_tokens", usage.cachedInputTokens),
    attr("gen_ai.usage.cache_write.input_tokens", usage.cacheWriteInputTokens),
    attr("gen_ai.usage.reasoning.output_tokens", usage.reasoningOutputTokens),
  ]);
}

function threadSpan(context, { spanId, parentSpanId = context.rootSpanId, name, kind, startTimeUnixNano, endTimeUnixNano, attributes }) {
  return createSpan({
    traceId: context.traceId,
    spanId,
    parentSpanId: parentSpanId ?? undefined,
    name,
    kind,
    startTimeUnixNano,
    endTimeUnixNano,
    attributes: compact([...attributes, attr("orq.thread_id", context.sessionId)]),
  });
}

function chatSpan(context, call) {
  const model = call.model || "codex";
  const { messages: input } = boundMessages(inputMessages(call.input).map(sanitizeMessage));
  const output = sanitizeMessage(outputMessage(call.output));
  const { finish_reason: finishReason } = output;

  return threadSpan(context, {
    spanId: stableSpanId(context.traceId, `chat:${call.threadId}:${call.responseId}:${call.lineIndex}`),
    name: `chat ${model}`,
    kind: 3,
    startTimeUnixNano: call.startTimeNs,
    endTimeUnixNano: call.endTimeNs,
    attributes: [
      attr("orq.span.kind", "llm"),
      attr("orq.trace.framework.name", FRAMEWORK_NAME),
      attr("gen_ai.operation.name", "chat"),
      attr("gen_ai.system", "openai"),
      attr("gen_ai.provider.name", "openai"),
      attr("gen_ai.request.model", model),
      attr("gen_ai.response.model", model),
      attr("gen_ai.response.id", call.responseId),
      attr("gen_ai.response.finish_reasons", [finishReason]),
      attr("orq.coding_assistant.call", context.agentId ? "subagent" : "main"),
      attr("gen_ai.agent.id", context.agentId),
      attr("vcs.repository.url.full", context.originUrl),
      attr("orq.conversation.segment", call.segment),
      attr("orq.conversation.branch", 0),
      attr("orq.conversation.message_from", call.messageFrom),
      attr("orq.conversation.message_to", call.messageTo),
      attr("orq.conversation.input_count", call.inputCount),
      call.compacted ? attr("gen_ai.conversation.compacted", true) : null,
      attr("gen_ai.input.messages", JSON.stringify(input)),
      attr("gen_ai.output.messages", JSON.stringify([output])),
      ...usageAttrs(call.usage),
    ],
  });
}

function toolSpan(context, tool) {
  const args = capToolPayload(tool.arguments);
  const result = capToolPayload(tool.output);
  return threadSpan(context, {
    spanId: stableSpanId(context.traceId, `tool:${tool.callId}`),
    name: `execute_tool ${tool.name}`,
    kind: 1,
    startTimeUnixNano: tool.startTimeNs,
    endTimeUnixNano: tool.endTimeNs,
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

export function buildSpans(parsed, { sessionId, agentId = null }) {
  if (!isSupportedCliVersion(parsed.meta.cliVersion)) return [];

  const context = {
    traceId: traceIdFor(sessionId),
    rootSpanId: rootSpanIdFor(sessionId),
    sessionId,
    agentId,
    originUrl: parsed.meta.originUrl ? stripUrlCredentials(parsed.meta.originUrl) : null,
  };
  return [...parsed.calls.map((call) => chatSpan(context, call)), ...parsed.tools.map((tool) => toolSpan(context, tool))];
}

export function buildRootSpan({ sessionId, startTimeNs, cwd, model, permissionMode, totalTurns, totalToolCalls }) {
  const traceId = traceIdFor(sessionId);
  return threadSpan(
    { traceId, sessionId },
    {
      spanId: rootSpanIdFor(sessionId),
      parentSpanId: null,
      name: ROOT_SPAN_NAME,
      kind: 1,
      startTimeUnixNano: startTimeNs,
      endTimeUnixNano: nowUnixNano(),
      attributes: [
        attr("orq.span.kind", "workflow"),
        attr("gen_ai.operation.name", ROOT_SPAN_NAME),
        attr("gen_ai.system", "openai"),
        attr("gen_ai.provider.name", "openai"),
        attr("orq.trace.framework.name", FRAMEWORK_NAME),
        attr("metadata.session_id", sessionId),
        attr("metadata.permission_mode", permissionMode || ""),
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

async function readRollout(transcriptPath) {
  try {
    return await fs.readFile(transcriptPath, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
}

function cursorKey(sessionId, agentId) {
  return agentId ? `${sessionId}:${agentId}` : sessionId;
}

function countNewTurns(calls, lastTurnId) {
  let turns = 0;
  let previous = lastTurnId;
  for (const call of calls) {
    if (call.turnId && call.turnId !== previous) turns += 1;
    previous = call.turnId ?? previous;
  }
  return { turns, lastTurnId: previous };
}

export async function startTranscriptCursor(sessionId, transcriptPath) {
  if (!transcriptPath || isFactsMode()) return;
  await withSessionLock(sessionId, async () => {
    if (await loadSessionState(sessionId)) return;
    const text = await readRollout(transcriptPath);
    const lines = text === null ? 0 : text.split("\n").length - 1;
    await saveSessionState(sessionId, { last_processed_line: lines });
  });
}

// The cursor and the counters advance inside the lock, before anything is
// sent, so overlapping Stop, PreCompact and SubagentStop flushes on one key
// never read the same cursor and resend or recount the same spans. sendSpans
// queues what it cannot deliver and never throws, so nothing is lost by
// advancing first.
export async function flushTranscript(sessionId, transcriptPath, { agentId = null, payload = {} } = {}) {
  if (!transcriptPath) return;
  const key = cursorKey(sessionId, agentId);

  let batch = null;
  await withSessionLock(key, async () => {
    const text = await readRollout(transcriptPath);
    if (text === null) return;
    const state = (await loadSessionState(key)) ?? {};
    const parsed = parseRollout(text, { fromLine: state.last_processed_line ?? 0 });
    const newBad = parsed.badLines.filter((line) => line > (state.last_processed_line ?? 0));
    if (newBad.length > 0) {
      process.stderr.write(`[orq-trace] WARN: skipped rollout line(s) that are not JSON: ${newBad.join(", ")}\n`);
    }
    const spans = buildSpans(parsed, { sessionId, agentId });
    const { turns, lastTurnId } = countNewTurns(parsed.calls, state.last_turn_id ?? null);
    const next = {
      ...state,
      last_processed_line: Math.max(state.last_processed_line ?? 0, parsed.nextLine),
      started_at_ns: state.started_at_ns ?? parsed.calls[0]?.startTimeNs ?? nowUnixNano(),
      last_turn_id: lastTurnId,
      total_turns: (state.total_turns ?? 0) + turns,
      total_tool_calls: (state.total_tool_calls ?? 0) + parsed.tools.length,
    };
    await saveSessionState(key, next);
    batch = { parsed, spans, next };
  });
  if (!batch) return;

  const { parsed, spans, next } = batch;
  if (agentId && spans.length > 0) {
    await withSessionLock(sessionId, async () => {
      const parent = (await loadSessionState(sessionId)) ?? {};
      parent.total_tool_calls = (parent.total_tool_calls ?? 0) + parsed.tools.length;
      await saveSessionState(sessionId, parent);
    });
  }

  if (spans.length === 0) return;
  const root = agentId
    ? []
    : [
        buildRootSpan({
          sessionId,
          startTimeNs: next.started_at_ns,
          cwd: payload.cwd,
          model: payload.model ?? parsed.calls.at(-1)?.model,
          permissionMode: payload.permission_mode,
          totalTurns: next.total_turns,
          totalToolCalls: next.total_tool_calls,
        }),
      ];
  await sendSpans([...root, ...spans]);
}
