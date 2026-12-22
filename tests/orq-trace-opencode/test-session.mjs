#!/usr/bin/env node
// Verify the orq-trace-opencode plugin: setup() runs against a fake OpenCode
// context that replays scripted events, with a temp state dir, a temp git repo
// and a local HTTP sink standing in for orq ingest.
//
// Usage: node test-session.mjs

import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const pluginRoot = path.resolve(import.meta.dirname, "../../plugins/orq-trace-opencode");

let captured = [];
const sink = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    captured.push({ url: req.url, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
});
await new Promise((resolve) => sink.listen(0, "127.0.0.1", resolve));
const endpoint = `http://127.0.0.1:${sink.address().port}`;

process.env.ORQ_API_KEY = "test-key";
process.env.ORQ_OPENCODE_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "orq-opencode-state-"));
delete process.env.ORQ_TRACE_DISABLED;
delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
delete process.env.ORQ_OTLP_ENDPOINT;

const plugin = (await import(path.join(pluginRoot, "index.js"))).default;

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orq-opencode-repo-"));
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "first");
  return { dir };
}

function fakeContext(repo, scriptedEvents) {
  const hooks = {};
  const queue = [...scriptedEvents];
  let wake = null;
  const push = (event) => {
    queue.push(event);
    wake?.();
  };
  const ctx = {
    options: { endpoint },
    location: { directory: repo.dir },
    event: {
      subscribe({ signal }) {
        return {
          async *[Symbol.asyncIterator]() {
            while (!signal.aborted) {
              if (queue.length > 0) {
                yield queue.shift();
                continue;
              }
              await new Promise((resolve) => {
                wake = resolve;
                signal.addEventListener("abort", resolve, { once: true });
              });
            }
          },
        };
      },
    },
    tool: {
      async hook(name, callback) {
        hooks[name] = callback;
        return { dispose: async () => {} };
      },
    },
  };
  return { ctx, hooks, push };
}

const created = (sessionID, extra = {}) => ({
  type: "session.created",
  data: { sessionID, slug: "s", version: "2.4.4", ...extra },
});

function logRecords() {
  return captured
    .filter((request) => request.url.endsWith("/v1/logs"))
    .flatMap((request) =>
      (request.body.resourceLogs ?? []).flatMap((resourceLog) =>
        (resourceLog.scopeLogs ?? []).flatMap((scopeLog) => scopeLog.logRecords ?? []),
      ),
    );
}

function attrValue(record, key) {
  return (record.attributes ?? []).find((attribute) => attribute.key === key)?.value?.stringValue;
}

function hasThread(repo, sessionId) {
  const file = path.join(repo.dir, ".git", "orq-open-threads.json");
  return fs.existsSync(file) && Boolean(openThreads(repo)[sessionId]);
}

function openThreads(repo) {
  const file = path.join(repo.dir, ".git", "orq-open-threads.json");
  return JSON.parse(fs.readFileSync(file, "utf8")).threads;
}

function chatSpans() {
  return captured
    .filter((request) => request.url.endsWith("/v1/traces"))
    .flatMap((request) =>
      (request.body.resourceSpans ?? []).flatMap((resourceSpan) =>
        (resourceSpan.scopeSpans ?? []).flatMap((scopeSpan) => scopeSpan.spans ?? []),
      ),
    )
    .filter((span) => span.name.startsWith("chat "));
}

function spanAttr(span, key) {
  const value = (span.attributes ?? []).find((attribute) => attribute.key === key)?.value;
  if (!value) return undefined;
  if ("arrayValue" in value) return (value.arrayValue.values ?? []).map((item) => item.stringValue);
  return value.stringValue ?? value.boolValue ?? (value.intValue === undefined ? undefined : Number(value.intValue));
}

// A context with OpenCode's model call hook and session lookup, so steps that
// skip the router are known as unrouted and resumed sessions can be resolved.
function stepContext(repo, scriptedEvents, sessionInfo = {}) {
  const fake = fakeContext(repo, scriptedEvents);
  fake.ctx.session = {
    async hook(name, callback) {
      fake.hooks[name] = callback;
      return { dispose: async () => {} };
    },
    async get({ sessionID }) {
      return sessionInfo[sessionID] ?? null;
    },
  };
  return fake;
}

const MODEL = { providerID: "claude-agent", id: "claude-sonnet-4-5" };

function modelRequest(sessionID) {
  return { sessionID, kind: "primary", baseURL: "https://api.anthropic.com/v1", model: MODEL, headers: {} };
}

function stepEvents(sessionID, messageID, { prompt, toolCall, ending = "session.step.ended", finish = "stop", error }) {
  const events = [];
  if (prompt) {
    const inboxID = `inb_${messageID}`;
    events.push({ type: "session.inbox.enqueued", data: { sessionID, inboxID, item: { type: "user", payload: { text: prompt } } } });
    events.push({ type: "session.inbox.delivered", data: { sessionID, inboxID } });
  }
  events.push({ type: "session.step.started", data: { sessionID, assistantMessageID: messageID, model: MODEL, started: Date.now() } });
  if (toolCall) {
    events.push({ type: "session.tool.input.started", data: { sessionID, assistantMessageID: messageID, id: toolCall.id, name: toolCall.name } });
    events.push({ type: "session.tool.called", data: { sessionID, assistantMessageID: messageID, id: toolCall.id, input: toolCall.input } });
  } else {
    events.push({ type: "session.text.ended", data: { sessionID, assistantMessageID: messageID, text: "done" } });
  }
  const data = { sessionID, assistantMessageID: messageID, finish, tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } } };
  if (error) data.error = { message: error };
  events.push({ type: ending, data });
  return events;
}

async function until(condition) {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("condition not reached");
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  captured = [];
  try {
    await fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(`  ${err.message}`);
    failed++;
  }
}

await test("session.created registers an opencode entry and sends one start fact", async () => {
  const repo = makeRepo();
  const { ctx } = fakeContext(repo, [created("ses_a", { title: "Fix it" })]);
  const cleanup = await plugin.setup(ctx);
  await until(() => logRecords().length >= 1);

  assert.equal(openThreads(repo).ses_a.agent, "opencode");
  const starts = logRecords().filter((record) => attrValue(record, "orq.session.fact") === "start");
  assert.equal(starts.length, 1);
  assert.equal(attrValue(starts[0], "gen_ai.conversation.id"), "ses_a");
  assert.equal(attrValue(starts[0], "orq.session.title"), "Fix it");
  assert.equal(
    captured[0].body.resourceLogs[0].scopeLogs[0].scope.name,
    "orq-opencode",
  );
  await cleanup();
});

await test("a child session gets no entry or start fact of its own", async () => {
  const repo = makeRepo();
  const { ctx } = fakeContext(repo, [created("ses_a"), created("ses_b", { parentID: "ses_a" })]);
  const cleanup = await plugin.setup(ctx);
  await until(() => logRecords().length >= 1);
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.deepEqual(Object.keys(openThreads(repo)), ["ses_a"]);
  const starts = logRecords().filter((record) => attrValue(record, "orq.session.fact") === "start");
  assert.deepEqual(
    starts.map((record) => attrValue(record, "gen_ai.conversation.id")),
    ["ses_a"],
  );
  await cleanup();
});

await test("execute.after for git push sends a push link", async () => {
  const repo = makeRepo();
  const { ctx, hooks } = fakeContext(repo, [created("ses_a")]);
  const cleanup = await plugin.setup(ctx);
  await until(() => logRecords().length >= 1);

  await hooks["execute.after"]({
    sessionID: "ses_a",
    status: "completed",
    input: { command: "git push origin main" },
    result: { output: "" },
  });
  await hooks["execute.after"]({
    sessionID: "ses_a",
    status: "error",
    input: { command: "git push origin main" },
    error: {},
  });
  await hooks["execute.after"]({
    sessionID: "ses_a",
    status: "completed",
    input: { filePath: "x" },
    result: {},
  });
  // A failed push still completes as a tool call: no link either way.
  await hooks["execute.after"]({
    sessionID: "ses_a",
    status: "completed",
    input: { command: "git push origin main" },
    result: { output: "fatal: unable to access 'https://example.invalid/': Could not resolve host" },
  });
  await hooks["execute.after"]({
    sessionID: "ses_a",
    status: "completed",
    input: { command: "git push origin main" },
    result: { output: "", metadata: { exit: 1 } },
  });

  await until(() => logRecords().some((record) => attrValue(record, "orq.link.kind")));
  await new Promise((resolve) => setTimeout(resolve, 100));
  const links = logRecords().filter((record) => attrValue(record, "orq.link.kind"));
  assert.equal(links.length, 1);
  assert.equal(attrValue(links[0], "orq.link.kind"), "push");
  assert.equal(attrValue(links[0], "orq.link.ref"), "main");
  assert.equal(attrValue(links[0], "gen_ai.conversation.id"), "ses_a");
  await cleanup();
});

await test("session.deleted removes the entry and sends an end fact", async () => {
  const repo = makeRepo();
  const { ctx } = fakeContext(repo, [
    created("ses_a"),
    { type: "session.execution.succeeded", data: { sessionID: "ses_a" } },
    { type: "session.deleted", data: { sessionID: "ses_a" } },
  ]);
  const cleanup = await plugin.setup(ctx);
  await until(() => logRecords().some((record) => attrValue(record, "orq.session.fact") === "end"));

  assert.deepEqual(openThreads(repo), {});
  await cleanup();
  const ends = logRecords().filter((record) => attrValue(record, "orq.session.fact") === "end");
  assert.equal(ends.length, 1);
});

await test("cleanup removes every open entry and sends one end fact per root session", async () => {
  const repo = makeRepo();
  const { ctx } = fakeContext(repo, [
    created("ses_a"),
    created("ses_b", { parentID: "ses_a" }),
    created("ses_c"),
  ]);
  const cleanup = await plugin.setup(ctx);
  await until(() => logRecords().length >= 2);
  captured = [];

  await cleanup();
  assert.deepEqual(openThreads(repo), {});
  const ends = logRecords().filter((record) => attrValue(record, "orq.session.fact") === "end");
  assert.deepEqual(
    ends.map((record) => attrValue(record, "gen_ai.conversation.id")).sort(),
    ["ses_a", "ses_c"],
  );
});

await test("a user inbox item refreshes the entry; a synthetic item does not", async () => {
  const repo = makeRepo();
  const { ctx, push } = fakeContext(repo, [created("ses_a")]);
  const cleanup = await plugin.setup(ctx);
  await until(() => logRecords().length >= 1);
  const startedAt = openThreads(repo).ses_a.updated_at;

  await new Promise((resolve) => setTimeout(resolve, 20));
  push({ type: "session.inbox.enqueued", data: { sessionID: "ses_a", item: { type: "synthetic" } } });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(openThreads(repo).ses_a.updated_at, startedAt);

  push({ type: "session.inbox.enqueued", data: { sessionID: "ses_a", item: { type: "user" } } });
  await until(() => openThreads(repo).ses_a.updated_at > startedAt);
  assert.equal(openThreads(repo).ses_a.started_at, startedAt);
  await cleanup();
});

await test("a refresh for an unseen session registers it and sends one resume start fact", async () => {
  const repo = makeRepo();
  const { ctx, push } = fakeContext(repo, [
    { type: "session.execution.succeeded", data: { sessionID: "ses_resumed" } },
  ]);
  const cleanup = await plugin.setup(ctx);
  await until(() => logRecords().length >= 1);

  assert.equal(openThreads(repo).ses_resumed.agent, "opencode");
  push({ type: "session.inbox.enqueued", data: { sessionID: "ses_resumed", item: { type: "user" } } });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const starts = logRecords().filter((record) => attrValue(record, "orq.session.fact") === "start");
  assert.equal(starts.length, 1);
  assert.equal(attrValue(starts[0], "gen_ai.conversation.id"), "ses_resumed");
  assert.equal(attrValue(starts[0], "orq.session.source"), "resume");
  assert.equal(attrValue(starts[0], "vcs.ref.head.name"), "main");
  await cleanup();
});

await test("OTEL_EXPORTER_OTLP_ENDPOINT in the shell does not redirect capture", async () => {
  const repo = makeRepo();
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "http://127.0.0.1:9";
  try {
    const { ctx } = fakeContext(repo, [created("ses_otel")]);
    const cleanup = await plugin.setup(ctx);
    await until(() => logRecords().length >= 1);
    await cleanup();
  } finally {
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  }
});

await test("cleanup during a slow register leaves no stale entry", async () => {
  const repo = makeRepo();
  const file = path.join(repo.dir, ".git", "orq-open-threads.json");
  const lock = `${file}.lock`;
  fs.writeFileSync(lock, "");
  const { ctx } = fakeContext(repo, [created("ses_a")]);
  const cleanup = await plugin.setup(ctx);
  await new Promise((resolve) => setTimeout(resolve, 100));

  const cleaning = cleanup();
  await new Promise((resolve) => setTimeout(resolve, 1700));
  fs.unlinkSync(lock);
  await cleaning;
  await new Promise((resolve) => setTimeout(resolve, 500));

  const threads = fs.existsSync(file) ? openThreads(repo) : {};
  assert.deepEqual(threads, {});
  const ends = logRecords().filter((record) => attrValue(record, "orq.session.fact") === "end");
  const starts = logRecords().filter((record) => attrValue(record, "orq.session.fact") === "start");
  assert.equal(ends.length, 1);
  assert.equal(starts.length, 0);
});

await test("session.deleted still sends the end fact when removing the entry fails", async () => {
  const repo = makeRepo();
  const file = path.join(repo.dir, ".git", "orq-open-threads.json");
  const { ctx, push } = fakeContext(repo, [created("ses_a")]);
  const cleanup = await plugin.setup(ctx);
  await until(() => logRecords().length >= 1);

  fs.rmSync(file);
  fs.mkdirSync(file);
  push({ type: "session.deleted", data: { sessionID: "ses_a" } });
  await until(() => logRecords().some((record) => attrValue(record, "orq.session.fact") === "end"));
  await cleanup();
});

await test("a throwing event stream is resubscribed and later sessions register", async () => {
  const repo = makeRepo();
  let subscriptions = 0;
  const { ctx } = fakeContext(repo, []);
  ctx.event.subscribe = ({ signal }) => ({
    async *[Symbol.asyncIterator]() {
      subscriptions++;
      if (subscriptions === 1) throw new Error("stream dropped");
      yield created("ses_late");
      await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
    },
  });
  const cleanup = await plugin.setup(ctx);
  await until(() => subscriptions >= 2 && logRecords().length >= 1);

  assert.equal(openThreads(repo).ses_late.agent, "opencode");
  await cleanup();
});

await test("a rejecting tool.hook does not throw out of setup", async () => {
  const repo = makeRepo();
  const { ctx } = fakeContext(repo, [created("ses_a")]);
  ctx.tool.hook = async () => {
    throw new Error("hook registration failed");
  };
  const cleanup = await plugin.setup(ctx);
  assert.equal(typeof cleanup, "function");
  await cleanup();
});

await test("a model step outside the router sends a chat span with its prompt and tool call", async () => {
  const repo = makeRepo();
  const { ctx, hooks, push } = stepContext(repo, [created("ses_a")]);
  const cleanup = await plugin.setup(ctx);
  await until(() => hasThread(repo, "ses_a"));

  hooks["model.request"](modelRequest("ses_a"));
  for (const event of stepEvents("ses_a", "msg_1", {
    prompt: "list the files",
    toolCall: { id: "call_1", name: "bash", input: { command: "ls" } },
    finish: "tool-calls",
  })) {
    push(event);
  }
  push({ type: "session.execution.succeeded", data: { sessionID: "ses_a" } });
  await until(() => chatSpans().length >= 1);

  const [span] = chatSpans();
  assert.equal(span.name, "chat claude-sonnet-4-5");
  assert.deepEqual(spanAttr(span, "gen_ai.response.finish_reasons"), ["tool_call"]);
  assert.equal(spanAttr(span, "orq.coding_assistant.call"), "main");
  assert.equal(spanAttr(span, "orq.conversation.user_turn"), true);
  assert.equal(spanAttr(span, "orq.conversation.message_from"), 0);
  assert.equal(spanAttr(span, "gen_ai.usage.input_tokens"), 10);
  assert.match(spanAttr(span, "gen_ai.input.messages"), /list the files/);
  const [output] = JSON.parse(spanAttr(span, "gen_ai.output.messages"));
  assert.equal(output.parts[0].type, "tool_call");
  assert.equal(output.parts[0].name, "bash");
  assert.notEqual(span.status?.code, 2);
  await cleanup();
});

await test("a step sent to the orq router sends no chat span", async () => {
  const repo = makeRepo();
  const { ctx, hooks, push } = stepContext(repo, [created("ses_a")]);
  const cleanup = await plugin.setup(ctx);
  await until(() => hasThread(repo, "ses_a"));

  hooks["model.request"]({ ...modelRequest("ses_a"), baseURL: "https://my.orq.ai/v3/router" });
  for (const event of stepEvents("ses_a", "msg_1", { prompt: "hi" })) push(event);
  push({ type: "session.execution.succeeded", data: { sessionID: "ses_a" } });
  await until(() => captured.some((request) => request.url.endsWith("/v1/traces")));
  await cleanup();

  assert.equal(chatSpans().length, 0);
});

await test("a failed step is an error chat span and an unmapped finish keeps its value", async () => {
  const repo = makeRepo();
  const { ctx, hooks, push } = stepContext(repo, [created("ses_a")]);
  const cleanup = await plugin.setup(ctx);
  await until(() => hasThread(repo, "ses_a"));

  hooks["model.request"](modelRequest("ses_a"));
  for (const event of stepEvents("ses_a", "msg_1", { prompt: "first", finish: "other" })) push(event);
  hooks["model.request"](modelRequest("ses_a"));
  for (const event of stepEvents("ses_a", "msg_2", { prompt: "second", ending: "session.step.failed", error: "overloaded" })) {
    push(event);
  }
  push({ type: "session.execution.failed", data: { sessionID: "ses_a" } });
  await until(() => chatSpans().length >= 2);

  const [other, failed] = chatSpans().sort(
    (a, b) => spanAttr(a, "orq.conversation.message_from") - spanAttr(b, "orq.conversation.message_from"),
  );
  assert.deepEqual(spanAttr(other, "gen_ai.response.finish_reasons"), ["other"]);
  assert.notEqual(other.status?.code, 2);
  assert.deepEqual(spanAttr(failed, "gen_ai.response.finish_reasons"), ["error"]);
  assert.equal(failed.status.code, 2);
  assert.equal(failed.status.message, "overloaded");
  const [output] = JSON.parse(spanAttr(failed, "gen_ai.output.messages"));
  assert.equal(output.finish_reason, "error");
  await cleanup();
});

await test("a resumed subagent first seen at its own step keeps its saved numbers", async () => {
  const repo = makeRepo();
  const stateDir = path.join(process.env.ORQ_OPENCODE_STATE_DIR, "orq_sessions");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(
    path.join(stateDir, "ses_root.json"),
    JSON.stringify({
      started_at_ns: "1",
      total_turns: 1,
      total_tool_calls: 0,
      model: null,
      lines: {
        ses_root: { segment: 0, next: 4, numbered: true },
        ses_child: { segment: 0, next: 6, numbered: true },
      },
    }),
  );
  const sessionInfo = {
    ses_root: { id: "ses_root", time: { created: 1 } },
    ses_child: { id: "ses_child", parentID: "ses_root", time: { created: 1 } },
  };
  const { ctx, push } = stepContext(repo, [{ type: "session.execution.succeeded", data: { sessionID: "ses_root" } }], sessionInfo);
  const cleanup = await plugin.setup(ctx);
  await until(() => hasThread(repo, "ses_root"));
  await new Promise((resolve) => setTimeout(resolve, 100));

  for (const event of stepEvents("ses_child", "msg_c1", {})) push(event);
  push({ type: "session.execution.succeeded", data: { sessionID: "ses_root" } });
  await until(() => chatSpans().length >= 1);

  const [span] = chatSpans();
  assert.equal(spanAttr(span, "orq.coding_assistant.call"), "subagent");
  assert.equal(spanAttr(span, "gen_ai.agent.id"), "ses_child");
  assert.equal(spanAttr(span, "orq.conversation.message_from"), 6);
  await cleanup();
});

sink.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
