#!/usr/bin/env node
// Verify the orq-trace-pi extension: setup() runs against a fake Pi handler
// registry, with a temp state dir, a temp git repo and a local HTTP sink
// standing in for orq ingest.
//
// Usage: node test-session.mjs

import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const pluginRoot = path.resolve(import.meta.dirname, "../../plugins/orq-trace-pi");

let captured = [];
// While true the sink accepts requests and never answers, like an ingest that
// is up but stuck.
let hang = false;
const sink = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    if (hang) return;
    captured.push({
      url: req.url,
      authorization: req.headers.authorization,
      body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
});
await new Promise((resolve) => sink.listen(0, "127.0.0.1", resolve));

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "orq-pi-state-"));
process.env.ORQ_API_KEY = "test-key";
process.env.ORQ_PI_STATE_DIR = stateDir;
process.env.PI_CODING_AGENT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "orq-pi-agent-"));
process.env.ORQ_OTLP_ENDPOINT = `http://127.0.0.1:${sink.address().port}`;
delete process.env.ORQ_TRACE_DISABLED;
delete process.env.ORQ_TRACE_MODE;
delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;

const setup = (await import(path.join(pluginRoot, "index.js"))).default;

// Split so the literal never sits in this file as one token.
const SECRET = ["sk-ant-api03", "abcdefghij0123456789ABCDEFGHIJ"].join("-");

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orq-pi-repo-"));
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "first");
  return { dir, git };
}

// Pi awaits each handler, so emit() awaits it too and reports how long it held.
function fakePi() {
  const handlers = {};
  const pi = {
    on(name, handler) {
      handlers[name] = handler;
    },
  };
  async function emit(name, event, ctx) {
    const startedAt = Date.now();
    await handlers[name]?.(event, ctx);
    return Date.now() - startedAt;
  }
  return { pi, handlers, emit };
}

function fakeCtx(repo, sessionId, provider = "orq") {
  return {
    cwd: repo.dir,
    model: { id: "anthropic/claude-haiku-4-5", provider },
    sessionManager: { getSessionId: () => sessionId },
  };
}

function assistantMessage(content, extra = {}) {
  return {
    role: "assistant",
    provider: "orq",
    model: "anthropic/claude-haiku-4-5",
    content,
    usage: { input: 3, output: 2 },
    stopReason: "stop",
    timestamp: Date.now(),
    ...extra,
  };
}

// One model call inside a turn: the context Pi is about to send, then the reply.
async function modelCall(emit, ctx, context, message) {
  await emit("context", { messages: context }, ctx);
  await emit("message_end", { message }, ctx);
}

function logRecords() {
  return captured
    .filter((request) => request.url.endsWith("/v1/logs"))
    .flatMap((request) =>
      (request.body.resourceLogs ?? []).flatMap((resourceLog) =>
        (resourceLog.scopeLogs ?? []).flatMap((scopeLog) => scopeLog.logRecords ?? []),
      ),
    );
}

function spanPosts() {
  return captured
    .filter((request) => request.url.endsWith("/v1/traces"))
    .map((request) =>
      (request.body.resourceSpans ?? []).flatMap((resourceSpan) =>
        (resourceSpan.scopeSpans ?? []).flatMap((scopeSpan) => scopeSpan.spans ?? []),
      ),
    );
}

function spans() {
  return spanPosts().flat();
}

function attrValue(record, key) {
  const value = (record.attributes ?? []).find((attribute) => attribute.key === key)?.value;
  if (!value) return undefined;
  if (value.intValue !== undefined) return Number(value.intValue);
  return value.stringValue ?? value.boolValue ?? value.doubleValue ?? value;
}

function factsOf(sessionId, fact) {
  return logRecords().filter(
    (record) =>
      attrValue(record, "gen_ai.conversation.id") === sessionId && attrValue(record, "orq.session.fact") === fact,
  );
}

function openThreads(repo) {
  const file = path.join(repo.dir, ".git", "orq-open-threads.json");
  return JSON.parse(fs.readFileSync(file, "utf8")).threads;
}

function queuedFiles() {
  const dir = path.join(stateDir, "orq_queue");
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
}

async function until(condition) {
  for (let i = 0; i < 300; i++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("condition not reached");
}

let passed = 0;
let failed = 0;
// The extension keeps one outbox per process. Each test starts with a fresh
// one, as a new Pi process would.
const OUTBOX_KEY = Symbol.for("orq-trace-pi.outbox");

async function test(name, fn) {
  captured = [];
  hang = false;
  delete globalThis[OUTBOX_KEY];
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

await test("x-session-id is set for the orq provider only", async () => {
  const repo = makeRepo();
  const { pi, emit } = fakePi();
  setup(pi);

  const orq = { headers: {} };
  await emit("before_provider_headers", orq, fakeCtx(repo, "ses_header"));
  assert.equal(orq.headers["x-session-id"], "ses_header");

  const other = { headers: {} };
  await emit("before_provider_headers", other, fakeCtx(repo, "ses_header", "anthropic"));
  assert.equal(other.headers["x-session-id"], undefined);

  const noSession = { headers: {} };
  await emit("before_provider_headers", noSession, fakeCtx(repo, ""));
  assert.equal(noSession.headers["x-session-id"], undefined);
});

await test("without an API key the header is still set, nothing is sent, and the user is warned once", async () => {
  const repo = makeRepo();
  delete process.env.ORQ_API_KEY;
  const { pi, handlers, emit } = fakePi();
  try {
    setup(pi);
  } finally {
    process.env.ORQ_API_KEY = "test-key";
  }
  const notices = [];
  const withUi = (ctx) => ({ ...ctx, hasUI: true, ui: { notify: (message, type) => notices.push({ message, type }) } });

  assert.deepEqual(Object.keys(handlers), ["before_provider_headers"]);
  await emit("before_provider_headers", { headers: {} }, withUi(fakeCtx(repo, "ses_nokey", "anthropic")));
  assert.equal(notices.length, 0);

  const event = { headers: {} };
  await emit("before_provider_headers", event, withUi(fakeCtx(repo, "ses_nokey")));
  await emit("before_provider_headers", { headers: {} }, withUi(fakeCtx(repo, "ses_nokey")));
  assert.equal(event.headers["x-session-id"], "ses_nokey");
  assert.equal(notices.length, 1);
  assert.equal(notices[0].type, "warning");
  assert.match(notices[0].message, /ORQ_API_KEY/);
  assert.equal(captured.length, 0);
});

await test("with capture disabled the header is set and no warning is shown", async () => {
  const repo = makeRepo();
  delete process.env.ORQ_API_KEY;
  process.env.ORQ_TRACE_DISABLED = "1";
  const { pi, handlers, emit } = fakePi();
  try {
    setup(pi);
  } finally {
    process.env.ORQ_API_KEY = "test-key";
    delete process.env.ORQ_TRACE_DISABLED;
  }
  const notices = [];
  const ctx = { ...fakeCtx(repo, "ses_off"), hasUI: true, ui: { notify: (message) => notices.push(message) } };

  assert.deepEqual(Object.keys(handlers), ["before_provider_headers"]);
  const event = { headers: {} };
  await emit("before_provider_headers", event, ctx);
  assert.equal(event.headers["x-session-id"], "ses_off");
  assert.equal(notices.length, 0);
});

await test("a session registers a pi entry, sends a start fact, and ends with the mapped reason", async () => {
  const repo = makeRepo();
  const { pi, emit } = fakePi();
  setup(pi);
  const ctx = fakeCtx(repo, "ses_facts");

  await emit("session_start", { reason: "startup" }, ctx);
  await until(() => factsOf("ses_facts", "start").length === 1);
  assert.equal(openThreads(repo).ses_facts.agent, "pi");
  assert.equal(attrValue(factsOf("ses_facts", "start")[0], "orq.session.source"), "startup");

  await emit("session_shutdown", { reason: "new" }, ctx);
  await until(() => factsOf("ses_facts", "end").length === 1);
  const [end] = factsOf("ses_facts", "end");
  assert.equal(attrValue(end, "orq.session.end_reason"), "clear");
  assert.equal(openThreads(repo).ses_facts, undefined);
});

await test("a reload registers the session again and sends no facts", async () => {
  const repo = makeRepo();
  const { pi, emit } = fakePi();
  setup(pi);
  const ctx = fakeCtx(repo, "ses_reload");

  await emit("session_start", { reason: "reload" }, ctx);
  assert.equal(openThreads(repo).ses_reload.agent, "pi");
  await emit("session_shutdown", { reason: "reload" }, ctx);
  assert.equal(logRecords().length, 0);
});

await test("each flush resends the root span under one id and keeps earlier span ids", async () => {
  const repo = makeRepo();
  const { pi, emit } = fakePi();
  setup(pi);
  const ctx = fakeCtx(repo, "ses_ids");
  await emit("session_start", { reason: "startup" }, ctx);

  await emit("agent_start", {}, ctx);
  await modelCall(
    emit,
    ctx,
    [{ role: "user", content: "list files" }],
    assistantMessage([{ type: "toolCall", id: "call_1", name: "bash", arguments: { command: "ls" } }], {
      stopReason: "toolUse",
      responseId: "resp_1",
    }),
  );
  await emit("tool_execution_start", { toolCallId: "call_1", args: { command: "ls" } }, ctx);
  await emit(
    "tool_execution_end",
    { toolCallId: "call_1", toolName: "bash", result: { content: [{ type: "text", text: "a.txt" }] } },
    ctx,
  );
  await emit("agent_settled", {}, ctx);
  await until(() => spanPosts().length === 1);

  await emit("agent_start", {}, ctx);
  await modelCall(
    emit,
    ctx,
    [
      { role: "user", content: "list files" },
      { role: "assistant", content: [{ type: "text", text: "done" }] },
      { role: "user", content: "thanks" },
    ],
    assistantMessage([{ type: "text", text: "welcome" }], { responseId: "resp_2" }),
  );
  await emit("agent_settled", {}, ctx);
  await until(() => spanPosts().length === 2);
  await emit("session_shutdown", { reason: "quit" }, ctx);

  const traceId = createHash("sha256").update("orq-pi:ses_ids").digest("hex").slice(0, 32);
  const [first, second] = spanPosts();
  assert.deepEqual(first.map((span) => span.name).sort(), [
    "chat anthropic/claude-haiku-4-5",
    "execute_tool bash",
    "orq.pi.session",
  ]);
  for (const span of [...first, ...second]) {
    assert.equal(span.traceId, traceId);
    assert.equal(attrValue(span, "orq.thread_id"), "ses_ids");
    assert.equal(attrValue(span, "orq.trace.framework.name"), "pi");
  }

  const rootOf = (post) => post.find((span) => span.name === "orq.pi.session");
  assert.equal(rootOf(first).spanId, rootOf(second).spanId);
  assert.equal(rootOf(first).startTimeUnixNano, rootOf(second).startTimeUnixNano);
  assert.equal(attrValue(rootOf(first), "metadata.total_turns"), 1);
  assert.equal(attrValue(rootOf(second), "metadata.total_turns"), 2);
  assert.equal(attrValue(rootOf(second), "metadata.total_tool_calls"), 1);

  const chatOf = (post) => post.find((span) => span.name.startsWith("chat "));
  assert.notEqual(chatOf(first).spanId, chatOf(second).spanId);
  assert.equal(chatOf(first).parentSpanId, rootOf(first).spanId);
  assert.deepEqual(attrValue(chatOf(first), "gen_ai.response.finish_reasons").arrayValue.values, [
    { stringValue: "tool_call" },
  ]);
});

await test("input tokens include cache reads and writes, and say so", async () => {
  const repo = makeRepo();
  const { pi, emit } = fakePi();
  setup(pi);
  const ctx = fakeCtx(repo, "ses_usage");
  await emit("session_start", { reason: "startup" }, ctx);
  await modelCall(
    emit,
    ctx,
    [{ role: "user", content: "hi" }],
    assistantMessage([{ type: "text", text: "hello" }], {
      usage: { input: 10, output: 7, cacheRead: 100, cacheWrite: 5 },
    }),
  );
  await emit("session_shutdown", { reason: "quit" }, ctx);

  const chat = spans().find((span) => span.name.startsWith("chat "));
  assert.equal(attrValue(chat, "gen_ai.usage.input_tokens"), 115);
  assert.equal(attrValue(chat, "gen_ai.usage.output_tokens"), 7);
  assert.equal(attrValue(chat, "gen_ai.usage.total_tokens"), 122);
  assert.equal(attrValue(chat, "gen_ai.usage.cache_read.input_tokens"), 100);
  assert.equal(attrValue(chat, "gen_ai.usage.cache_write.input_tokens"), 5);
  assert.equal(attrValue(chat, "orq.usage.input_includes_cache"), true);
});

await test("a secret in context, thinking, tool arguments or tool results is never posted", async () => {
  const repo = makeRepo();
  const { pi, emit } = fakePi();
  setup(pi);
  const ctx = fakeCtx(repo, "ses_secret");
  await emit("session_start", { reason: "startup" }, ctx);
  await modelCall(
    emit,
    ctx,
    [
      { role: "user", content: `my key is ${SECRET}` },
      { role: "toolResult", toolCallId: "call_0", content: [{ type: "text", text: `KEY=${SECRET}` }] },
    ],
    assistantMessage([
      { type: "thinking", thinking: `the user pasted ${SECRET}` },
      { type: "toolCall", id: "call_s", name: "bash", arguments: { command: `echo ${SECRET}` } },
    ]),
  );
  await emit("tool_execution_start", { toolCallId: "call_s", args: { command: `echo ${SECRET}` } }, ctx);
  await emit(
    "tool_execution_end",
    { toolCallId: "call_s", toolName: "bash", result: { content: [{ type: "text", text: SECRET }] } },
    ctx,
  );
  await emit("session_shutdown", { reason: "quit" }, ctx);

  assert.equal(spans().filter((span) => span.name === "execute_tool bash").length, 1);
  // The context and the thinking travel on the model span, so it has to be
  // there for the check below to cover them.
  const chat = spans().filter((span) => span.name.startsWith("chat "));
  assert.equal(chat.length, 1);
  assert.match(attrValue(chat[0], "gen_ai.input.messages"), /REDACTED/);
  assert.match(attrValue(chat[0], "gen_ai.output.messages"), /REDACTED/);
  assert.equal(JSON.stringify(captured).includes(SECRET), false);
});

await test("a failed tool call and a failed model call are marked as errors, successful ones are not", async () => {
  const repo = makeRepo();
  const { pi, emit } = fakePi();
  setup(pi);
  const ctx = fakeCtx(repo, "ses_status");
  await emit("session_start", { reason: "startup" }, ctx);
  await modelCall(
    emit,
    ctx,
    [{ role: "user", content: "read two files" }],
    assistantMessage([{ type: "toolCall", id: "call_ok", name: "bash", arguments: { command: "ls" } }], {
      responseId: "resp_ok",
    }),
  );
  await emit("tool_execution_start", { toolCallId: "call_ok", args: { command: "ls" } }, ctx);
  await emit(
    "tool_execution_end",
    { toolCallId: "call_ok", toolName: "bash", isError: false, result: { content: [{ type: "text", text: "a.txt" }] } },
    ctx,
  );
  await emit("tool_execution_start", { toolCallId: "call_bad", args: { command: "cat /no/such/file" } }, ctx);
  await emit(
    "tool_execution_end",
    {
      toolCallId: "call_bad",
      toolName: "bash",
      isError: true,
      result: { content: [{ type: "text", text: "cat: /no/such/file: No such file or directory" }] },
    },
    ctx,
  );
  await emit("tool_execution_start", { toolCallId: "call_leak", args: { command: "printenv" } }, ctx);
  await emit(
    "tool_execution_end",
    { toolCallId: "call_leak", toolName: "bash", isError: true, result: { content: [{ type: "text", text: `KEY=${SECRET}` }] } },
    ctx,
  );
  await modelCall(
    emit,
    ctx,
    [{ role: "user", content: "read two files" }],
    assistantMessage([], { responseId: "resp_bad", stopReason: "error", errorMessage: "529 overloaded" }),
  );
  await emit("session_shutdown", { reason: "quit" }, ctx);

  const byCallId = (callId) => spans().find((span) => attrValue(span, "gen_ai.tool.call.id") === callId);
  const byResponseId = (responseId) => spans().find((span) => attrValue(span, "gen_ai.response.id") === responseId);
  assert.equal(byCallId("call_ok").status, undefined);
  assert.equal(byResponseId("resp_ok").status, undefined);
  assert.equal(byCallId("call_bad").status.code, 2);
  assert.equal(byCallId("call_bad").status.message, "cat: /no/such/file: No such file or directory");
  assert.equal(byCallId("call_leak").status.code, 2);
  assert.deepEqual(byResponseId("resp_bad").status, { code: 2, message: "529 overloaded" });
  assert.equal(JSON.stringify(captured).includes(SECRET), false);
});

await test("each model call carries only the messages added since the previous one, and a shrunk context starts a segment", async () => {
  const repo = makeRepo();
  const { pi, emit } = fakePi();
  setup(pi);
  const ctx = fakeCtx(repo, "ses_window");
  await emit("session_start", { reason: "startup" }, ctx);
  const user = (text) => ({ role: "user", content: text });
  const reply = (text) => ({ role: "assistant", content: [{ type: "text", text }] });

  await modelCall(emit, ctx, [user("one")], assistantMessage([{ type: "text", text: "a" }], { timestamp: 1000 }));
  await modelCall(
    emit,
    ctx,
    [user("one"), reply("a"), user("two")],
    assistantMessage([{ type: "text", text: "b" }], { timestamp: 2000 }),
  );
  await modelCall(emit, ctx, [user("summary")], assistantMessage([{ type: "text", text: "c" }], { timestamp: 3000 }));
  await emit("session_shutdown", { reason: "quit" }, ctx);

  const chats = spans()
    .filter((span) => span.name.startsWith("chat "))
    .sort((a, b) => Number(BigInt(a.startTimeUnixNano) - BigInt(b.startTimeUnixNano)));
  const windowOf = (span) => ({
    segment: attrValue(span, "orq.conversation.segment"),
    from: attrValue(span, "orq.conversation.message_from"),
    to: attrValue(span, "orq.conversation.message_to"),
    inputs: JSON.parse(attrValue(span, "gen_ai.input.messages")).length,
    compacted: attrValue(span, "gen_ai.conversation.compacted"),
  });
  assert.deepEqual(windowOf(chats[0]), { segment: 0, from: 0, to: 2, inputs: 1, compacted: undefined });
  assert.deepEqual(windowOf(chats[1]), { segment: 0, from: 2, to: 4, inputs: 1, compacted: undefined });
  assert.deepEqual(windowOf(chats[2]), { segment: 1, from: 0, to: 2, inputs: 1, compacted: true });
});

await test("a git commit run through bash sends a commit link", async () => {
  const repo = makeRepo();
  repo.git("commit", "-q", "--allow-empty", "-m", "second");
  const sha = repo.git("rev-parse", "HEAD");
  const { pi, emit } = fakePi();
  setup(pi);
  const ctx = fakeCtx(repo, "ses_link");
  await emit("session_start", { reason: "startup" }, ctx);
  await emit("tool_execution_start", { toolCallId: "call_c", args: { command: 'git commit -m "second"' } }, ctx);
  await emit(
    "tool_execution_end",
    {
      toolCallId: "call_c",
      toolName: "bash",
      result: { content: [{ type: "text", text: `[main ${sha.slice(0, 7)}] second` }] },
    },
    ctx,
  );
  await emit("session_shutdown", { reason: "quit" }, ctx);

  const links = logRecords().filter((record) => attrValue(record, "orq.link.kind") === "commit");
  assert.equal(links.length, 1);
  assert.equal(attrValue(links[0], "orq.link.ref"), sha);
  assert.equal(attrValue(links[0], "gen_ai.tool.call.id"), "call_c");
});

await test("a stuck ingest holds no handler, and the unsent data is queued then delivered by the next session", async () => {
  const repo = makeRepo();
  const { pi, emit } = fakePi();
  setup(pi);
  const ctx = fakeCtx(repo, "ses_stuck");
  hang = true;

  const held = [];
  held.push(await emit("session_start", { reason: "startup" }, ctx));
  await emit("agent_start", {}, ctx);
  await modelCall(emit, ctx, [{ role: "user", content: "hi" }], assistantMessage([{ type: "text", text: "hello" }]));
  held.push(await emit("agent_settled", {}, ctx));
  const shutdownMs = await emit("session_shutdown", { reason: "quit" }, ctx);

  assert.ok(Math.max(...held) < 1000, `a handler was held for ${Math.max(...held)} ms`);
  assert.ok(shutdownMs < 3000, `shutdown was held for ${shutdownMs} ms`);
  assert.equal(queuedFiles().length, 3);

  // The next session runs in a new Pi process, so it has its own outbox.
  hang = false;
  delete globalThis[OUTBOX_KEY];
  const next = fakePi();
  setup(next.pi);
  const nextCtx = fakeCtx(repo, "ses_after");
  await next.emit("session_start", { reason: "startup" }, nextCtx);
  await until(() => factsOf("ses_stuck", "end").length === 1 && queuedFiles().length === 0);
  await next.emit("session_shutdown", { reason: "quit" }, nextCtx);

  assert.equal(factsOf("ses_stuck", "start").length, 1);
  assert.ok(spans().some((span) => span.name === "orq.pi.session" && attrValue(span, "orq.thread_id") === "ses_stuck"));
});

await test("a shutdown Pi survives is not held by a stuck ingest and queues nothing itself", async () => {
  const repo = makeRepo();
  const { pi, emit } = fakePi();
  setup(pi);
  const ctx = fakeCtx(repo, "ses_continue");
  hang = true;
  const before = queuedFiles().length;

  await emit("session_start", { reason: "startup" }, ctx);
  const shutdownMs = await emit("session_shutdown", { reason: "new" }, ctx);

  assert.ok(shutdownMs < 500, `shutdown was held for ${shutdownMs} ms`);
  assert.equal(queuedFiles().length, before);
});

await test("a quit queues what an earlier session of the same process left unsent", async () => {
  const repo = makeRepo();
  hang = true;
  const before = queuedFiles().length;

  // Pi sets the extension up again for the session that follows a /new.
  const first = fakePi();
  setup(first.pi);
  const firstCtx = fakeCtx(repo, "ses_before_new");
  await first.emit("session_start", { reason: "startup" }, firstCtx);
  await first.emit("session_shutdown", { reason: "new" }, firstCtx);
  assert.equal(queuedFiles().length, before);

  // Pi loads the extension's module again for the new session, so a variable
  // of the module would not survive. The second setup comes from a new load.
  const sessionUrl = pathToFileURL(path.join(pluginRoot, "src", "session.js")).href;
  const reloaded = await import(`${sessionUrl}?reload`);
  assert.notEqual(reloaded.setup, setup);
  const second = fakePi();
  reloaded.setup(second.pi);
  const secondCtx = fakeCtx(repo, "ses_after_new");
  await second.emit("session_start", { reason: "new" }, secondCtx);
  await second.emit("session_shutdown", { reason: "quit" }, secondCtx);

  // Start and end of the first session, start and end of the second.
  assert.equal(queuedFiles().length, before + 4);
  const queued = fs
    .readdirSync(path.join(stateDir, "orq_queue"))
    .map((name) => fs.readFileSync(path.join(stateDir, "orq_queue", name), "utf8"))
    .join("\n");
  assert.ok(queued.includes("ses_before_new"), "the first session's records were not queued");
});

await test("a session start with no shutdown before it still sends what the open session collected", async () => {
  const repo = makeRepo();
  const { pi, emit } = fakePi();
  setup(pi);
  await emit("session_start", { reason: "startup" }, fakeCtx(repo, "ses_unclosed"));
  await modelCall(
    emit,
    fakeCtx(repo, "ses_unclosed"),
    [{ role: "user", content: "hi" }],
    assistantMessage([{ type: "text", text: "hello" }], { responseId: "resp_unclosed" }),
  );
  await emit("session_start", { reason: "new" }, fakeCtx(repo, "ses_next"));

  const ofUnclosed = () => spans().filter((span) => attrValue(span, "orq.thread_id") === "ses_unclosed");
  await until(() => ofUnclosed().length === 2);
  assert.deepEqual(ofUnclosed().map((span) => span.name).sort(), ["chat anthropic/claude-haiku-4-5", "orq.pi.session"]);
  await emit("session_shutdown", { reason: "quit" }, fakeCtx(repo, "ses_next"));
});

// One session against the sink, with the variables and the connect file the
// caller set up. Returns where each post went and which key it carried.
async function sessionPosts(repo, sessionId) {
  captured = [];
  const { pi, emit } = fakePi();
  setup(pi);
  const ctx = fakeCtx(repo, sessionId);
  await emit("session_start", { reason: "startup" }, ctx);
  await modelCall(emit, ctx, [{ role: "user", content: "hi" }], assistantMessage([{ type: "text", text: "hello" }]));
  await emit("session_shutdown", { reason: "quit" }, ctx);
  return {
    urls: captured.map((request) => request.url).sort(),
    keys: [...new Set(captured.map((request) => request.authorization))],
  };
}

// Runs fn with ORQ_OTLP_ENDPOINT unset and hands it the sink origin and the
// path of the file `orq connect pi capture` writes; restores everything after.
async function withConnectFile(fn) {
  const origin = process.env.ORQ_OTLP_ENDPOINT;
  const settingsDir = path.join(process.env.PI_CODING_AGENT_DIR, "orq");
  const settingsFile = path.join(settingsDir, "orq-trace-pi.json");
  const savedBaseUrl = process.env.ORQ_BASE_URL;
  delete process.env.ORQ_OTLP_ENDPOINT;
  fs.mkdirSync(settingsDir, { recursive: true });
  try {
    await fn({ origin, settingsFile });
  } finally {
    fs.rmSync(settingsFile, { force: true });
    process.env.ORQ_OTLP_ENDPOINT = origin;
    process.env.ORQ_API_KEY = "test-key";
    if (savedBaseUrl === undefined) delete process.env.ORQ_BASE_URL;
    else process.env.ORQ_BASE_URL = savedBaseUrl;
  }
}

const CONNECT_POSTS = ["/from-connect/v1/logs", "/from-connect/v1/logs", "/from-connect/v1/traces"];
const BASE_URL_POSTS = ["/v2/otel/v1/logs", "/v2/otel/v1/logs", "/v2/otel/v1/traces"];

await test("the key and the address orq connect stored are used together, with or without a key in the shell", async () => {
  const repo = makeRepo();
  await withConnectFile(async ({ origin, settingsFile }) => {
    fs.writeFileSync(settingsFile, JSON.stringify({ api_key: "file-key", endpoint: `${origin}/from-connect` }));
    process.env.ORQ_BASE_URL = "http://127.0.0.1:9";

    // The shell exports another key: it is not mixed with the stored address.
    assert.deepEqual(await sessionPosts(repo, "ses_file_other_key"), {
      urls: CONNECT_POSTS,
      keys: ["Bearer file-key"],
    });

    // The shell exports no key at all: the session is still captured.
    delete process.env.ORQ_API_KEY;
    assert.deepEqual(await sessionPosts(repo, "ses_file_no_key"), {
      urls: CONNECT_POSTS,
      keys: ["Bearer file-key"],
    });
  });
});

await test("both variables win over the stored pair, and without a stored key ORQ_BASE_URL decides", async () => {
  const repo = makeRepo();
  await withConnectFile(async ({ origin, settingsFile }) => {
    // What `orq launch pi` sets: the pair from the environment wins.
    fs.writeFileSync(settingsFile, JSON.stringify({ api_key: "file-key", endpoint: "http://127.0.0.1:9" }));
    process.env.ORQ_OTLP_ENDPOINT = `${origin}/from-launch`;
    assert.deepEqual(await sessionPosts(repo, "ses_env_pair"), {
      urls: ["/from-launch/v1/logs", "/from-launch/v1/logs", "/from-launch/v1/traces"],
      keys: ["Bearer test-key"],
    });
    delete process.env.ORQ_OTLP_ENDPOINT;

    // An address stored without a key is not paired with the shell's key.
    fs.writeFileSync(settingsFile, JSON.stringify({ endpoint: "http://127.0.0.1:9" }));
    process.env.ORQ_BASE_URL = origin;
    assert.deepEqual(await sessionPosts(repo, "ses_endpoint_only"), {
      urls: BASE_URL_POSTS,
      keys: ["Bearer test-key"],
    });

    // Installed by hand: no file.
    fs.rmSync(settingsFile);
    assert.deepEqual(await sessionPosts(repo, "ses_no_file"), {
      urls: BASE_URL_POSTS,
      keys: ["Bearer test-key"],
    });
  });
});

sink.closeAllConnections();
sink.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
