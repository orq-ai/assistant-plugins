// Collects OpenCode's session step events into one chat call per model step.
// A line is one session: the root's main conversation or one subagent's. Steps
// on a line run one at a time; a step's input is what reached the line since
// its previous step (prompts and tool results), taken when the step starts,
// because OpenCode runs a step's tools before it reports the step ended.

import { textPartsMessage, toolResponsePartsMessage } from "./messages.js";

// numbered: false for a line resumed without its saved message numbers; its
// calls are not sent until a compaction restarts the numbering.
function newLine(saved) {
  return {
    segment: saved?.segment ?? 0,
    next: saved?.next ?? 0,
    numbered: saved?.numbered ?? true,
    queued: new Map(),
    pending: [],
    steps: new Map(),
  };
}

export function createConversation({ lines: saved } = {}) {
  const lines = new Map();

  function lineOf(sessionId) {
    if (!lines.has(sessionId)) lines.set(sessionId, newLine(saved?.[sessionId]));
    return lines.get(sessionId);
  }

  function push(sessionId, message) {
    if (message) lineOf(sessionId).pending.push(message);
  }

  return {
    // Sets a line's numbering; input already collected for it is kept.
    restore(sessionId, state) {
      const line = lineOf(sessionId);
      const restored = newLine(state);
      line.segment = restored.segment;
      line.next = restored.next;
      line.numbered = restored.numbered;
    },

    // A prompt joins the line's input when OpenCode delivers it to the model,
    // not when it is queued, and a cancelled prompt never does.
    queuePrompt(sessionId, inboxId, text, { injected = false } = {}) {
      lineOf(sessionId).queued.set(inboxId, textPartsMessage("user", text, { injected }));
    },

    deliverPrompt(sessionId, inboxId) {
      const line = lineOf(sessionId);
      push(sessionId, line.queued.get(inboxId));
      line.queued.delete(inboxId);
    },

    cancelPrompt(sessionId, inboxId) {
      lines.get(sessionId)?.queued.delete(inboxId);
    },

    addToolResult(sessionId, callId, output) {
      push(sessionId, toolResponsePartsMessage(callId, output));
    },

    // A step that never ended was retried (OpenCode retries failed requests as
    // new steps), so the new step takes over its input.
    stepStarted(sessionId, { assistantMessageID, model, startedMs, routed, main }) {
      const line = lineOf(sessionId);
      const retried = [...line.steps.values()].flatMap((step) => step.inputs);
      line.steps.clear();
      const inputs = [...retried, ...line.pending.splice(0)];
      if (routed) return;
      line.steps.set(assistantMessageID, { model, startedMs, inputs, main, output: [] });
    },

    addOutput(sessionId, assistantMessageID, part) {
      lines.get(sessionId)?.steps.get(assistantMessageID)?.output.push(part);
    },

    // Closes the step when its end event arrives, so the next step never takes
    // it for a retry; numberCall gives it message numbers later, in send order.
    stepEnded(sessionId, assistantMessageID, { finish, tokens, error }) {
      const line = lines.get(sessionId);
      const step = line?.steps.get(assistantMessageID);
      if (!step) return null;
      line.steps.delete(assistantMessageID);
      return { ...step, sessionId, assistantMessageID, endedMs: Date.now(), finish, tokens, error };
    },

    numberCall(step) {
      const line = lineOf(step.sessionId);
      if (!line.numbered) return null;
      const messageFrom = line.next;
      const inputCount = messageFrom + step.inputs.length;
      const messageTo = inputCount + 1;
      line.next = messageTo;
      const last = step.inputs.at(-1);
      const typed = last?.role === "user" && !last.parts?.[0]?.["orq.injected"];
      return {
        sessionId: step.sessionId,
        assistantMessageID: step.assistantMessageID,
        model: step.model,
        startedMs: step.startedMs,
        endedMs: step.endedMs,
        inputs: step.inputs,
        output: step.output,
        finish: step.finish,
        tokens: step.tokens,
        error: step.error,
        segment: line.segment,
        messageFrom,
        messageTo,
        inputCount,
        userTurn: step.main && typed,
      };
    },

    compacted(sessionId) {
      const line = lineOf(sessionId);
      line.segment += 1;
      line.next = 0;
      line.numbered = true;
    },

    forget(sessionId) {
      lines.delete(sessionId);
    },

    lines(sessionIds) {
      const out = {};
      for (const id of sessionIds) {
        const line = lines.get(id);
        if (line) out[id] = { segment: line.segment, next: line.next, numbered: line.numbered };
      }
      return out;
    },
  };
}
