// Replays a parsed transcript into ordered steps.
//
// This is the whole line (the main session, or one subagent), always, from the
// first transcript entry. Deciding which steps become spans belongs to the
// caller. Keeping that decision out of here is what makes "replay everything,
// emit some of it" visible in the code.
//
// Every step reports:
//   kind         "tool" | "llm"
//   lineIndex    position in the transcript, the emit cursor's unit
//   emittable    whether this step can become a span at all
//   alwaysNew    emit regardless of the cursor (an unfinished tool call)
//
// An llm step also reports where it sits in the line's message index space:
//   segment, branch, branchParent, messageFrom, inputCount, messageTo,
//   delta (the input messages added since the previous span on its branch),
//   abandonsStep (on the first span of a branch) and compacted.

import { isoToUnixNano, toStringValue } from "./common.js";
import { sanitizeContent } from "./redact.js";
import { textPartsMessage, toolResponsePartsMessage } from "./messages.js";

function sanitizeParts(parts) {
  return (parts || []).map((part) =>
    part.type === "tool_call"
      ? {
          type: "tool_call",
          id: part.id,
          name: part.name,
          arguments: sanitizeContent(part.arguments),
        }
      : { ...part, content: sanitizeContent(part.content) },
  );
}

function itemsByLineIndex(parsed) {
  const byLine = new Map();
  const add = (kind, data) => {
    const items = byLine.get(data.lineIndex) ?? [];
    items.push({ kind, data });
    byLine.set(data.lineIndex, items);
  };
  parsed.userPrompts.forEach((data) => add("user", data));
  parsed.messages.forEach((data) => add("llm", data));
  parsed.toolCalls.filter((call) => !call.incomplete).forEach((data) => add("tool", data));
  return byLine;
}

function freshSegment() {
  return {
    branch: 0,
    branchCount: 1,
    branchParent: null,
    count: 0,
    prevEnd: 0,
    pending: [],
    seen: new Map(),
    leaf: null,
    currentMessageId: null,
    lastLlmStep: null,
    abandonsStep: null,
  };
}

function rewindTarget(segment, entry, startsAssistantMessage) {
  const target = entry.parentUuid ? segment.seen.get(entry.parentUuid) : null;
  if (!target || entry.parentUuid === segment.leaf) {
    return null;
  }
  const startsTurn =
    entry.kind === "prompt" ||
    (entry.kind === "assistant" && startsAssistantMessage && entry.messageId !== segment.currentMessageId);
  return startsTurn ? target : null;
}

function branchFrom(segment, target) {
  segment.branchParent = target.branch;
  segment.branch = segment.branchCount;
  segment.branchCount += 1;
  segment.count = target.position;
  segment.prevEnd = target.position;
  segment.pending = [];
  segment.currentMessageId = null;
  segment.abandonsStep = segment.lastLlmStep;
}

function recordEntry(segment, entry) {
  if (entry.uuid) {
    segment.seen.set(entry.uuid, { position: segment.count, branch: segment.branch });
    segment.leaf = entry.uuid;
  }
  if (entry.kind === "assistant") {
    segment.currentMessageId = entry.messageId;
  }
}

export function replay(parsed, { startNs = null } = {}) {
  const itemsByLine = itemsByLineIndex(parsed);
  const steps = [];
  let previousEndNs = startNs;
  let segmentNumber = 0;
  let segment = freshSegment();
  let compacted = false;

  for (const entry of parsed.entries) {
    if (entry.kind === "boundary") {
      segmentNumber += 1;
      segment = freshSegment();
      compacted = true;
      recordEntry(segment, entry);
      continue;
    }

    const items = itemsByLine.get(entry.lineIndex) ?? [];
    const target = rewindTarget(segment, entry, items.some((item) => item.kind === "llm"));
    if (target) {
      branchFrom(segment, target);
    }

    for (const item of items) {
      const lineIndex = item.data.lineIndex ?? 0;

      if (item.kind === "user") {
        const message = textPartsMessage("user", sanitizeContent(item.data.text), {
          injected: item.data.injected,
        });
        if (message) {
          segment.count += 1;
          segment.pending.push(message);
        }
        if (item.data.timestamp) previousEndNs = isoToUnixNano(item.data.timestamp);
        continue;
      }

      if (item.kind === "tool") {
        const tool = item.data;
        const input = sanitizeContent(tool.input);
        const output = sanitizeContent(tool.output);
        const startTimeUnixNano = tool.startTimestamp ? isoToUnixNano(tool.startTimestamp) : undefined;
        const endTimeUnixNano = tool.endTimestamp ? isoToUnixNano(tool.endTimestamp) : undefined;

        steps.push({
          kind: "tool",
          lineIndex,
          emittable: true,
          alwaysNew: false,
          tool,
          input,
          output,
          startTimeUnixNano,
          endTimeUnixNano,
        });

        previousEndNs = endTimeUnixNano || startTimeUnixNano || previousEndNs;
        segment.count += 1;
        segment.pending.push(toolResponsePartsMessage(tool.id, output));
        continue;
      }

      const message = item.data;
      const rawOutput = sanitizeContent(message.output || "");
      const parts = sanitizeParts(message.parts);
      const fallbackText = toStringValue(rawOutput);
      const outputParts = parts.length > 0
        ? parts
        : fallbackText
          ? [{ type: "text", content: fallbackText }]
          : [];

      const endTimeUnixNano = message.timestamp ? isoToUnixNano(message.timestamp) : undefined;
      let startTimeUnixNano = previousEndNs || endTimeUnixNano;
      if (startTimeUnixNano && endTimeUnixNano && BigInt(startTimeUnixNano) > BigInt(endTimeUnixNano)) {
        startTimeUnixNano = endTimeUnixNano;
      }

      const messageFrom = segment.prevEnd;
      const inputCount = messageFrom + segment.pending.length;
      const step = {
        kind: "llm",
        lineIndex,
        emittable: true,
        message,
        outputMessages: [{
          role: "assistant",
          parts: outputParts,
          finish_reason: message.stopReason || "stop",
        }],
        delta: segment.pending,
        segment: segmentNumber,
        branch: segment.branch,
        branchParent: segment.branch > 0 ? segment.branchParent : null,
        messageFrom,
        inputCount,
        messageTo: inputCount + 1,
        abandonsStep: segment.abandonsStep,
        compacted,
        startTimeUnixNano,
        endTimeUnixNano,
      };
      steps.push(step);

      segment.count = step.messageTo;
      segment.prevEnd = step.messageTo;
      segment.pending = [];
      segment.abandonsStep = null;
      segment.lastLlmStep = step;
      compacted = false;
      previousEndNs = endTimeUnixNano || previousEndNs;
    }

    recordEntry(segment, entry);
  }

  for (const tool of parsed.toolCalls.filter((call) => call.incomplete)) {
    steps.push({
      kind: "tool",
      lineIndex: tool.lineIndex ?? 0,
      emittable: true,
      alwaysNew: true,
      tool,
      input: sanitizeContent(tool.input),
      output: sanitizeContent(tool.output),
      startTimeUnixNano: tool.startTimestamp ? isoToUnixNano(tool.startTimestamp) : undefined,
      endTimeUnixNano: undefined,
    });
  }

  return { steps };
}
