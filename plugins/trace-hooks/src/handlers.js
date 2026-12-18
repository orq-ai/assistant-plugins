import { appendFileSync } from "node:fs";

import { getApiKey } from "./config.js";
import {
  attr,
  boolEnv,
  compact,
  debugLog,
  isoToUnixNano,
  nowUnixNano,
  randomHex,
  readStdinJson,
  stableSpanId,
  toStringValue,
  truncateBytes,
} from "./common.js";
import { addActiveThread, moveActiveThread, removeActiveThread } from "./active-threads.js";
import { readClaudeSubscription } from "./claude-subscription.js";
import {
  cwdFactRecord,
  endFactRecord,
  linkRecord,
  sessionTitleAttribute,
  startFactRecord,
} from "./facts.js";
import {
  getCheckedOutBranch,
  getGitBranch,
  getGitCommit,
  getGitDirectory,
  getRemoteUrl,
  getRepoRelativeCwd,
  getUserIdentity,
  resolveCommitSha,
} from "./git.js";
import {
  bashOutput,
  commandMatchesKind,
  commitShortShas,
  isLinearTool,
  linearTicketIds,
  pullRequestUrl,
} from "./links.js";
import { boundMessages, textPartsMessage } from "./messages.js";
import { isFactsMode } from "./mode.js";
import { createSpan, sendLogRecords, sendSpans } from "./otlp.js";
import { sanitizeContent } from "./redact.js";
import { replay } from "./replay.js";
import {
  deleteSessionState,
  loadSessionState,
  pruneStaleFiles,
  saveSessionState,
  withSessionLock,
} from "./state.js";
import { countCompleteLines, parseTranscript } from "./transcript.js";

const THREAD_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function exportThreadId(sessionId) {
  const envFile = process.env.CLAUDE_ENV_FILE;
  if (!envFile || !THREAD_ID_PATTERN.test(sessionId)) return;
  try {
    appendFileSync(envFile, `export ORQ_THREAD_ID=${sessionId}\n`, "utf8");
  } catch (err) {
    process.stderr.write(`[orq-trace] WARN: could not write CLAUDE_ENV_FILE: ${err?.message}\n`);
  }
}

function getSessionId(payload) {
  return (
    payload.session_id ||
    payload.sessionId ||
    process.env.CLAUDE_SESSION_ID ||
    process.env.SESSION_ID ||
    null
  );
}

// A session declines tracing through the environment, because that is the only
// channel a launcher has. `orq launch claude --no-otel` cannot uninstall the
// plugin that an earlier `orq connect claude otel` put in the user's own config,
// so without this the flag would promise something it cannot deliver. Read
// before the key, so it holds whether or not one is configured.
function enabledTracing() {
  if (boolEnv("ORQ_TRACE_DISABLED")) {
    return false;
  }
  return Boolean(getApiKey());
}

// A safety rail, not a budget. The tool span is where a payload is read in full,
// and the largest of 13,646 results across 280 local transcripts is 647 KB. This
// only exists so one runaway command cannot build a span too large to send.
const TOOL_PAYLOAD_MAX_BYTES = 1024 * 1024;

function capToolPayload(value) {
  return truncateBytes(toStringValue(value), TOOL_PAYLOAD_MAX_BYTES);
}

function usageAttrs(usage) {
  const uncachedPrompt = usage.input_tokens ?? usage.prompt_tokens;
  const completion = usage.output_tokens ?? usage.completion_tokens;
  const cacheCreation = usage.cache_creation_input_tokens ?? null;
  const cacheRead = usage.cache_read_input_tokens ?? null;
  // Semconv counts cached tokens inside input_tokens; Anthropic reports them
  // apart. orq.usage.input_includes_cache tells the backend not to add them again.
  const prompt = uncachedPrompt == null && cacheRead == null && cacheCreation == null
    ? undefined
    : (uncachedPrompt || 0) + (cacheRead || 0) + (cacheCreation || 0);
  const total = prompt == null && completion == null
    ? undefined
    : (prompt || 0) + (completion || 0);

  return compact([
    attr("gen_ai.usage.input_tokens", prompt),
    attr("gen_ai.usage.output_tokens", completion),
    attr("orq.usage.input_includes_cache", prompt == null ? null : true),
    // Deprecated aliases kept for orq backend compat (aggregation uses these)
    attr("gen_ai.usage.prompt_tokens", prompt),
    attr("gen_ai.usage.completion_tokens", completion),
    attr("gen_ai.usage.total_tokens", total),
    // Anthropic prompt caching fields — only present when caching is active
    attr("gen_ai.usage.cache_read.input_tokens", cacheRead),
    attr("gen_ai.usage.cache_write.input_tokens", cacheCreation),
    attr("gen_ai.usage.cache_creation_input_tokens", cacheCreation),
    attr("gen_ai.usage.cache_read_input_tokens", cacheRead),
  ]);
}

// Anthropic stop_reason → semconv gen_ai.response.finish_reasons.
const SEMCONV_FINISH_REASONS = {
  tool_use: "tool_call",
  end_turn: "stop",
  stop_sequence: "stop",
  pause_turn: "stop",
  max_tokens: "length",
  model_context_window_exceeded: "length",
  refusal: "content_filter",
};

function semconvFinishReason(stopReason) {
  return SEMCONV_FINISH_REASONS[stopReason] ?? stopReason;
}

// What a span needs to know about the session it belongs to. Built from the
// session state at the call sites, so a replay can supply the same fields
// without pretending to be a state object.
function spanContextOf(state, agentId = null) {
  return {
    traceId: state.trace_id,
    rootSpanId: state.root_span_id,
    sessionId: state.session_id,
    model: state.model,
    agentId,
  };
}

// Every span in a session shares a trace, a parent, and a thread id. Building
// them through one factory makes that structural instead of something the next
// caller has to remember: orq.thread_id is what the Threads tab groups on, and
// test-trace.sh asserts every span carries it.
function sessionSpan(context, {
  spanId = randomHex(8),
  // Pass null for the trace root. Not undefined: that would take the default
  // below and make the root its own parent, which the traces list reads as a
  // child and hides, so the whole session never appears.
  parentSpanId = context.rootSpanId,
  name,
  kind,
  startTimeUnixNano,
  endTimeUnixNano,
  attributes,
}) {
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

function toolSpan(context, step) {
  const { tool, input, output } = step;
  const args = capToolPayload(input);
  const result = capToolPayload(output);
  return sessionSpan(context, {
    spanId: stableSpanId(context.traceId, `tool:${tool.id}:${step.lineIndex}`),
    name: `execute_tool ${tool.name}`,
    kind: 1,
    startTimeUnixNano: step.startTimeUnixNano,
    endTimeUnixNano: step.endTimeUnixNano,
    attributes: [
      attr("orq.span.kind", "tool"),
      attr("orq.conversation.event_id", tool.eventId),
      attr("gen_ai.tool.name", tool.name),
      attr("gen_ai.tool.call.arguments", args),
      attr("gen_ai.tool.call.result", result),
      // Set gen_ai.input/output so the backend uses these directly instead of
      // constructing a messages-wrapped version. Nothing else: orq.input.value
      // / orq.output.value duplicate the payload into attributes the masking
      // pass does not cover.
      attr("gen_ai.input", args),
      attr("gen_ai.output", result),
      tool.incomplete ? attr("claude_code.tool.incomplete", true) : null,
      tool.name === "Skill" ? attr("claude_code.skill.name", tool.input?.skill ?? "unknown") : null,
      tool.name === "Skill" ? attr("claude_code.skill.args", tool.input?.args || "") : null,
    ],
  });
}

function chatSpanId(traceId, step) {
  return stableSpanId(traceId, `msg:${step.message.messageId}:${step.lineIndex}`);
}

function chatSpan(context, step, fallbackStopReason) {
  const { message } = step;
  const modelName = message.model || context.model || "claude";
  const { messages: inputMessages, truncated } = boundMessages(step.delta);
  const abandonedSpanId = step.abandonsStep ? chatSpanId(context.traceId, step.abandonsStep) : null;

  return sessionSpan(context, {
    spanId: chatSpanId(context.traceId, step),
    name: `chat ${modelName}`,
    kind: 3,
    startTimeUnixNano: step.startTimeUnixNano,
    endTimeUnixNano: step.endTimeUnixNano,
    attributes: [
      attr("orq.span.kind", "llm"),
      attr("gen_ai.operation.name", "chat"),
      attr("gen_ai.system", "anthropic"),
      attr("gen_ai.provider.name", "anthropic"),
      attr("gen_ai.request.model", modelName),
      attr("gen_ai.response.model", modelName),
      // The provider message id, the same one the AI Router records, so the
      // backend pairs this span with the router's copy of the call exactly.
      attr("gen_ai.response.id", message.messageId || null),
      attr("gen_ai.response.finish_reasons", [
        semconvFinishReason(message.stopReason || fallbackStopReason || "stop"),
      ]),
      attr("orq.conversation.event_id", message.eventId),
      attr("orq.coding_assistant.call", context.agentId ? "subagent" : "main"),
      attr("gen_ai.agent.id", context.agentId),
      attr("vcs.repository.url.full", context.gitRepo),
      attr("orq.conversation.segment", step.segment),
      attr("orq.conversation.branch", step.branch),
      attr("orq.conversation.branch_parent", step.branchParent),
      attr("orq.conversation.message_from", step.messageFrom),
      attr("orq.conversation.message_to", step.messageTo),
      attr("orq.conversation.input_count", step.inputCount),
      attr("orq.conversation.abandons_span_id", abandonedSpanId),
      step.compacted ? attr("gen_ai.conversation.compacted", true) : null,
      // One attribute per direction, semconv shape. The backend stores these
      // verbatim and derives every other projection (span.input, span.output,
      // the thread view) from them. The input holds only the messages added
      // since the previous span of the same line and branch.
      attr("gen_ai.input.messages", JSON.stringify(inputMessages)),
      attr("gen_ai.output.messages", JSON.stringify(step.outputMessages)),
      truncated ? attr("claude_code.conversation_truncated", true) : null,
      ...usageAttrs(message.usage || {}),
    ],
  });
}

function transcriptPathOf(payload) {
  return payload.transcript_path || payload.transcriptPath;
}

function warnFailure(action, err) {
  process.stderr.write(`[orq-trace] WARN: ${action} failed: ${err?.message || err}\n`);
}

async function registerActiveSession(sessionId, cwd) {
  try {
    const gitDir = getGitDirectory(cwd);
    if (gitDir) await addActiveThread(gitDir, sessionId);
  } catch (err) {
    warnFailure("registering the active thread", err);
  }
}

async function unregisterActiveSession(sessionId, cwd) {
  try {
    const gitDir = getGitDirectory(cwd);
    if (gitDir) await removeActiveThread(gitDir, sessionId);
  } catch (err) {
    warnFailure("removing the active thread", err);
  }
}

async function relocateActiveSession(sessionId, oldCwd, newCwd) {
  try {
    await moveActiveThread(getGitDirectory(oldCwd), getGitDirectory(newCwd), sessionId);
  } catch (err) {
    warnFailure("moving the active thread", err);
  }
}

async function createSessionState(sessionId, payload, cwd) {
  await withSessionLock(sessionId, async () => {
    const existing = await loadSessionState(sessionId);
    if (existing) return;

    const state = {
      session_id: sessionId,
      trace_id: randomHex(16),
      root_span_id: randomHex(8),
      session_started_at_ns: nowUnixNano(),
      total_tool_calls: 0,
      failed_tool_call_count: 0,
      model: payload.model || payload.model_name || null,
      source: payload.source || null,
      resume_title: payload.session_title || null,
      cwd,
      cwd_in_repo: getRepoRelativeCwd(cwd),
      git_branch: getGitBranch(cwd),
      git_repo: getRemoteUrl(cwd),
      git_commit: getGitCommit(cwd),
      user: getUserIdentity(cwd),
      // Start after whatever the transcript already holds. A resumed session
      // (or one whose state was deleted by SessionEnd and recreated here, which
      // is what /model and /clear do) keeps its old transcript, so starting at
      // 0 would re-emit every past entry as one enormous window on the next
      // Stop hook, duplicating spans that were already sent.
      last_processed_line: await countCompleteLines(transcriptPathOf(payload)),
    };

    await saveSessionState(sessionId, state);
  });
}

export async function handleSessionStart() {
  const payload = await readStdinJson();
  const sessionId = getSessionId(payload);
  if (!sessionId) {
    return;
  }

  // Prune stale session/queue files on startup (best-effort, non-blocking)
  pruneStaleFiles().catch(() => {});

  const cwd = payload.cwd || process.cwd();
  const subscription = readClaudeSubscription();
  exportThreadId(sessionId);
  await registerActiveSession(sessionId, cwd);

  if (!isFactsMode()) {
    await createSessionState(sessionId, payload, cwd);
  }

  await sendLogRecords([startFactRecord(sessionId, payload, cwd, await subscription)]);
}

export async function handleCwdChanged() {
  const payload = await readStdinJson();
  const sessionId = getSessionId(payload);
  const newCwd = payload.new_cwd || payload.newCwd;
  if (!sessionId || !newCwd) {
    return;
  }

  exportThreadId(sessionId);
  await relocateActiveSession(sessionId, payload.old_cwd || payload.oldCwd, newCwd);

  if (!isFactsMode()) {
    await withSessionLock(sessionId, async () => {
      const state = await loadSessionState(sessionId);
      if (!state) return;
      state.cwd = newCwd;
      state.cwd_in_repo = getRepoRelativeCwd(newCwd);
      state.git_branch = getGitBranch(newCwd);
      state.git_repo = getRemoteUrl(newCwd);
      state.git_commit = getGitCommit(newCwd);
      await saveSessionState(sessionId, state);
    });
  }

  await sendLogRecords([cwdFactRecord(sessionId, newCwd)]);
}

async function linkRefsFor(kind, payload, cwd) {
  const toolName = payload.tool_name ?? payload.toolName;
  const toolInput = payload.tool_input ?? payload.toolInput;
  const toolResponse = payload.tool_response ?? payload.toolResponse;

  if (kind === "ticket") {
    return isLinearTool(toolName)
      ? linearTicketIds(toolInput, toolResponse).map((ref) => ({ kind: "ticket", ref }))
      : [];
  }

  if (toolName !== "Bash" || !commandMatchesKind(kind, toolInput?.command)) {
    return [];
  }

  if (kind === "commit") {
    return commitShortShas(bashOutput(toolResponse))
      .map((shortSha) => resolveCommitSha(cwd, shortSha))
      .filter(Boolean)
      .map((ref) => ({ kind: "commit", ref }));
  }

  if (kind === "push") {
    const branch = getCheckedOutBranch(cwd);
    return branch ? [{ kind: "push", ref: branch }] : [];
  }

  const url = pullRequestUrl(bashOutput(toolResponse));
  return url ? [{ kind: "pr", ref: url }] : [];
}

export async function handlePostToolUse(kind) {
  const payload = await readStdinJson();
  const sessionId = getSessionId(payload);
  if (!sessionId) {
    return;
  }

  const cwd = payload.cwd || process.cwd();
  const toolUseId = payload.tool_use_id ?? payload.toolUseId;
  const refs = await linkRefsFor(kind, payload, cwd);
  await sendLogRecords(refs.map((link) => linkRecord(sessionId, { ...link, toolUseId, cwd })));
}

// Builds the spans for a transcript and reports what it saw. Pure: it reads the
// transcript and returns what it found. Callers own their own state, which is
// what lets a subagent reuse it by passing the same few values instead of
// fabricating a whole session-state object to be read back out.
//
// The whole transcript is replayed from line 0 every time. That costs one parse
// per hook (118 ms on the largest transcript measured, against a 30 s hook
// timeout) and buys two things a windowed replay cannot:
//
//   - correct span timing, since walking the earlier entries carries the clock
//     through their real timestamps;
//   - message indexes, segments and branches that do not depend on which window
//     a span happens to be sent in.
async function buildTranscriptSpans({
  traceId,
  rootSpanId,
  sessionId,
  startNs,
  model,
  fromLine = 0,
  transcriptPath,
  stopReason,
  final = false,
  agentId = null,
  gitRepo = null,
}) {
  const parsed = await parseTranscript(transcriptPath, {
    emitPending: final,
    skipSidechain: !agentId,
  });
  const { steps } = replay(parsed, { startNs });
  const context = { traceId, rootSpanId, sessionId, model, agentId, gitRepo };

  // The whole line is replayed for its indexes; only what lies past the cursor
  // has not been sent yet.
  const spans = [];
  let toolCallCount = 0;
  let failedToolCallCount = 0;
  for (const step of steps) {
    if (!step.emittable) continue;
    if (!step.alwaysNew && step.lineIndex < fromLine) continue;
    if (step.kind === "tool") {
      toolCallCount += 1;
      if (step.tool.isError) failedToolCallCount += 1;
      spans.push(toolSpan(context, step));
    } else {
      spans.push(chatSpan(context, step, stopReason));
    }
  }

  // Nothing re-sends a span to improve it, because that does not work. Storage
  // is append-only and no read path collapses duplicates. JetStream drops a
  // repeat of the same trace and span id within 120 s, so a re-send is either
  // thrown away or stored twice, and a second row draws the span and its whole
  // subtree twice in the waterfall.

  // Monotonic: a transcript that could not be read reports 0 entries, and
  // accepting that would rewind the cursor and re-emit the whole session.
  return {
    spans,
    nextLine: Math.max(fromLine, parsed.nextLine),
    toolCallCount,
    failedToolCallCount,
    turnCount: parsed.userPrompts.filter((prompt) => !prompt.isCompactSummary && !prompt.injected).length,
    firstTimestamp: parsed.firstTimestamp,
    customTitle: agentId ? null : parsed.customTitle,
  };
}

function isChatSpan(span) {
  return span.attributes?.some((item) => item.key === "orq.span.kind" && item.value?.stringValue === "llm");
}

function stampNativeTitle(spans, state, customTitle, fallbackSpan = null) {
  const title = customTitle || state.resume_title || null;
  if (!title || title === state.native_title_sent) return null;
  const titleAttribute = sessionTitleAttribute(title);
  if (!titleAttribute) return null;
  const target = [...spans].reverse().find(isChatSpan) || fallbackSpan;
  if (!target) return null;
  target.attributes.push(titleAttribute);
  return title;
}

function transcriptRequestOf(state, payload) {
  return {
    traceId: state.trace_id,
    rootSpanId: state.root_span_id,
    sessionId: state.session_id,
    startNs: state.session_started_at_ns || null,
    model: state.model,
    fromLine: state.last_processed_line || 0,
    transcriptPath: transcriptPathOf(payload),
    stopReason: payload.stop_reason,
    gitRepo: state.git_repo || null,
  };
}

async function flushTranscript(sessionId, payload) {
  // Build under the lock, send outside it, and only then mark the window
  // consumed. Advancing the cursor first meant a hook killed mid-send (Claude
  // Code allows 30 s) left the window recorded as delivered while nothing had
  // been sent or queued. Re-emitting the window instead is the lesser evil: the
  // spans carry the same ids, and the repeat lands inside JetStream's 120 s
  // window, which drops it. A lost window cannot be recovered at all.
  let result = null;
  await withSessionLock(sessionId, async () => {
    const state = await loadSessionState(sessionId);
    if (!state || !state.root_span_id) return;

    result = await buildTranscriptSpans(transcriptRequestOf(state, payload));
    result.titleSent = stampNativeTitle(result.spans, state, result.customTitle);
  });

  if (!result) return;

  if (result.spans.length > 0) {
    await sendSpans(result.spans);
  }

  await withSessionLock(sessionId, async () => {
    const state = await loadSessionState(sessionId);
    if (!state) return;

    state.total_tool_calls = (state.total_tool_calls || 0) + result.toolCallCount;
    state.failed_tool_call_count = (state.failed_tool_call_count || 0) + result.failedToolCallCount;
    state.last_processed_line = Math.max(state.last_processed_line || 0, result.nextLine);
    state.turn_count = result.turnCount;
    if (result.titleSent) state.native_title_sent = result.titleSent;
    await saveSessionState(sessionId, state);
  });
}

async function remainingTranscript(state, payload) {
  const transcriptPath = transcriptPathOf(payload);
  const sent = state.last_processed_line || 0;
  if (state.turn_count != null && (await countCompleteLines(transcriptPath)) <= sent) {
    return { spans: [], toolCallCount: 0, failedToolCallCount: 0, turnCount: state.turn_count };
  }
  return buildTranscriptSpans({ ...transcriptRequestOf(state, payload), final: true });
}

export async function handleUserPromptSubmit() {
  const payload = await readStdinJson();
  const sessionId = getSessionId(payload);
  if (!sessionId) {
    return;
  }

  await registerActiveSession(sessionId, payload.cwd || process.cwd());
}

export async function handleStop() {
  const payload = await readStdinJson();
  const sessionId = getSessionId(payload);
  if (!sessionId) {
    return;
  }

  await registerActiveSession(sessionId, payload.cwd || process.cwd());
  await flushTranscript(sessionId, payload);
}

export async function handlePreCompact() {
  const payload = await readStdinJson();
  const sessionId = getSessionId(payload);
  if (!sessionId) {
    return;
  }

  await flushTranscript(sessionId, payload);
}

export async function handleSessionEnd() {
  const payload = await readStdinJson();
  const sessionId = getSessionId(payload);
  if (!sessionId) {
    return;
  }

  await unregisterActiveSession(sessionId, payload.cwd || process.cwd());
  const endFact = endFactRecord(sessionId, payload.reason);

  if (isFactsMode()) {
    await sendLogRecords([endFact]);
    return;
  }

  let spans = [];

  await withSessionLock(sessionId, async () => {
    const state = await loadSessionState(sessionId);
    if (!state) return;

    const result = await remainingTranscript(state, payload);
    const totalToolCalls = (state.total_tool_calls || 0) + result.toolCallCount;
    const failedToolCalls = (state.failed_tool_call_count || 0) + result.failedToolCallCount;

    const rootSpan = sessionSpan(spanContextOf(state), {
      spanId: state.root_span_id,
      // The root of the trace: no parent, rather than parenting to itself.
      parentSpanId: null,
      name: "orq.claude_code.session",
      kind: 1,
      startTimeUnixNano: state.session_started_at_ns,
      endTimeUnixNano: nowUnixNano(),
      attributes: [
        attr("orq.span.kind", "workflow"),
        attr("gen_ai.operation.name", "orq.claude_code.session"),
        attr("gen_ai.system", "anthropic"),
        attr("gen_ai.provider.name", "anthropic"),
        attr("orq.trace.framework.name", "claude-code"),
        // Everything the session reports about itself goes under metadata.*,
        // because ingest drops the claude_code.* namespace on a trace row.
        // metadata.user and metadata.git.* survived only because they were
        // already keyed this way; the counters were not, so they landed
        // nowhere. Child spans keep claude_code.* fine.
        attr("metadata.session_id", state.session_id),
        attr("metadata.permission_mode", payload.permission_mode || process.env.CLAUDE_PERMISSION_MODE || ""),
        attr("metadata.cwd", state.cwd_in_repo ?? null),
        attr("metadata.model", state.model || payload.model || ""),
        attr("metadata.git.commit", state.git_commit || null),
        attr("metadata.git.branch", state.git_branch || null),
        attr("metadata.git.repo", state.git_repo || null),
        attr("metadata.user", state.user || null),
        attr("metadata.total_turns", result.turnCount),
        attr("metadata.total_tool_calls", totalToolCalls),
        attr("metadata.successful_tool_calls", Math.max(0, totalToolCalls - failedToolCalls)),
        attr("metadata.failed_tool_calls", failedToolCalls),
        attr("metadata.end_reason", payload.reason || ""),
      ],
    });
    stampNativeTitle(result.spans, state, result.customTitle, rootSpan);
    spans = [rootSpan, ...result.spans];

    if (boolEnv("ORQ_DEBUG")) {
      const msg = `[orq-trace] SessionEnd: ${spans.length} spans (1 root + ${result.spans.length} transcript)\n`;
      process.stderr.write(msg);
      await debugLog(msg);
    }

    // Delete state inside the lock so a racing hook can't write new state
    // between lock release and deletion.
    await deleteSessionState(sessionId);
  });

  // Root first, so the backend processes it before child $inc upserts arrive,
  // all in one request, which also avoids the queue-eviction problem where the
  // root span (sent first) would be the oldest queued entry. The fact goes out
  // beside it; only one of the two drains the retry queue.
  await Promise.all([
    sendLogRecords([endFact], { drain: spans.length === 0 }),
    spans.length > 0 ? sendSpans(spans) : null,
  ]);
}

export async function handleSubagentStop() {
  const payload = await readStdinJson();
  const sessionId = getSessionId(payload);
  const agentId = payload.agent_id || payload.agentId;
  if (!sessionId || !agentId) {
    return;
  }

  let spans = [];
  await withSessionLock(sessionId, async () => {
    const state = await loadSessionState(sessionId);
    if (!state) return;

    const agentType = payload.agent_type || payload.agentType || "subagent";
    const wrapperSpanId = randomHex(8);
    const outputValue = sanitizeContent(payload.last_assistant_message || "");
    const outputMessages = compact([textPartsMessage("assistant", outputValue)]);

    // The subagent's transcript goes through the same replay as the main
    // session, as a line of its own keyed by gen_ai.agent.id. Its spans hang
    // under the wrapper and carry the parent session's thread id so the whole
    // session stays one thread.
    const agentTranscriptPath = payload.agent_transcript_path || payload.agentTranscriptPath;
    const child = agentTranscriptPath
      ? await buildTranscriptSpans({
          traceId: state.trace_id,
          rootSpanId: wrapperSpanId,
          sessionId: state.session_id,
          startNs: null,
          model: state.model,
          transcriptPath: agentTranscriptPath,
          final: true,
          agentId,
          gitRepo: state.git_repo || null,
        })
      : null;

    spans.push(sessionSpan(spanContextOf(state), {
      spanId: wrapperSpanId,
      name: `subagent.${agentType}`,
      kind: 1,
      startTimeUnixNano: child?.firstTimestamp ? isoToUnixNano(child.firstTimestamp) : nowUnixNano(),
      endTimeUnixNano: nowUnixNano(),
      attributes: [
        attr("orq.span.kind", "agent"),
        attr("claude_code.subagent.id", agentId),
        attr("claude_code.subagent.type", agentType),
        outputMessages.length
          ? attr("gen_ai.output.messages", JSON.stringify(outputMessages))
          : null,
      ],
    }));

    if (child) {
      spans.push(...child.spans);
      state.total_tool_calls = (state.total_tool_calls || 0) + child.toolCallCount;
      state.failed_tool_call_count = (state.failed_tool_call_count || 0) + child.failedToolCallCount;
      await saveSessionState(sessionId, state);
    }
  });

  // Send spans outside the lock (network I/O)
  if (spans.length > 0) {
    await sendSpans(spans);
  }
}

export async function runSafely(handler, { fullModeOnly = false } = {}) {
  try {
    if (!enabledTracing()) {
      return;
    }

    if (fullModeOnly && isFactsMode()) {
      return;
    }

    await handler();
  } catch (err) {
    // Hooks must not block Claude Code flows, but always surface errors
    // so users know tracing is broken. Full stack only in debug mode.
    process.stderr.write(`[orq-trace] hook error: ${err?.message || err}\n`);
    if (boolEnv("ORQ_DEBUG")) {
      process.stderr.write(`[orq-trace] ${err?.stack}\n`);
    }
  }
}
