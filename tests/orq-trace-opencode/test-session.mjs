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

function openThreads(repo) {
  const file = path.join(repo.dir, ".git", "orq-open-threads.json");
  return JSON.parse(fs.readFileSync(file, "utf8")).threads;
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

sink.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
