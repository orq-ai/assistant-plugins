#!/usr/bin/env node
// Verify the orq-trace-codex session layer: hooks run as child processes with a
// Codex payload on stdin, a temp CODEX_HOME, a temp git repo and a local HTTP
// sink standing in for orq ingest.
//
// Usage: node test-session-layer.mjs

import { execFileSync, spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const pluginRoot = path.resolve(import.meta.dirname, "../../plugins/orq-trace-codex");
const hook = (name) => path.join(pluginRoot, "hooks", `${name}.js`);

let captured = [];
const sink = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    captured.push({ url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
});
const hangingSink = http.createServer(() => {});
await new Promise((resolve) => sink.listen(0, "127.0.0.1", resolve));
await new Promise((resolve) => hangingSink.listen(0, "127.0.0.1", resolve));
const endpoint = `http://127.0.0.1:${sink.address().port}`;
const hangingEndpoint = `http://127.0.0.1:${hangingSink.address().port}`;

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeRepo() {
  const dir = tempDir("orq-codex-repo-");
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "first");
  return { dir, sha: git("rev-parse", "HEAD"), shortSha: git("rev-parse", "--short", "HEAD") };
}

// Async on purpose: the sink runs in this process, so a synchronous spawn
// would block the event loop and deadlock against the hook's own POST.
function runHook(name, payload, { codexHome, endpointUrl = endpoint, apiKey = "test-key", extraEnv = {} }) {
  const env = { ...process.env, CODEX_HOME: codexHome, ORQ_OTLP_ENDPOINT: endpointUrl };
  delete env.ORQ_CODEX_STATE_DIR;
  delete env.ORQ_TRACE_DISABLED;
  delete env.ORQ_API_KEY;
  delete env.OTEL_EXPORTER_OTLP_ENDPOINT;
  delete env.OTEL_EXPORTER_OTLP_HEADERS;
  if (apiKey) env.ORQ_API_KEY = apiKey;
  Object.assign(env, extraEnv);
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn("node", [hook(name)], { env });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("close", (status) => resolve({ status, stderr, elapsedMs: Date.now() - startedAt }));
    child.stdin.end(JSON.stringify(payload));
  });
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

function attrValue(record, key) {
  return (record.attributes ?? []).find((attribute) => attribute.key === key)?.value?.stringValue;
}

function openThreads(repo) {
  const file = path.join(repo.dir, ".git", "orq-open-threads.json");
  return JSON.parse(fs.readFileSync(file, "utf8")).threads;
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

const startPayload = (repo, source) => ({
  session_id: "sess-1",
  transcript_path: null,
  cwd: repo.dir,
  hook_event_name: "SessionStart",
  model: "gpt-5",
  permission_mode: "default",
  source,
});

await test("startup registers the open session and sends one start fact", async () => {
  const repo = makeRepo();
  const codexHome = tempDir("orq-codex-home-");
  const result = await runHook("session-start", startPayload(repo, "startup"), { codexHome });
  assert.equal(result.status, 0, result.stderr);

  assert.equal(openThreads(repo)["sess-1"].agent, "codex");

  const starts = logRecords().filter((record) => attrValue(record, "orq.session.fact") === "start");
  assert.equal(starts.length, 1);
  assert.equal(attrValue(starts[0], "gen_ai.conversation.id"), "sess-1");
  assert.equal(attrValue(starts[0], "orq.session.source"), "startup");

  const [resourceLog] = captured[0].body.resourceLogs;
  const serviceName = resourceLog.resource.attributes.find((a) => a.key === "service.name");
  assert.equal(serviceName.value.stringValue, "orq-trace");
  assert.equal(resourceLog.scopeLogs[0].scope.name, "orq-codex");
});

await test("compact refreshes the entry and sends no start fact", async () => {
  const repo = makeRepo();
  const codexHome = tempDir("orq-codex-home-");
  await runHook("session-start", startPayload(repo, "startup"), { codexHome });
  const before = openThreads(repo)["sess-1"].updated_at;
  captured = [];
  await new Promise((resolve) => setTimeout(resolve, 20));

  const result = await runHook("session-start", startPayload(repo, "compact"), { codexHome });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(logRecords().length, 0);
  assert.ok(openThreads(repo)["sess-1"].updated_at > before);
});

await test("PostToolUse sends a commit link for a Bash git commit", async () => {
  const repo = makeRepo();
  const codexHome = tempDir("orq-codex-home-");
  const result = await runHook(
    "post-tool-use",
    {
      session_id: "sess-1",
      cwd: repo.dir,
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      tool_use_id: "call-1",
      tool_input: { command: "git commit -m x" },
      tool_response: `[main ${repo.shortSha}] x`,
    },
    { codexHome },
  );
  assert.equal(result.status, 0, result.stderr);

  const links = logRecords().filter((record) => attrValue(record, "event.name") === "orq.conversation.link");
  assert.equal(links.length, 1);
  assert.equal(attrValue(links[0], "orq.link.kind"), "commit");
  assert.equal(attrValue(links[0], "orq.link.ref"), repo.sha);
  assert.equal(attrValue(links[0], "gen_ai.tool.call.id"), "call-1");
});

await test("PostToolUse sends a ticket link for a Linear MCP tool", async () => {
  const repo = makeRepo();
  const codexHome = tempDir("orq-codex-home-");
  const result = await runHook(
    "post-tool-use",
    {
      session_id: "sess-1",
      cwd: repo.dir,
      hook_event_name: "PostToolUse",
      tool_name: "mcp__linear__get_issue",
      tool_use_id: "call-2",
      tool_input: { id: "BOPS-1563" },
      tool_response: {},
    },
    { codexHome },
  );
  assert.equal(result.status, 0, result.stderr);

  const links = logRecords().filter((record) => attrValue(record, "event.name") === "orq.conversation.link");
  assert.equal(links.length, 1);
  assert.equal(attrValue(links[0], "orq.link.kind"), "ticket");
  assert.equal(attrValue(links[0], "orq.link.ref"), "BOPS-1563");
});

await test("SessionEnd removes the open session and queues the end fact when the sink hangs", async () => {
  const repo = makeRepo();
  const codexHome = tempDir("orq-codex-home-");
  await runHook("session-start", startPayload(repo, "startup"), { codexHome });
  assert.ok(openThreads(repo)["sess-1"]);

  const result = await runHook(
    "session-end",
    { ...startPayload(repo, "startup"), hook_event_name: "SessionEnd", reason: "other" },
    { codexHome, endpointUrl: hangingEndpoint },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.elapsedMs < 3000, `took ${result.elapsedMs} ms`);
  assert.equal(openThreads(repo)["sess-1"], undefined);

  const queueDir = path.join(codexHome, "orq", "state", "orq_queue");
  const queued = fs.readdirSync(queueDir).map((name) => fs.readFileSync(path.join(queueDir, name), "utf8"));
  assert.equal(queued.length, 1);
  assert.match(queued[0], /"stringValue":"end"/);
});

await test("SessionEnd sends the end fact when the sink answers", async () => {
  const repo = makeRepo();
  const codexHome = tempDir("orq-codex-home-");
  const result = await runHook(
    "session-end",
    { ...startPayload(repo, "startup"), hook_event_name: "SessionEnd", reason: "other" },
    { codexHome },
  );
  assert.equal(result.status, 0, result.stderr);
  const ends = logRecords().filter((record) => attrValue(record, "orq.session.fact") === "end");
  assert.equal(ends.length, 1);
  assert.equal(attrValue(ends[0], "orq.session.end_reason"), "other");
});

await test("no key means no request and exit 0", async () => {
  const repo = makeRepo();
  const codexHome = tempDir("orq-codex-home-");
  const result = await runHook("session-start", startPayload(repo, "startup"), { codexHome, apiKey: null });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(captured.length, 0);
  assert.equal(fs.existsSync(path.join(repo.dir, ".git", "orq-open-threads.json")), false);
});

await test("the key and endpoint in orq-trace-codex.json are used", async () => {
  const repo = makeRepo();
  const codexHome = tempDir("orq-codex-home-");
  fs.mkdirSync(path.join(codexHome, "orq"), { recursive: true });
  fs.writeFileSync(
    path.join(codexHome, "orq", "orq-trace-codex.json"),
    JSON.stringify({ api_key: "file-key", endpoint: endpoint }),
  );
  const env = { ...process.env, CODEX_HOME: codexHome };
  delete env.ORQ_API_KEY;
  delete env.OTEL_EXPORTER_OTLP_ENDPOINT;
  delete env.ORQ_OTLP_ENDPOINT;
  const result = await new Promise((resolve) => {
    const child = spawn("node", [hook("session-start")], { env });
    child.on("close", (status) => resolve(status));
    child.stdin.end(JSON.stringify(startPayload(repo, "startup")));
  });
  assert.equal(result, 0);
  assert.equal(logRecords().filter((r) => attrValue(r, "orq.session.fact") === "start").length, 1);
  assert.match(captured[0].url, /\/v1\/logs$/);
});

const otherSink = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    otherCaptured.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
});
let otherCaptured = [];
await new Promise((resolve) => otherSink.listen(0, "127.0.0.1", resolve));
const otherEndpoint = `http://127.0.0.1:${otherSink.address().port}`;

function writeKeyFile(codexHome, settings) {
  fs.mkdirSync(path.join(codexHome, "orq"), { recursive: true });
  fs.writeFileSync(path.join(codexHome, "orq", "orq-trace-codex.json"), JSON.stringify(settings));
}

await test("the launch env pair wins over the key file pair", async () => {
  otherCaptured = [];
  const repo = makeRepo();
  const codexHome = tempDir("orq-codex-home-");
  writeKeyFile(codexHome, { api_key: "file-key", endpoint: otherEndpoint });
  const result = await runHook("session-start", startPayload(repo, "startup"), { codexHome, apiKey: "env-key" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(otherCaptured.length, 0);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].headers.authorization, "Bearer env-key");
});

await test("without the launch env the key file pair is used together", async () => {
  otherCaptured = [];
  const repo = makeRepo();
  const codexHome = tempDir("orq-codex-home-");
  writeKeyFile(codexHome, { api_key: "file-key", endpoint: endpoint });
  const result = await runHook("session-start", startPayload(repo, "startup"), {
    codexHome,
    apiKey: null,
    endpointUrl: otherEndpoint,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(otherCaptured.length, 0);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].headers.authorization, "Bearer file-key");
});

await test("OTEL_EXPORTER_OTLP_ENDPOINT and _HEADERS in the shell do not redirect capture", async () => {
  otherCaptured = [];
  const repo = makeRepo();
  const codexHome = tempDir("orq-codex-home-");
  const result = await runHook("session-start", startPayload(repo, "startup"), {
    codexHome,
    extraEnv: {
      OTEL_EXPORTER_OTLP_ENDPOINT: otherEndpoint,
      OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer collector-key,x-collector=1",
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(otherCaptured.length, 0);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].headers.authorization, "Bearer test-key");
  assert.equal(captured[0].headers["x-collector"], undefined);
});

otherSink.close();
sink.close();
hangingSink.closeAllConnections();
hangingSink.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
