#!/usr/bin/env node
// Verify the orq-trace-codex rollout parser and span builder against a synthetic
// rollout, and the Stop and SubagentStop flush end to end with a local HTTP
// sink standing in for orq ingest.
//
// Usage: node test-rollout.mjs

import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { buildSpans } from "../../plugins/orq-trace-codex/src/replay.js";
import { parseRollout } from "../../plugins/orq-trace-codex/src/rollout.js";

const pluginRoot = path.resolve(import.meta.dirname, "../../plugins/orq-trace-codex");
const fixture = fs.readFileSync(path.join(import.meta.dirname, "fixtures/rollout-basic.jsonl"), "utf8");
const fixtureLines = fixture.trimEnd().split("\n");

function attrOf(span, key) {
  const value = span.attributes.find((attribute) => attribute.key === key)?.value;
  if (!value) return undefined;
  return value.stringValue ?? value.intValue ?? value.boolValue ?? value.arrayValue;
}

const chatSpans = (spans) => spans.filter((span) => attrOf(span, "orq.span.kind") === "llm");
const toolSpans = (spans) => spans.filter((span) => attrOf(span, "orq.span.kind") === "tool");
const withNewline = (lines) => `${lines.join("\n")}\n`;

let passed = 0;
let failed = 0;
async function test(name, fn) {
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

await test("one call per token usage record, with items on the right side", () => {
  const { calls, meta } = parseRollout(fixture);
  assert.deepEqual(calls.map((call) => call.responseId), ["resp_1", "resp_2"]);
  assert.equal(meta.cliVersion, "0.173.0");
  assert.equal(meta.threadId, "thread-1");
  assert.equal(meta.originUrl, "https://example.com/acme/demo.git");
  assert.equal(calls[0].model, "gpt-5");
  assert.equal(calls[0].turnId, "turn-1");
  assert.deepEqual(calls[0].output.map((item) => item.type), ["reasoning", "function_call"]);
  assert.deepEqual(calls[0].input.map((item) => item.type), ["message"]);
  assert.deepEqual(calls[1].input.map((item) => item.type), ["function_call_output"]);
  assert.deepEqual(calls[1].output.map((item) => item.type), ["message"]);
});

await test("usage comes from the record usage, not the turn or thread totals", () => {
  const { calls } = parseRollout(fixture);
  assert.deepEqual(calls[0].usage, {
    inputTokens: 120,
    cachedInputTokens: 100,
    cacheWriteInputTokens: 0,
    outputTokens: 30,
    reasoningOutputTokens: 10,
  });
  assert.equal(calls[1].usage.inputTokens, 200);
});

await test("call timing runs from the first pending item to the record", () => {
  const { calls } = parseRollout(fixture);
  const ms = (ns) => Number(BigInt(ns) / 1000000n);
  assert.equal(ms(calls[0].startTimeNs), Date.parse("2026-12-03T10:00:02.000Z"));
  assert.equal(ms(calls[0].endTimeNs), Date.parse("2026-12-03T10:00:05.000Z"));
  assert.equal(ms(calls[1].startTimeNs), Date.parse("2026-12-03T10:00:07.000Z"));
});

await test("a tool call pairs with its output and the response that made it", () => {
  const { tools } = parseRollout(fixture);
  assert.equal(tools.length, 1);
  assert.equal(tools[0].callId, "call_1");
  assert.equal(tools[0].name, "shell");
  assert.equal(tools[0].output, "a.txt\nb.txt");
  assert.equal(tools[0].responseId, "resp_1");
});

await test("a trailing partial line stays out of nextLine", () => {
  const whole = parseRollout(fixture);
  const partial = parseRollout(`${fixture}{"timestamp":"2026-12-03T10:01:00.000Z","type":"respo`);
  assert.equal(partial.nextLine, whole.nextLine);
  assert.equal(partial.calls.length, 2);
});

await test("a complete line that is not JSON is skipped and the cursor moves past it", () => {
  const whole = parseRollout(fixture);
  const lines = [...fixtureLines];
  lines.splice(3, 0, "not json");
  const parsed = parseRollout(withNewline(lines));
  assert.deepEqual(parsed.badLines, [4]);
  assert.equal(parsed.nextLine, whole.nextLine + 1);
  assert.equal(parsed.calls.length, whole.calls.length);
});

await test("an unknown type is skipped", () => {
  const lines = [...fixtureLines];
  lines.splice(6, 0, '{"timestamp":"2026-12-03T10:00:06.500Z","type":"mystery","payload":{"a":1}}');
  const { calls } = parseRollout(withNewline(lines));
  assert.equal(calls.length, 2);
});

await test("fromLine returns only what closed at or after it, keeping message indexes", () => {
  const all = parseRollout(fixture);
  const later = parseRollout(fixture, { fromLine: all.calls[1].lineIndex });
  assert.deepEqual(later.calls.map((call) => call.responseId), ["resp_2"]);
  assert.equal(later.calls[0].messageFrom, all.calls[1].messageFrom);
  assert.equal(later.tools.length, 0);
  assert.equal(parseRollout(fixture).tools.length, 1);
  assert.equal(parseRollout(fixture, { fromLine: all.nextLine }).calls.length, 0);
});

await test("a compaction starts a new segment and resets message indexes", () => {
  const lines = [...fixtureLines];
  lines.push('{"timestamp":"2026-12-03T10:00:11.000Z","type":"compacted","payload":{"message":"summary"}}');
  lines.push('{"timestamp":"2026-12-03T10:00:12.000Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"next"}]}}');
  lines.push(fixtureLines[9].replace("resp_2", "resp_3"));
  const { calls } = parseRollout(withNewline(lines));
  assert.deepEqual(calls.map((call) => call.segment), [0, 0, 1]);
  assert.equal(calls[2].messageFrom, 0);
  assert.equal(calls[2].compacted, true);
  assert.equal(calls[1].compacted, false);
});

await test("buildSpans emits a chat span per call and a tool span per tool", () => {
  const spans = buildSpans(parseRollout(fixture), { sessionId: "thread-1" });
  const chats = chatSpans(spans);
  assert.equal(chats.length, 2);
  assert.equal(toolSpans(spans).length, 1);
  assert.equal(chats[0].name, "chat gpt-5");
  assert.equal(attrOf(chats[0], "gen_ai.provider.name"), "openai");
  assert.equal(attrOf(chats[0], "gen_ai.response.id"), "resp_1");
  assert.equal(attrOf(chats[0], "gen_ai.usage.input_tokens"), "120");
  assert.equal(attrOf(chats[0], "orq.coding_assistant.call"), "main");
  assert.equal(attrOf(chats[0], "orq.thread_id"), "thread-1");
  assert.equal(attrOf(chats[0], "orq.conversation.message_from"), "0");
  assert.equal(attrOf(chats[0], "orq.conversation.input_count"), "1");
  assert.equal(attrOf(chats[0], "orq.conversation.message_to"), "2");
  assert.equal(attrOf(chats[1], "orq.conversation.message_from"), "2");
  assert.equal(attrOf(chats[1], "orq.conversation.message_to"), "4");
  assert.deepEqual(attrOf(chats[0], "gen_ai.response.finish_reasons").values, [{ stringValue: "tool_call" }]);
  assert.deepEqual(attrOf(chats[1], "gen_ai.response.finish_reasons").values, [{ stringValue: "stop" }]);
  assert.equal(new Set(spans.map((span) => span.traceId)).size, 1);
  assert.equal(new Set(spans.map((span) => span.spanId)).size, spans.length);
});

await test("a cli_version below 0.148.0 builds no spans", () => {
  const old = fixture.replace('"cli_version":"0.173.0"', '"cli_version":"0.147.0"');
  assert.deepEqual(buildSpans(parseRollout(old), { sessionId: "thread-1" }), []);
});

await test("with an agent id every chat span is a subagent call", () => {
  const spans = buildSpans(parseRollout(fixture), { sessionId: "thread-1", agentId: "a1" });
  const chats = chatSpans(spans);
  assert.equal(chats.length, 2);
  for (const span of chats) {
    assert.equal(attrOf(span, "gen_ai.agent.id"), "a1");
    assert.equal(attrOf(span, "orq.coding_assistant.call"), "subagent");
  }
});

const captured = [];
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

function runHook(name, payload, codexHome, extraEnv = {}) {
  const env = { ...process.env, CODEX_HOME: codexHome, ORQ_OTLP_ENDPOINT: endpoint, ORQ_API_KEY: "test-key" };
  delete env.OTEL_EXPORTER_OTLP_ENDPOINT;
  delete env.OTEL_EXPORTER_OTLP_HEADERS;
  delete env.ORQ_CODEX_STATE_DIR;
  delete env.ORQ_TRACE_DISABLED;
  delete env.ORQ_TRACE_MODE;
  return new Promise((resolve) => {
    const child = spawn("node", [path.join(pluginRoot, "hooks", `${name}.js`)], { env: { ...env, ...extraEnv } });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("close", (status) => resolve({ status, stderr }));
    child.stdin.end(JSON.stringify(payload));
  });
}

function sentSpans() {
  return captured
    .filter((request) => request.url.endsWith("/v1/traces"))
    .flatMap((request) =>
      request.body.resourceSpans.flatMap((resourceSpan) => resourceSpan.scopeSpans.flatMap((scopeSpan) => scopeSpan.spans)),
    );
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "orq-codex-rollout-"));
}

await test("Stop sends the root span and the calls once, and a second Stop sends nothing", async () => {
  const dir = tempDir();
  const transcript = path.join(dir, "rollout.jsonl");
  fs.writeFileSync(transcript, fixture);
  const payload = { session_id: "thread-1", transcript_path: transcript, cwd: dir, model: "gpt-5", permission_mode: "default" };

  captured.length = 0;
  const first = await runHook("stop", payload, dir);
  assert.equal(first.status, 0, first.stderr);
  const spans = sentSpans();
  const root = spans.find((span) => span.name === "orq.codex.session");
  assert.ok(root, "root span sent");
  assert.equal(root.parentSpanId, undefined);
  assert.equal(attrOf(root, "orq.trace.framework.name"), "codex");
  assert.equal(attrOf(root, "metadata.total_turns"), "1");
  assert.equal(attrOf(root, "metadata.total_tool_calls"), "1");
  assert.equal(chatSpans(spans).length, 2);
  assert.equal(toolSpans(spans).length, 1);
  assert.ok(chatSpans(spans).every((span) => span.parentSpanId === root.spanId));
  for (const span of [...chatSpans(spans), ...toolSpans(spans)]) {
    assert.equal(attrOf(span, "orq.trace.framework.name"), "codex", span.name);
  }
  const serviceNames = captured
    .filter((request) => request.url.endsWith("/v1/traces"))
    .map((request) => request.body.resourceSpans[0].resource.attributes.find((a) => a.key === "service.name").value.stringValue);
  assert.ok(serviceNames.length > 0);
  assert.ok(serviceNames.every((name) => name === "codex"), serviceNames.join(","));

  captured.length = 0;
  const second = await runHook("stop", payload, dir);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(sentSpans().length, 0);
});

await test("Stop redacts a key in tool arguments and tool output", async () => {
  // Built from parts so the literal never appears in the source.
  const fakeKey = ["sk", "-abc123", "def456", "ghi789", "jkl012"].join("");
  const lines = fixtureLines.map((line) =>
    line
      .replace('\\"command\\":[\\"ls\\"]', `\\"command\\":[\\"curl -H 'Authorization: Bearer ${fakeKey}' x\\"]`)
      .replace('"output":"a.txt\\nb.txt"', `"output":"leaked: ${fakeKey}"`),
  );
  assert.equal(lines.filter((line) => line.includes(fakeKey)).length, 2, "fixture rewrite hit both lines");
  const dir = tempDir();
  const transcript = path.join(dir, "rollout.jsonl");
  fs.writeFileSync(transcript, withNewline(lines));

  captured.length = 0;
  const res = await runHook("stop", { session_id: "thread-redact", transcript_path: transcript, cwd: dir }, dir);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(toolSpans(sentSpans()).length, 1);
  const sent = JSON.stringify(captured);
  assert.ok(!sent.includes(fakeKey), "the key must not appear in any sent payload");
  assert.ok(sent.includes("[REDACTED]"), "the redaction marker should be sent instead");
});

await test("a line that is not JSON does not stop later Stops from sending", async () => {
  const dir = tempDir();
  const transcript = path.join(dir, "rollout.jsonl");
  const [first, ...rest] = fixtureLines;
  fs.writeFileSync(transcript, withNewline([first, "not json", ...rest.slice(0, 5)]));
  const payload = { session_id: "thread-bad-line", transcript_path: transcript, cwd: dir };

  captured.length = 0;
  const one = await runHook("stop", payload, dir);
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stderr, /not JSON: 2/);
  assert.equal(chatSpans(sentSpans()).length, 1);

  fs.appendFileSync(transcript, withNewline(rest.slice(5)));
  captured.length = 0;
  const two = await runHook("stop", payload, dir);
  assert.equal(two.status, 0, two.stderr);
  assert.doesNotMatch(two.stderr, /not JSON/, "an already-passed bad line is not reported again");
  assert.equal(chatSpans(sentSpans()).length, 1, "the second call is sent after the bad line");
});

await test("two concurrent flushes on one key send each span once", async () => {
  const dir = tempDir();
  const transcript = path.join(dir, "rollout.jsonl");
  fs.writeFileSync(transcript, fixture);
  const payload = { session_id: "thread-c", transcript_path: transcript, cwd: dir, model: "gpt-5" };

  captured.length = 0;
  const results = await Promise.all([runHook("stop", payload, dir), runHook("pre-compact", payload, dir)]);
  for (const result of results) assert.equal(result.status, 0, result.stderr);
  const spans = sentSpans();
  assert.equal(chatSpans(spans).length, 2);
  assert.equal(toolSpans(spans).length, 1);
  const roots = spans.filter((span) => span.name === "orq.codex.session");
  assert.equal(roots.length, 1);
  assert.equal(attrOf(roots[0], "metadata.total_turns"), "1");
  assert.equal(attrOf(roots[0], "metadata.total_tool_calls"), "1");
});

await test("a resumed session does not resend what the rollout already held", async () => {
  const dir = tempDir();
  const transcript = path.join(dir, "rollout.jsonl");
  fs.writeFileSync(transcript, fixture);

  captured.length = 0;
  const start = await runHook(
    "session-start",
    { session_id: "thread-r", transcript_path: transcript, cwd: dir, source: "resume", model: "gpt-5" },
    dir,
  );
  assert.equal(start.status, 0, start.stderr);

  fs.appendFileSync(transcript, `${fixtureLines[9].replace("resp_2", "resp_3")}\n`);
  captured.length = 0;
  const stop = await runHook("stop", { session_id: "thread-r", transcript_path: transcript, cwd: dir }, dir);
  assert.equal(stop.status, 0, stop.stderr);
  assert.deepEqual(chatSpans(sentSpans()).map((span) => attrOf(span, "gen_ai.response.id")), ["resp_3"]);
});

await test("SubagentStop flushes the agent transcript under the agent id", async () => {
  const dir = tempDir();
  const agentTranscript = path.join(dir, "agent.jsonl");
  fs.writeFileSync(agentTranscript, fixture);
  const payload = {
    session_id: "thread-parent",
    transcript_path: null,
    agent_id: "a1",
    agent_transcript_path: agentTranscript,
    cwd: dir,
  };

  captured.length = 0;
  const result = await runHook("subagent-stop", payload, dir);
  assert.equal(result.status, 0, result.stderr);
  const spans = sentSpans();
  assert.equal(chatSpans(spans).length, 2);
  assert.ok(chatSpans(spans).every((span) => attrOf(span, "gen_ai.agent.id") === "a1"));
  assert.ok(spans.every((span) => attrOf(span, "orq.thread_id") === "thread-parent"));
  assert.equal(spans.some((span) => span.name === "orq.codex.session"), false);
});

await test("facts mode sends no spans", async () => {
  const dir = tempDir();
  const transcript = path.join(dir, "rollout.jsonl");
  fs.writeFileSync(transcript, fixture);
  captured.length = 0;
  const result = await runHook(
    "stop",
    { session_id: "thread-f", transcript_path: transcript, cwd: dir },
    dir,
    { ORQ_TRACE_MODE: "facts" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(sentSpans().length, 0);
});

sink.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
