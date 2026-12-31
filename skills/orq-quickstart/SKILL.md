---
name: orq-quickstart
description: >
  Onboarding for orq.ai in any coding agent: install the orq CLI and run
  orq connect to add the orq.ai MCP server with no API key, have the user
  restart and sign in to the MCP server in the browser, prove the connection
  with a real workspace read, show a workspace snapshot, list the installed orq
  skills, and route the user to a first task. Falls back to an API key for CI
  and for agents orq connect does not support. Use when the user is new to
  orq.ai, asks to set up or verify orq.ai, says "get started", "quickstart" or
  "onboard me", or another orq skill fails because the MCP server is missing or
  the credentials are rejected. Do NOT use to drive the orq CLI (use orq-cli)
  or to instrument an application with tracing (use orq-setup-observability).
allowed-tools: Read, AskUserQuestion, mcp__orq-workspace__search_entities, mcp__orq-workspace__finder_search_entities, mcp__orq-workspace__prompts_list, mcp__orq-workspace__agents_list, mcp__orq-workspace__deployments_list, mcp__orq-workspace__datasets_list, mcp__orq-workspace__experiments_list, Bash(orq version:*), Bash(orq connect status:*), Bash(orq connect --status:*), Bash(claude mcp list:*), Bash(codex mcp list:*)
---

# orq.ai Quickstart

You are onboarding a user to orq.ai from inside their coding agent. Get them from
nothing to a verified connection and a first task, in whatever harness you are
running in (Claude Code, Codex, Cursor, OpenCode, Gemini CLI, Copilot, or another
MCP-capable agent).

Where this file says "ask the user", use your harness's question tool if it has
one, otherwise ask in plain text and wait for the answer.

## Rules

- **Never ask the user to paste an API key into the chat.** The default setup
  needs no key. When the fallback in step 3e does, the key goes into the user's
  shell profile or their harness's credential prompt, never into the transcript.
- **Never print the key.** Check presence without expanding it:

  ```bash
  [ -n "${ORQ_API_KEY:-}" ] && echo "ORQ_API_KEY: set" || echo "ORQ_API_KEY: unset"
  ```

- **Only a read through the MCP server proves the setup works.** An unset
  `ORQ_API_KEY` does not mean the setup is broken: with `orq connect` and the
  Claude plugin, the user signs in to the MCP server with their orq.ai account
  instead of a key. A CLI call that works because a key is in the environment
  does not prove the MCP setup either.
- **Without the MCP tools, the turn ends with the hand-over.** If the orq.ai
  MCP tools are not loaded in this session, your job is to get them loaded
  (step 3), then stop. Do not check the workspace another way in their place:
  not with the `orq` CLI or the `orq-cli` skill, a saved CLI login, a key in
  the environment, or the HTTP API. Those reads can work while the MCP setup is
  broken, so they prove nothing about it. The one exception is an agent with no
  MCP support at all (pi): it works through the CLI, as 3a says.
- **Do not assume the MCP server's name.** `orq connect`, the plugin and the
  install docs register it as `orq-workspace`, but users and other installers
  may name it differently. Look for the orq.ai server's tools (for example
  `search_entities`, or on the v3 server `finder_search_entities` or
  `prompts_list`) under whatever server name your harness shows.
- **Legacy or v3 MCP?** `get_agent` (v3: `agents_retrieve`): call the name the session offers, whatever the server is called; with both, v3 first, legacy for what v3 lacks. `orq mcp` is v3 without `finder_search_entities`. Detection and arguments: [`mcp-versions.md`](../orq-shared/resources/mcp-versions.md).
- **Do not wire `gateway` or `capture`.** `orq connect` also offers them, but
  they route your own model calls through orq and record your own coding
  sessions. They are about the coding agent, not the user's app. Add them only
  when the user asks, and tell the user in one line that you left them out and
  why.

## 1. Find out where the user stands

Greet the user in one line: orq.ai skills cover building, evaluating and
improving LLM agents and pipelines. Then check, without asking:

- **The orq.ai MCP tools are available in this session**, legacy or v3 → step 4.
- **They are not** → step 2.

## 2. Account

If the user has no orq.ai account, send them to [my.orq.ai](https://my.orq.ai)
to sign up. The default setup in step 3 needs no API key.

## 3. Connect this agent

The orq skills are usually already installed, because this skill is one of them
and every install route ships the whole set. What is missing is the MCP server.
Pick the first route that fits, with two exceptions: CI and other unattended
setups cannot sign in in a browser, so they go to 3e; a Claude Code user who
asks for the plugin goes to 3d.

### 3a. You can run shell commands, and `orq connect` supports you (default)

`orq connect` wires MCP for `claude` (Claude Code), `codex`, `cursor`,
`opencode`, `kimi` (Kimi Code), `kilo` and `omp`. An agent with no MCP support:

- `orq-cli`: pi has no MCP, so it works with orq through the CLI. Install the
  CLI as in item 2, have the user run `orq auth login` in a terminal (it shows a
  link and a code, then waits for the browser approval), and verify with
  `orq search --type prompt --limit 5`. A list, even an empty one, proves the
  connection: skip step 4 and do step 5 with `orq search --type <type> --limit 5`
  in place of `search_entities`. `orq search` has no `has_more`: a type listed in
  `truncated` (in text output, "More matches exist for: ...") is the same signal.

1. Look for an orq.ai server that is already registered, under any name, in
   your own MCP list: `claude mcp list` (it includes plugin servers),
   `codex mcp list`, or your MCP config file (Cursor: `~/.cursor/mcp.json` and
   `.cursor/mcp.json`). An orq.ai server is one whose URL is
   `https://my.orq.ai/v2/mcp`, or whose command is `orq mcp` (v3, run by the
   CLI over stdio). If there is one:
   - with no key in it (URL only, or a plugin server), skip to item 5 and end
     the turn there: the only thing left is the restart and the sign-in;
   - with a bearer header or a key variable, it is a key setup: check the key
     as in 3e instead of running `orq connect`;
   - with the command `orq mcp`, it uses the CLI's own login and has no browser
     sign-in: if its tools are not loaded, have the user run `orq auth login` in
     a terminal and restart the agent, then end the turn.
2. Check for the CLI with `orq version`. If it is missing, install it with
   `npm install -g @orq-ai/cli`. Without Node.js, use
   `curl -fsSL https://cli.orq.ai/install.sh | sh -s -- --no-modify-path --no-setup`
   (on Windows,
   `& ([scriptblock]::Create((irm https://github.com/orq-ai/orq-cli/releases/latest/download/install.ps1))) -NoModifyPath -NoSetup`).
   That installer puts the binary in `~/.orq/bin`, which is not on `PATH`, so
   call it as `~/.orq/bin/orq` for the rest of this session.
3. Run `orq connect <agent> mcp --dry-run --no-input`, with `<agent>` being
   you, and tell the user in one line which file it will change. Then run it
   without `--dry-run`. It adds the `orq-workspace` MCP server to that file as a
   URL only, with no login and no key, and prints how to sign in to it. If this
   session lists no orq skill other than this one, add `skills` to both
   commands (`orq connect <agent> skills mcp ...`).
4. Run `orq connect status <agent> mcp` and tell the user what it reports for
   their agent. In an agent shell it prints JSON: a `wired` entry (give its
   `path` and `status`, plus anything in the top-level `warnings`), or the agent
   under `unwired` or `unsupported`. CLIs before 12.25.0 use
   `orq connect --status` instead.
5. End here and hand over to the user. The new server loads only in a new
   session, so tell the user to:
   - restart the agent;
   - sign in to `orq-workspace`: in Claude Code, `/mcp`, pick `orq-workspace`
     and sign in; in Codex, `codex mcp login orq-workspace`; in Cursor, connect
     it under **Customize > MCPs**; otherwise the step `orq connect` printed.
     The sign-in uses the workspace that is active in the browser, so a user
     with several workspaces should switch to the right one on
     [my.orq.ai](https://my.orq.ai) before approving;
   - then ask you to "run the orq quickstart" again.

   Do not go on to step 4 in this session by any route, including CLI reads
   with a key from the environment.

If the install or `orq connect` fails on a permission, sandbox or network
error (Codex's default sandbox blocks both), use 3b.

### 3b. You cannot run commands

Give the user the commands from 3a to run in a terminal, or with the `!` prefix
in agents that have one (Claude Code), and read the output with them. Then hand
over as in 3a, item 5.

### 3c. No terminal at all

In a chat app without a shell (claude.ai, Claude Desktop, ChatGPT and similar),
the user adds the MCP server `https://my.orq.ai/v2/mcp` as a custom connector
and signs in with OAuth, following
[the orq MCP guide](https://docs.orq.ai/ai-studio/integrations/code-assistants/orq-mcp).
A new connector usually loads only in a new chat, so end the turn here: the
user adds the connector, signs in, opens a new chat and asks you to "run the orq
quickstart" again.

### 3d. Claude Code plugin

A Claude Code user who prefers the plugin to the CLI can run
`/plugin marketplace add orq-ai/assistant-plugins`, then
`/plugin install orq-mcp@orq-claude-plugin`. It needs no key: after a restart,
`/mcp`, pick `orq-workspace` and sign in. Do not also run `orq connect claude mcp`,
or the server is registered twice.

### 3e. API key (CI, or an agent `orq connect` does not support)

Use a key for CI and other unattended setups, and for agents outside the list
in 3a (Gemini CLI, Copilot, Windsurf and others). The server is HTTP at
`https://my.orq.ai/v2/mcp`, authenticated with
`Authorization: Bearer <ORQ_API_KEY>`. Have the user create a key in
[my.orq.ai](https://my.orq.ai) under **Settings → API Keys** and add it to their
shell profile themselves (zsh: `~/.zshrc`, bash: `~/.bashrc`):

```bash
export ORQ_API_KEY=your-key-here
```

Then add that `url` and `Authorization` header to the agent's MCP config. For CI
on an agent from 3a, the same works with its own command, for example
`claude mcp add --transport http orq-workspace https://my.orq.ai/v2/mcp --header "Authorization: Bearer ${ORQ_API_KEY}"`
or `codex mcp add orq-workspace --url https://my.orq.ai/v2/mcp --bearer-token-env-var ORQ_API_KEY`.
Per-harness instructions, including the skills:
[MANUAL_INSTALL.md](https://github.com/orq-ai/assistant-plugins/blob/main/MANUAL_INSTALL.md).

Running a registration command yourself is fine when the key is already in the
environment. Editing the shell profile is the user's job, because the edit would
contain the key.

A new environment variable or MCP server usually needs a restart of the agent
session. If it does, tell the user to restart and then ask you to "run the orq
quickstart" again. Stop here until they come back.

## 4. Verify with a real read

Call the orq.ai MCP tool `search_entities` (v3: `finder_search_entities`) with `type: "prompt"`. On `orq mcp` without legacy, which has neither, call `prompts_list` with `limit: 5`. Prompts exist in every workspace, so this read proves the connection without depending on any one feature.

- **Returns a list (even an empty one)** → connected. Go to step 5.
- **Auth error (401/403)** → if the user signed in, have them sign in to the
  server again (3a, item 5, or the connector in 3c). On `orq mcp`, have them
  run `orq auth login` in a terminal. With a key, the key is
  wrong, expired or project-scoped: send the user to
  [my.orq.ai](https://my.orq.ai) → **Settings → API Keys** for a new workspace
  key, then 3e.
- **No orq.ai MCP tools available** → step 3. If the server is registered
  but not signed in, 3a sends the user straight to the sign-in.

## 5. Workspace snapshot

Run `search_entities` (v3: `finder_search_entities`) for each type below, in
parallel if your harness allows. On `orq mcp` without legacy, call the list tool in brackets
with `limit: 5` instead. Show one short table with up to five names per type.

- `agent` (`agents_list`) <!-- requires: managed_agents.agents -->
- `deployment` (`deployments_list`) <!-- requires: managed_agents.deployments -->
- `prompt` (`prompts_list`)
- `dataset` (`datasets_list`)
- `experiment` (`experiments_list`) <!-- requires: experiments -->

Each call returns one page. When a response has `has_more: true`, write "first
page shown, more exist" for that type. Never present a page size as a total.

An empty workspace is normal for new users. Say so and move on.

## 6. Installed orq skills

List the orq skills installed in this session as a table with two columns:
**Skill** and **When to use**, the second taken from each skill's own
description. Read them from what is installed. Do not recite a list from
memory, because installs differ.

Then explain the usual loop in one or two lines, naming only the steps whose
skill is installed:

- `orq-analyze-traces` finds failure modes.
- `orq-improve-agent` fixes them.
- `orq-run-experiment` measures the fix.
- `orq-build-evaluator` adds a judge when a failure mode needs one.

Skills trigger from plain-language requests, so the user does not need to
remember their names.

## 7. Models

Calls fail until the workspace has a model provider enabled. If the user plans
to call models and is new, point them to [my.orq.ai](https://my.orq.ai) →
**Model Garden → Providers**: add a provider key, then toggle the models on.
The MCP model list (`list_models`, v3: `models_list_by_type`) shows the
catalogue, not what this workspace has enabled, so do not tell the user models
are enabled based on it. Only v3 `models_list` (hosted v3 and `orq mcp`) carries
`enabled` per row.

## 8. First task

Ask what they want to do, and hand off:

| Goal | Skill |
|---|---|
| Build an agent | `orq-build-agent` |
| Evaluate an existing agent | `orq-analyze-traces`, then `orq-build-evaluator` |
| Measure a change with an experiment | `orq-run-experiment` |
| Debug production traces | `orq-analyze-traces` |
| Improve an agent's instructions | `orq-improve-agent` |
| Generate test data | `orq-generate-synthetic-dataset` |
| Add tracing to an app | `orq-setup-observability` |
| Work from the terminal | `orq-cli` |

The orq CLI has its own login, separate from the MCP sign-in. If the user wants
to run `orq` commands, have them run `orq auth login` in a terminal (or with the
`!` prefix): it shows a link and a code, then waits for the browser approval.
After that, `orq workspace list`; with more than one workspace, have them pick
the same one as the MCP sign-in with `orq workspace use <key>`.

Close with the docs link: [docs.orq.ai](https://docs.orq.ai/docs/quick-start).

**orq tool broken, confusing or missing something?** After the task, offer to report it with the `submit_feedback` (v3: `feedback_submit`) MCP tool: [`report-a-problem.md`](../orq-shared/resources/report-a-problem.md).
