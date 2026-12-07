#!/usr/bin/env node
// Verify the PostToolUse hook: it sends orq.conversation.link log records for
// git commit, git push, gh pr create and Linear MCP tool calls, and nothing
// else. It no longer records tool payloads in session state; tool spans come
// from the transcript.
//
// Runs the hook entry script (hooks/post-tool-use.js) as a child process with
// a synthetic CC PostToolUse payload on stdin, a temp ORQ_CLAUDE_STATE_DIR so
// on-disk state is isolated from the user's real sessions, and
// OTEL_EXPORTER_OTLP_ENDPOINT pointed at a local capture server, so the
// assertions run on the exact OTLP log payload the plugin would send to orq.
//
// Usage: node test-post-tool-use.mjs

import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const pluginRoot = path.resolve(import.meta.dirname, "../../plugins/trace-hooks");
const hookScript = path.join(pluginRoot, "hooks/post-tool-use.js");

let passed = 0;
let failed = 0;
let captured = [];

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    try {
      captured.push({ url: req.url, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
    } catch {
      // A malformed body fails the assertions below, not the server.
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const endpoint = `http://127.0.0.1:${server.address().port}`;

function makeTempStateDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orq-trace-test-"));
  fs.mkdirSync(path.join(dir, "orq_sessions"), { recursive: true });
  return dir;
}

function hookEnv(stateDir) {
  return {
    ...process.env,
    ORQ_CLAUDE_STATE_DIR: stateDir,
    // Fake key so runSafely's enabledTracing() returns true and the handler runs.
    ORQ_API_KEY: "test-key",
    CLAUDE_PLUGIN_OPTION_ORQ_API_KEY: "",
    OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
  };
}

function runHook(payload, stateDir) {
  return spawnSync("node", [hookScript], {
    input: JSON.stringify(payload),
    env: hookEnv(stateDir),
    encoding: "utf8",
  });
}

// Async on purpose: the capture server runs in this process, so a synchronous
// spawn would block the event loop and deadlock against the hook's own POST.
function runLinkHook(kind, payload, stateDir) {
  return new Promise((resolve) => {
    const child = spawn("node", [hookScript, kind], { env: hookEnv(stateDir) });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("close", (status) => resolve({ status, stderr }));
    child.stdin.end(JSON.stringify(payload));
  });
}

function sentLinks() {
  return captured
    .filter((request) => request.url.endsWith("/v1/logs"))
    .flatMap((request) =>
      (request.body.resourceLogs ?? []).flatMap((resourceLog) =>
        (resourceLog.scopeLogs ?? []).flatMap((scopeLog) => scopeLog.logRecords ?? []),
      ),
    )
    .filter((record) => attrValue(record, "event.name") === "orq.conversation.link");
}

function attrValue(record, key) {
  const found = (record.attributes ?? []).find((attribute) => attribute.key === key);
  return found?.value?.stringValue;
}

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orq-trace-repo-"));
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "first");
  return { dir, sha: git("rev-parse", "HEAD") };
}

function test(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(`  ${err?.message || err}`);
    if (err?.stack) console.error(err.stack.split("\n").slice(1, 4).join("\n"));
    failed++;
  }
}

async function asyncTest(name, fn) {
  captured = [];
  try {
    await fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(`  ${err?.message || err}`);
    if (err?.stack) console.error(err.stack.split("\n").slice(1, 4).join("\n"));
    failed++;
  }
}

// --- Test 1: missing session state → noop (no crash) ---
test("edge: nonexistent session exits cleanly without state", () => {
  const dir = makeTempStateDir();
  const res = runHook({
    session_id: "does-not-exist",
    tool_name: "Bash",
    tool_response: "x",
  }, dir);
  assert.equal(res.status, 0, res.stderr);
  // No session file should have been created
  const files = fs.readdirSync(path.join(dir, "orq_sessions"));
  assert.deepEqual(files, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

// --- Test 2: no session state at all → noop ---
test("edge: unknown session id does not create state", () => {
  const dir = makeTempStateDir();
  const res = runHook({
    session_id: "no-such-session",
    tool_name: "Bash",
    tool_response: "x",
  }, dir);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(
    fs.existsSync(path.join(dir, "orq_sessions", "no-such-session.json")),
    false,
    "should not have created a state file for an unknown session",
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

// --- Test 3: missing session_id in payload → silent noop ---
test("edge: payload without session_id returns without error", () => {
  const dir = makeTempStateDir();
  const res = runHook({
    tool_name: "Bash",
    tool_response: "x",
  }, dir);
  assert.equal(res.status, 0, res.stderr);
  fs.rmSync(dir, { recursive: true, force: true });
});

// --- Test 4: a git commit sends the full sha of the commit it made ---
await asyncTest("link: git commit sends the commit's full sha", async () => {
  const dir = makeTempStateDir();
  const repo = makeTempRepo();

  const res = await runLinkHook("commit", {
    session_id: "sess-commit",
    cwd: repo.dir,
    tool_name: "Bash",
    tool_use_id: "toolu_commit",
    tool_input: { command: 'git commit -m "first"' },
    tool_response: { stdout: `[main ${repo.sha.slice(0, 7)}] first\n`, stderr: "" },
  }, dir);
  assert.equal(res.status, 0, `hook exit ${res.status}: ${res.stderr}`);

  const links = sentLinks();
  assert.equal(links.length, 1, `expected 1 link record, got ${links.length}`);
  assert.equal(attrValue(links[0], "orq.link.kind"), "commit");
  assert.equal(attrValue(links[0], "orq.link.ref"), repo.sha, "the ref must be the full sha, not the short one");
  assert.equal(attrValue(links[0], "gen_ai.conversation.id"), "sess-commit");
  assert.equal(attrValue(links[0], "gen_ai.tool.call.id"), "toolu_commit");

  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(repo.dir, { recursive: true, force: true });
});

// --- Test 5: a git push sends the checked-out branch ---
await asyncTest("link: git push sends the checked-out branch", async () => {
  const dir = makeTempStateDir();
  const repo = makeTempRepo();

  const res = await runLinkHook("push", {
    session_id: "sess-push",
    cwd: repo.dir,
    tool_name: "Bash",
    tool_use_id: "toolu_push",
    tool_input: { command: "git push origin main" },
    tool_response: { stdout: "", stderr: "To origin\n   abc..def  main -> main\n" },
  }, dir);
  assert.equal(res.status, 0, `hook exit ${res.status}: ${res.stderr}`);

  const links = sentLinks();
  assert.equal(links.length, 1, `expected 1 link record, got ${links.length}`);
  assert.equal(attrValue(links[0], "orq.link.kind"), "push");
  assert.equal(attrValue(links[0], "orq.link.ref"), "main");

  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(repo.dir, { recursive: true, force: true });
});

// --- Test 6: gh pr create sends the pull request URL ---
await asyncTest("link: gh pr create sends the pull request URL", async () => {
  const dir = makeTempStateDir();
  const repo = makeTempRepo();
  const prUrl = "https://github.com/orq-ai/example/pull/42";

  const res = await runLinkHook("pr", {
    session_id: "sess-pr",
    cwd: repo.dir,
    tool_name: "Bash",
    tool_use_id: "toolu_pr",
    tool_input: { command: 'gh pr create --title "x" --body "y"' },
    tool_response: { stdout: `${prUrl}\n`, stderr: "" },
  }, dir);
  assert.equal(res.status, 0, `hook exit ${res.status}: ${res.stderr}`);

  const links = sentLinks();
  assert.equal(links.length, 1, `expected 1 link record, got ${links.length}`);
  assert.equal(attrValue(links[0], "orq.link.kind"), "pr");
  assert.equal(attrValue(links[0], "orq.link.ref"), prUrl);

  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(repo.dir, { recursive: true, force: true });
});

// --- Test 7: a Linear MCP call sends the ticket id ---
await asyncTest("link: a Linear MCP call sends the ticket identifier", async () => {
  const dir = makeTempStateDir();

  const res = await runLinkHook("ticket", {
    session_id: "sess-ticket",
    tool_name: "mcp__linear-server__get_issue",
    tool_use_id: "toolu_ticket",
    tool_input: { id: "ENG-123" },
    tool_response: { identifier: "ENG-123", title: "Something" },
  }, dir);
  assert.equal(res.status, 0, `hook exit ${res.status}: ${res.stderr}`);

  const links = sentLinks();
  assert.equal(links.length, 1, `expected 1 link record, got ${links.length}`);
  assert.equal(attrValue(links[0], "orq.link.kind"), "ticket");
  assert.equal(attrValue(links[0], "orq.link.ref"), "ENG-123");

  fs.rmSync(dir, { recursive: true, force: true });
});

// --- Test 8: calls that match no link kind send nothing ---
await asyncTest("link: a command that is not a commit, push or PR sends nothing", async () => {
  const dir = makeTempStateDir();
  const repo = makeTempRepo();

  for (const [kind, command] of [["commit", "ls -la"], ["push", "git status"], ["pr", "gh pr list"]]) {
    const res = await runLinkHook(kind, {
      session_id: "sess-none",
      cwd: repo.dir,
      tool_name: "Bash",
      tool_input: { command },
      tool_response: { stdout: `[main ${repo.sha.slice(0, 7)}] first\nhttps://github.com/orq-ai/example/pull/42\n`, stderr: "" },
    }, dir);
    assert.equal(res.status, 0, `${kind}: hook exit ${res.status}: ${res.stderr}`);
  }

  const res = await runLinkHook("ticket", {
    session_id: "sess-none",
    tool_name: "mcp__other-server__get_issue",
    tool_input: { id: "ENG-123" },
    tool_response: { identifier: "ENG-123" },
  }, dir);
  assert.equal(res.status, 0, res.stderr);

  assert.equal(sentLinks().length, 0, "no link record should be sent");

  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(repo.dir, { recursive: true, force: true });
});

// --- Test 9: PostToolUse no longer records tool payloads in session state ---
test("state: a tool call leaves the session state file untouched", () => {
  const dir = makeTempStateDir();
  const stateFile = path.join(dir, "orq_sessions", "sess-state.json");
  const original = JSON.stringify({ session_id: "sess-state", turn_count: 1 });
  fs.writeFileSync(stateFile, original);

  const res = runHook({
    session_id: "sess-state",
    tool_name: "Bash",
    tool_use_id: "toolu_state",
    tool_input: { command: "ls" },
    tool_response: "README.md\n",
  }, dir);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(fs.readFileSync(stateFile, "utf8"), original, "PostToolUse must not write tool payloads into state");

  fs.rmSync(dir, { recursive: true, force: true });
});

server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
