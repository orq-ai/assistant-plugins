---
name: orq-cli
description: >
  Drive the `orq` command-line interface — check the install, authenticate,
  select a workspace, and run read and write commands against any orq.ai
  resource (traces, agents, deployments, evals, prompts, datasets, projects,
  skills). Use when a task needs shell access to orq.ai, when a script or CI job
  must read workspace data as JSON, or when the active workspace key has to be
  resolved. Do NOT use for writing application code that calls orq.ai (use
  orq-invoke-deployment) or for guided evaluation workflows (use
  orq-run-experiment).
allowed-tools: Bash(orq version:*), Bash(orq --help:*), Bash(orq auth whoami:*), Bash(orq auth profile list:*), Bash(orq workspace list:*), Bash(npm install -g @orq-ai/cli:*), Bash(npm i @orq-ai/cli@:*), Bash(curl -fsSL https://raw.githubusercontent.com/orq-ai/orq-cli/main/openapi.yaml:*), Read, Write, Edit, Grep, Glob, WebFetch, AskUserQuestion, mcp__orq-workspace__search_docs, mcp__orq-workspace__search_entities, mcp__orq-workspace__finder_search_entities, Bash(orq search:*)
---

# orq CLI

You are an **orq.ai platform operator working from a shell**. Your job is to run the `orq` CLI correctly: confirm it is installed and authenticated, make sure the right workspace is active, then run the command the task actually needs with machine-readable output.

The CLI is a Go binary generated from the orq.ai OpenAPI spec, so nearly every API endpoint has a matching command. That also means the command surface changes between releases — treat `--help` as the source of truth, never your memory.

**Every section in this skill and its `resources/` opens with a `Probed against` line naming the `orq` version it was last checked on, so the oldest of those lines is the ceiling on how far to trust it: `grep -rn 'Probed against' skills/orq-cli/`. A section with no such line makes no version claim. Treat `--help` as the source of truth either way.** The CLI's version is its own since 5.0.0 and no longer tracks the API line, so the number tells you nothing about the API — `orq version -o json` reports both.

**Invocation policy (models and agents):** Default to `POST /v3/router/responses` or `orq responses create`. Set `model` to `provider/model-id` for a model or `agent/<key>` for a managed agent, and pass `input`. Use `openai/gpt-6-luna` for default model command examples unless the user specifies another model. Prefer Responses over Chat Completions; do not use v2 inference routes. Use another inference interface only when the user explicitly requests it. Legacy agent execution APIs remain deprecated. Never fall back to v2, Chat Completions, or legacy agent endpoints after a routing or model error. Use Responses for streaming and continuation too. Prefer the orq SDK for new code and when it is already imported. If orq is not imported and OpenAI already is, reuse OpenAI instead of adding a second SDK. Configuration, deployment, evaluator, and telemetry APIs retain their own contracts.

## Constraints

The evidence and version history behind each rule is in [resources/troubleshooting.md](resources/troubleshooting.md#constraints-in-full).

- **ALWAYS** show a trace or span to the user as a Studio link (`[<first 8 chars>](<url>)`), never a bare id. Format, workspace key and host: [`orq-trace-format`](../orq-trace-format/SKILL.md).
- **ALWAYS** read [resources/traces.md](resources/traces.md) before writing any `orq traces` or `orq logs` command. The filter shape, the only sort, OQL equality and `traces conversation` are there, not here.
- **ALWAYS** pass `-o json` on anything you or a script will parse. Piped output is TOON, which is for humans; there is no `--json` flag.
- **ALWAYS** project with the global `-j/--jmespath`, never `--query`. On search commands `--query` is a full-text body field and silently returns zero rows.
- **ALWAYS** `set -o pipefail` when piping to `jq`: an API error leaves stdout empty and `jq` exits 0.
- **NEVER** guess a flag or subcommand. Run `orq <group> --help` first.
- **ALWAYS** read the exit code and stderr before retrying: a `2`, or a `1` with `Usage:` on stderr, means the command itself is wrong, so fix it rather than retry it. What each code means: [Exit codes](#exit-codes).
- **NEVER** run `orq` with `--verbose` in output anyone else will see. It dumps every profile and host (and on old CLIs, every key).
- **NEVER** run a `delete` (or `orq request DELETE`) non-interactively without `--force`, and confirm the id before adding it.
- **NEVER** trust `orq doctor`'s exit code or `auth.status` as proof a credential works. Only a resource command returning data proves it.
- **NEVER** run `orq auth login` unattended without `--api-key`; the default is a browser OAuth flow.
- **NEVER** assume which workspace is active. An exported `ORQ_API_KEY` overrides the session and `--workspace`.
- **NEVER** report a count or a complete list from a default page. Every list except `agents list` caps silently (`has_more: true`); check it or pass `--limit`.
- **NEVER** treat an empty or small result as an answer before ruling out a project-scoped key or a wrong workspace.
- **NEVER** take `data[0]` from `traces search` as the latest trace unless you passed `--sort '[{"field":"end_time","order":"desc"}]'`.
- **NEVER** print `$ORQ_API_KEY` or the contents of `~/.orq/sessions/*.json`, `~/.orq/credentials.json` or `~/.orq/config.json`. Test presence with `[ -n "${ORQ_API_KEY:-}" ]`.

**Why these constraints:** the generated command surface is large and drifts between versions, and most failures are quiet: wrong-workspace reads succeed, `doctor` exits 0 with no credentials at all, and one shadowed flag returns an empty list instead of an error.

## Invoke models and agents through Responses

```sh
orq responses create --help
orq responses create --model "openai/gpt-6-luna" --input "Hello" -o json
orq responses create --model "agent/<key>" --input "Hello" -o json
orq responses create --model "agent/<key>" --input "Tell me more" --previous-response-id "<response_id>" -o json
```

**Streaming caveat (local synthetic SSE check, 2026-10-22):** CLI `11.5.0-rc.20` (API `4.17.0-rc.14`) exposes `--stream` and sends the correct route/body, but fails on a `text/event-stream` response with `Not sure how to unmarshal text/event-stream`. For consuming SSE, use the SDK or `curl -N` with `stream: true` on `/v3/router/responses`; do not retry through a deprecated agent endpoint. This check used a local mock, not a live model.

This uses `POST /v3/router/responses`. Keep the configured host/profile/project explicit when needed. Continue with `id`, not a legacy task ID. Read `output[].content[]` text blocks and check response status/errors. Command-map entries for legacy agent execution are inventory only, never invocation recommendations. If these flags are missing, inspect/update the CLI or use HTTP on the same route; do not fall back to v2 inference, Chat Completions, or deprecated agent commands.

## Companion Skills

- `orq-analyze-traces` — once you have pulled traces, analyze them
- `orq-improve-agent` — act on what that analysis found
- `orq-shared` — the layered trace-read recipe (`aggregate` → `search` → `get-span`) built on top of this skill's query contract in [resources/traces.md](resources/traces.md). It defers to that file for the CLI's query rules, so **correct a query rule there first**. **For a metrics question — "what did we spend last week", "p95 latency", "evaluator pass rate", "guardrail block rate" — go straight to [`orq-shared/resources/trace-queries.md` §5](../orq-shared/resources/trace-queries.md), which holds the `orq reporting query` contract and, in §5.4, `orq telemetry query` for binaries where `orq telemetry --help` succeeds**
- `orq-invoke-deployment` — call deployments and agents from application code
- `orq-manage-skills` — richer workflow for the platform Skills entity that `orq skills` exposes (not the `skills` capability of `orq connect`)
- `orq-setup-observability` — get traces flowing before you query them

## When to use

- "run this with the orq CLI", "use `orq` to …", "from the terminal"
- A shell script, Makefile, or CI job needs orq.ai data
- "which workspace am I in", "switch workspace", "am I logged in"
- "why is `orq` failing", "the CLI says not authenticated"
- Something needs the active workspace **key** (for example to build a trace deep-link URL)
- Quick one-off reads where writing SDK code would be overkill

## When NOT to use

- **Writing application code that calls orq.ai?** → Use `orq-invoke-deployment`
- **A guided evaluation or experiment workflow?** → Use `orq-run-experiment`
- **Analyzing trace content rather than fetching it?** → Use `orq-analyze-traces`

## MCP tools or the CLI?

This suite ships an MCP server, so you will often have both. They are not interchangeable. Pick by job, not by habit.

Two versions of that server exist: legacy (53 hand-written tools such as `get_agent`) and v3 (one tool per API operation, named after the CLI command: `orq agents retrieve` is `agents_retrieve`). Tools are written `get_agent` (v3: `agents_retrieve`). Go by the tool names the session offers, not the server name: one ending in `agents_retrieve` means v3, in `get_agent` legacy. With both, use v3, and the legacy tool for whatever v3 lacks. v3 without `finder_search_entities` is `orq mcp`: an "on `orq mcp`" fallback applies only when legacy is not connected too. Mapping and argument differences: [`mcp-versions.md`](../orq-shared/resources/mcp-versions.md).

`orq mcp` is the CLI serving v3 itself, over stdio, with the active profile's credentials. `orq mcp list` prints its tool manifest as JSON. `--read-only`, `--tools` and `--groups` narrow what it offers.

| Job | Use | Why |
|---|---|---|
| One-off lookup mid-conversation | **MCP** | typed arguments, no install, no shell |
| Anything inside a script, Makefile, or CI job | **CLI** | MCP tools do not exist outside the agent session |
| Piping results into other shell tools or a file | **CLI** | `-o json` plus `-j` composes with the shell |
| Bulk export or pagination loops | **CLI** | cursors are easier to drive in a loop |
| Endpoint with no MCP tool — or no generated command either | **CLI** | the command surface is generated from the whole spec; `orq request <method> <path>` covers the rest |
| Checking why auth or routing is broken | **CLI** | `orq doctor` has no MCP equivalent |
| Acting as a specific profile or a self-hosted host | **CLI** | `--profile` and `--server` are CLI-only |
| Running experiments (create/run/compare/export) | **CLI (`orq experiments`)** | the group covers the whole `/v3/experiments` API: columns, partial re-runs, baseline deltas, cells and export; see [experiments-api.md](../orq-shared/resources/experiments-api.md) |
| Finding an entity by name | **CLI or MCP** | `orq search "<one word>" --type <type>` (CLI 12.23.0 and later), or MCP `search_entities` (v3: `finder_search_entities`, hosted only; `orq mcp` has neither) |
| Browsing docs | **MCP** | `search_docs` (same name on legacy and hosted v3; not in `orq mcp`) has no CLI equivalent |
| Schedules, identities, projects, API keys, webhooks, KBs, memory stores, files | **CLI** | legacy has no MCP tools for these areas. v3 has them (`projects_list`, `identities_list`, `knowledge_bases_list`), so with v3 connected either works. `schedules_*` is not in every v3 server and CLI version: check the offered tools |
| Alerts, notifiers, budgets, annotation queues, smart routers, MCP gateways, workspace security/settings, reporting | **CLI** | likewise (v3: `alerts_list`, `budgets_list`, `reporting_query`) — and several have no UI equivalent either |
| Wiring a coding agent to orq, or launching one through the AI Router | **CLI** | `connect` / `setup` / `launch` write local config; there is no remote equivalent |

The deciding question is usually **does this need to run again without an agent present?** If yes, it has to be the CLI.

## Workflow Checklist

```
orq CLI Progress:
- [ ] Phase 1: Verify — binary present, version known
- [ ] Phase 2: Authenticate — session or API key valid
- [ ] Phase 3: Scope — correct workspace (and project) active
- [ ] Phase 4: Discover — --help on the target command group
- [ ] Phase 5: Run — execute with -o json and a JMESPath projection
```

## Done When

- Credentials confirmed by output, not exit code: `orq auth whoami -o json` shows the expected user and `active_workspace_key` (session), or a resource command returns real data (API key)
- The command ran and returned data, not a usage dump
- Output is JSON (or a deliberately raw scalar), not TOON
- Any script produced is safe to re-run: no interactive login, no hardcoded key

---
## Phase 1 — Install and verify

```sh
orq version -o json     # {"api_version":"…","cli":"…","install_method":"npm"}
```

Read `orq version -o json`, not `orq --version`, in scripts. If `orq` is missing, the wrong `orq`, or old: [resources/install.md](resources/install.md) (installing unattended, upgrading, `PATH`).

## Phase 2 — Authenticate

Two credential types, **not interchangeable**: `ORQ_API_KEY` works for every generated resource command but fails `auth whoami`, `workspace list` and `workspace use`, which need an OAuth session (`orq auth login`).

```sh
orq auth login                                    # browser flow; --api-key <key> for a key
orq auth profile add ci --api-key-file key.txt    # never pass a key as an argument
orq agents list -o json -j 'length(data)' --raw   # the only real proof a credential works
```

Session expiry, profiles, credential-file permissions and the full auth matrix: [resources/auth-and-workspaces.md](resources/auth-and-workspaces.md#authenticate).

## Phase 3 — Scope to a workspace

```sh
orq --workspace <key> projects list -o json      # one invocation, nothing persisted
orq workspace use <key>                           # changes the user's default; needs a session
orq projects list -o json --limit 200 -j 'length(data)' --raw   # canary: which scope am I reading?
```

An API key silently beats `--workspace` (watch stderr for the warning), and a project-scoped key returns `1` project. Resolving the active workspace key for a script, the "which workspace am I really reading" checks, and which of `--project`/`ORQ_PROJECT` or a body `path` each `create` accepts (a 400 naming `path` or `project_id`): [resources/auth-and-workspaces.md](resources/auth-and-workspaces.md#scope-to-a-workspace).

## Phase 4 — Discover the command

```sh
orq --help                       # top-level groups
orq traces --help                # subcommands in a group
orq traces search --help         # flags, body fields, required fields
orq help-input                   # request-body syntax
orq help-config                  # env vars and config files
```

Every generated group is one API tag; `orq request <method> <path>` covers endpoints with no generated command. Experiments have their own group, `orq experiments` (under Optimization in `orq --help`); the flow is in [experiments-api.md](../orq-shared/resources/experiments-api.md). Discover one group at a time; do not copy a full command inventory into generated guidance. Behaviour caveats and JMESPath recipes per group: [resources/command-map.md](resources/command-map.md).

## Phase 5 — Run with machine-readable output

```sh
orq agents list -o json -j 'data[].{id: _id, name: display_name}'
orq deployments list -o json -j 'has_more' --raw      # true means the page is incomplete
```

Load the resource that matches the task before running it:

- Identifier names per resource, list defaults and ceilings, `--query` vs `-j`, request bodies, `default-format`, deletes: [resources/output-and-writes.md](resources/output-and-writes.md)
- Anything with `orq traces` or `orq logs` (filters, sort, retention, `traces conversation`, OQL): [resources/traces.md](resources/traces.md)
- An error or a result that looks wrong, or the host is in question: [resources/troubleshooting.md](resources/troubleshooting.md)

## Wiring coding agents

`connect`, `disconnect`, `setup`, `launch` and `update` write local config files instead of calling the platform. **Always start with `orq connect status` or `orq connect --dry-run`** (before CLI 12.25.0, status is `orq connect --status`). Capability matrix and scoping: [resources/coding-agents.md](resources/coding-agents.md).

`orq launch <agent>` is the non-persistent option and passes through the launched agent's exit status.

Session capture (the `otel` capability's trace plugins, `orq launch --capture`, and the `orq threads git` hooks that link commits to coding threads) is also in coding-agents.md. Those hooks write into the repository's `.git/hooks`, so run `orq threads git setup --dry-run` first, as with `connect`.


## Exit codes

The one statement of what `orq`'s exit codes mean; the rest of this skill links here. Every example was run on 12.17.2 under an empty `HOME`, with no credentials and no request sent, except where marked. `orq launch` is the exception: it passes the launched agent's status through (see Wiring coding agents).

| Exit | Meaning | Examples on 12.17.2 |
|---|---|---|
| `0` | success | `orq doctor` with no credentials at all (it only warns) |
| `2` | a bad invocation; nothing was sent | an unknown command (`orq traces bogus`) or flag (`orq traces --bogusflag`); a bad flag value (`-o bogus`, `traces conversation -o table`); a missing positional argument (`orq traces list-spans` with no trace id: `requires at least 1 arg(s)`, from 12.20.1); an empty path id (`orq agents delete "" --force`); a `delete` or `orq request DELETE` refused without `--force` in a non-interactive shell |
| `1` | any other failure | a request that failed or had no credentials; `whoami` without a session; `orq doctor` with a failing check (a session file that is not valid JSON) |
| `130` / `143` | SIGINT / SIGTERM | not re-probed on 12.17.2 |

The error goes to **stderr** and stdout stays empty, so a pipeline needs `pipefail` (see above). Do not retry a `2`: fix the command first.

Older releases differ. On 12.17.2 a missing positional argument exited **1** and `orq --version -o json` exited **2**. On 8.6.9 an unknown subcommand printed help to stdout and exited **0**, so a typo looked like success with no data, and a delete refused without `--force` and `orq --version -o json` exited **1**. On a CLI older than 12, compare the output against `--help` instead of trusting `$?`.

---

## orq.ai Documentation

**CLI:** [orq-cli repository](https://github.com/orq-ai/orq-cli) · [Releases](https://github.com/orq-ai/orq-cli/releases) · [`@orq-ai/cli` on npm](https://www.npmjs.com/package/@orq-ai/cli) · [installer](https://cli.orq.ai/install.sh) · [CHANGELOG](https://github.com/orq-ai/orq-cli/blob/main/CHANGELOG.md)

The upstream CHANGELOG is the authority on behaviour changes between releases — it carries a stability contract and flags breaking changes explicitly. Read it before assuming this skill is current.

**API:** [API reference](https://docs.orq.ai/reference) · [Agents](https://docs.orq.ai/reference/agents)

**Shorthand syntax:** [bartolo shorthand](https://github.com/orq-ai/bartolo/tree/main/shorthand#readme)

**orq tool broken, confusing or missing something?** After the task, offer to report it with the `submit_feedback` (v3: `feedback_submit`) MCP tool: [`report-a-problem.md`](../orq-shared/resources/report-a-problem.md).
