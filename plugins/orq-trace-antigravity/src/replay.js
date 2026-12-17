import { isoToUnixNano, nowUnixNano } from "./common.js";
import { linkRecord } from "./facts.js";
import { getCheckedOutBranch, getRemoteUrl, resolveCommitSha } from "./git.js";
import { commandMatchesKind, commitShortShas, pullRequestUrl } from "./links.js";
import {
  buildRootSpan,
  buildSpans,
  inputMessages,
  rootSpanIdFor,
  spanIdFor,
  subagentSpanIdFor,
  toolCallIdFor,
  traceIdFor,
} from "./spans.js";
import { isSubagent, rootIdOf } from "./session.js";
import { parseTranscript } from "./transcript.js";

const SUBAGENT_CONVERSATION_ID = /"conversationId"\s*:\s*"([^"]+)"/g;

function cwdOf(input) {
  return input.cwd || input.workspacePaths?.[0] || null;
}

// A tool result is the step at its call's position after the model step, so a
// result names its call by that offset from the latest model step.
function withToolCallIds(conversationId, steps) {
  let model = null;
  return steps.map((step) => {
    if (step.kind === "model") model = step;
    if (step.kind !== "tool_result") return step;
    const position = model ? step.index - model.index - 1 : -1;
    const toolCallId =
      position >= 0 && position < model.toolCalls.length
        ? toolCallIdFor(conversationId, model.index, position)
        : `${conversationId}:${step.index}`;
    return { ...step, toolCallId };
  });
}

// Each new model step becomes one call: the steps since the previous model
// step are its input, and the steps after it are its tool results. A model
// step whose results are not all written yet ends the batch; it is read again
// on the next flush.
// Same rule the processor applies to routed calls: the input ends with a typed
// user message once trailing system messages are skipped.
function isUserTurn(inputs) {
  const last = inputs.findLast((step) => step.kind !== "system");
  return last?.kind === "user" && Boolean(last.text?.trim());
}

function groupCalls(steps, lastModelIndex) {
  const byIndex = new Map(steps.map((step) => [step.index, step]));
  const lastIndex = steps.at(-1)?.index ?? -1;
  const calls = [];
  let before = [];
  for (const step of steps) {
    if (step.kind !== "model") {
      before.push(step);
      continue;
    }
    if (step.index > lastModelIndex) {
      if (lastIndex < step.index + step.toolCalls.length) break;
      const results = step.toolCalls.map((_, position) => {
        const result = byIndex.get(step.index + 1 + position);
        return result?.kind === "tool_result" ? result : null;
      });
      const inputs = before.filter((entry) => entry.kind !== "error");
      calls.push({
        model: step,
        inputs,
        userTurn: isUserTurn(inputs),
        results,
        endTime: results[0]?.time ?? step.time,
      });
    }
    before = [];
  }
  return calls;
}

function invokedSubagents(conversationId, call) {
  return call.model.toolCalls.flatMap((tool, position) => {
    const result = call.results[position];
    if (tool.name !== "invoke_subagent" || !result) return [];
    const ids = [...new Set([...result.output.matchAll(SUBAGENT_CONVERSATION_ID)].map((match) => match[1].toLowerCase()))];
    const toolCallId = toolCallIdFor(conversationId, call.model.index, position);
    return ids.map((id) => [
      id,
      {
        spanId: subagentSpanIdFor(id),
        parentSpanId: spanIdFor(toolCallId),
        toolCallId,
        resultIndex: result.index,
        startTime: result.endTime ?? result.time,
        typeName: tool.args?.TypeName,
        role: tool.args?.Role,
        prompt: tool.args?.Prompt,
      },
    ]);
  });
}

function laterOf(time, startTime) {
  return BigInt(time) > BigInt(startTime) ? time : startTime;
}

// A subagent span goes out once, when its reply is read, so it spans the whole
// run and carries the reply. A conversation that goes fully idle without the
// reply closes what is still pending at its last step.
function settleSubagents(pending, steps, input) {
  const finished = [];
  for (const step of steps) {
    const id = step.subagentReply?.conversationId;
    const subagent = id ? pending[id] : null;
    if (!subagent || step.index <= subagent.resultIndex) continue;
    finished.push({ ...subagent, conversationId: id, endTime: laterOf(step.time, subagent.startTime), reply: step.subagentReply.text });
    delete pending[id];
  }
  if (input.hookEventName === "Stop" && input.fullyIdle === true) {
    const lastTime = steps.at(-1)?.time ?? nowUnixNano();
    for (const [id, subagent] of Object.entries(pending)) {
      finished.push({ ...subagent, conversationId: id, endTime: laterOf(lastTime, subagent.startTime), reply: null });
      delete pending[id];
    }
  }
  return finished;
}

function linkRefs(command, output, cwd) {
  const refs = [];
  if (commandMatchesKind("commit", command)) {
    for (const shortSha of commitShortShas(output)) {
      const sha = resolveCommitSha(cwd, shortSha);
      if (sha) refs.push({ kind: "commit", ref: sha });
    }
  }
  if (commandMatchesKind("push", command)) {
    const branch = getCheckedOutBranch(cwd);
    if (branch) refs.push({ kind: "push", ref: branch });
  }
  if (commandMatchesKind("pr", command)) {
    const url = pullRequestUrl(output);
    if (url) refs.push({ kind: "pr", ref: url });
  }
  return refs;
}

function linksOf(conversationId, rootConversationId, call, cwd) {
  return call.model.toolCalls.flatMap((tool, position) => {
    const result = call.results[position];
    if (tool.name !== "run_command" || result?.exitCode !== 0) return [];
    const toolCwd = tool.args?.Cwd || cwd;
    if (!toolCwd) return [];
    const toolUseId = toolCallIdFor(conversationId, call.model.index, position);
    return linkRefs(tool.args?.CommandLine, result.output, toolCwd).map((link) =>
      linkRecord(rootConversationId, { ...link, toolUseId, cwd: toolCwd }),
    );
  });
}

// Counts messages across flushes the way Codex counts them across one rollout,
// so the thread view can place each call's input after the previous output.
function numberCalls(calls, messageCount) {
  let next = messageCount;
  for (const call of calls) {
    call.messageFrom = next;
    call.inputCount = next + inputMessages(call.inputs).length;
    call.messageTo = call.inputCount + 1;
    next = call.messageTo;
  }
  return next;
}

export function replayTranscript(text, state, input) {
  const { conversationId } = input;
  const rootConversationId = input.launchThreadId || state.rootConversationId || rootIdOf(input);
  const subagent = state.subagent ?? isSubagent(input);
  const cwd = cwdOf(input);
  const lastModelIndex = state.lastModelIndex ?? -1;

  const parsed = parseTranscript(text, state.cursor ?? 0);
  const steps = withToolCallIds(conversationId, parsed.steps);
  const calls = groupCalls(steps, lastModelIndex);
  const pending = { ...state.pendingSubagents };
  for (const call of calls) {
    for (const [id, subagent] of invokedSubagents(conversationId, call)) pending[id] ??= subagent;
  }
  const subagents = settleSubagents(pending, steps, input);
  const lastErrorIndex = state.lastErrorIndex ?? -1;
  const errors = steps.filter((step) => step.kind === "error" && step.index > lastErrorIndex);
  const messageCount = numberCalls(calls, state.messageCount ?? 0);

  const added = {
    turns: calls.reduce((sum, call) => sum + call.inputs.filter((step) => step.kind === "user").length, 0),
    toolCalls: calls.reduce((sum, call) => sum + call.model.toolCalls.length, 0),
  };
  const last = calls.at(-1)?.model;
  const next = {
    ...state,
    conversationId,
    rootConversationId,
    subagent,
    cursor: last ? last.line : (state.cursor ?? 0),
    lastModelIndex: last ? last.index : lastModelIndex,
    lastErrorIndex: errors.at(-1)?.index ?? lastErrorIndex,
    pendingSubagents: pending,
    agyPid: input.agyPid ?? state.agyPid ?? null,
    scannedLine: Math.max(state.scannedLine ?? 0, parsed.nextLine),
    messageCount,
    startedAtNs: state.startedAtNs ?? steps[0]?.time ?? isoToUnixNano(state.startedAt),
    totalTurns: (state.totalTurns ?? 0) + added.turns,
    totalToolCalls: (state.totalToolCalls ?? 0) + added.toolCalls,
  };

  const traceId = traceIdFor(rootConversationId);
  const spans = buildSpans({
    conversationId,
    rootConversationId,
    calls,
    errors,
    subagents,
    traceId,
    parentSpanId: subagent ? subagentSpanIdFor(conversationId) : rootSpanIdFor(rootConversationId),
    originUrl: calls.length > 0 && cwd ? getRemoteUrl(cwd) : null,
    // A Google sign-in pays for these calls from the user's own plan, like a routed subscription.
    callerCredentials: next.billingMode === "google_account",
  });
  if (spans.length > 0 && !subagent) {
    spans.unshift(
      buildRootSpan({
        rootConversationId,
        startTimeNs: next.startedAtNs,
        cwd,
        model: input.modelName || last?.model,
        totalTurns: next.totalTurns,
        totalToolCalls: next.totalToolCalls,
      }),
    );
  }

  return {
    spans,
    links: calls.flatMap((call) => linksOf(conversationId, rootConversationId, call, cwd)),
    next,
    added,
    unknown: parsed.unknown.filter((entry) => entry.line >= (state.scannedLine ?? 0)),
  };
}
