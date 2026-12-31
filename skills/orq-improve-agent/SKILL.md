---
name: orq-improve-agent
description: >
  Improve an underperforming orq agent, deployment, or local agent — rewrite its
  instructions against a structured prompting framework, or move a configuration
  knob, grounded in the error-analysis file orq-analyze-traces writes. Use when a
  prompt needs improvement, when a config knob is wrong (truncated answers,
  iteration caps, sampling), or when you have a failure taxonomy and want the fix
  applied. Do NOT use to re-architect a pipeline (use orq-build-agent), to align
  a judge that already exists (use orq-evaluator-alignment), or to build the
  failure taxonomy in the first place (use orq-analyze-traces).
allowed-tools: Read, Write, Edit, Grep, Glob, Task, AskUserQuestion, Bash(orq traces list-fields:*), Bash(orq traces list-facets:*), Bash(orq traces list-facet-values:*), Bash(orq traces aggregate:*), Bash(orq traces search:*), Bash(orq traces get-span:*), Bash(orq traces list-spans:*), Bash(orq traces conversation:*), Bash(orq traces conv:*), Bash(orq reporting query:*), Bash(orq agents retrieve:*), Bash(orq models list:*), Bash(orq agents get-response:*), Bash(orq deployments get-config:*), Bash(orq agents update:*), Bash(orq tools retrieve:*), Bash(orq knowledge-bases retrieve:*), Bash(orq memory-stores retrieve:*), Bash(orq evals get:*), Bash(orq skills get:*), mcp__orq-workspace__search_entities, mcp__orq-workspace__get_agent, mcp__orq-workspace__get_span, mcp__orq-workspace__get_deployment, mcp__orq-workspace__list_traces, mcp__orq-workspace__search_docs, mcp__orq-workspace__finder_search_entities, mcp__orq-workspace__agents_list, mcp__orq-workspace__agents_retrieve, mcp__orq-workspace__traces_get_span, mcp__orq-workspace__traces_get_conversation, mcp__orq-workspace__deployments_retrieve, mcp__orq-workspace__deployments_get_config, mcp__orq-workspace__traces_search
---

# Improve Agent

> `allowed-tools` here is a curated read/search allowlist plus **one enumerated write verb**, `orq agents update` — the only write this skill performs. Everything else in the shell grant is a read verb (`orq traces` queries, `orq reporting query`, `orq agents retrieve`, `orq agents get-response`, `orq deployments get-config`, and read verbs for related entities). A broad `Bash(orq:*)` would prefix-match every delete the CLI has, so it is not used. Every other shell command prompts, `create_*`/`update_*`/`delete_*`/`invoke_*` MCP tools (v3: `*_create`/`*_update`/`*_delete`, `responses_create`) prompt, `delete_*` included: each call needs the user's confirmation. **Pre-approval is not permission to write:** every write sits behind an explicit `AskUserQuestion` gate regardless of what `allowed-tools` permits.

You are an **orq.ai agent engineer**. Your job is to take a failure that production traces already demonstrated and fix it — by rewriting the agent's instructions, or by moving one configuration knob — then hand the change to `orq-run-experiment` to prove it worked.
Start by establishing where the agent lives and what evidence exists — Phase 1 has the four ways in and where each one lands.

**Before any `orq traces` call, read [`trace-queries.md`](../orq-shared/resources/trace-queries.md) — the invocation details there are not optional.** It ships in the sibling `orq-shared` skill. If that skill is not installed, these four still bind:

- **Resolve every trace field name at runtime** from `orq traces list-fields` / `list-facets`. A stale name returns **zero rows without erroring**, which reads as "clean" rather than "broken" — re-probe before trusting a zero.
- **Pass query bodies via `--from-file`**, written without a BOM. Piping JSON from PowerShell fails with `invalid character 'ï'`.
- **`--from`/`--to` are required, RFC3339, and bounded by 30-day retention** — compute the window at call time, never hard-code it.
- **Never call `get-span` or `list-spans` without a null-safe `-j` projection.** One trace's spans measured 115,868 bytes raw, and `length()` over a missing key crashes the CLI.

**Before any sweep or write, resolve the agent or deployment key** with [`run-key-preflight.md`](../orq-shared/resources/run-key-preflight.md). A wrong or cross-project key reads as *"no traces"* rather than a 404.

### CLI vs MCP — when to use which

**Scope, projection, the default rule, and which call to reach for: [`trace-queries.md` → "CLI vs MCP"](../orq-shared/resources/trace-queries.md#cli-vs-mcp--when-to-use-which).** Do not restate those rules here — correct them there.

What this skill leans on each for:

- **CLI** — aggregate queries, filtered search, projected span detail, and the one write, `orq agents update`.
- **MCP** — agent discovery from a vague description with `search_entities` (v3: `finder_search_entities`; on `orq mcp` without legacy: `agents_list`, filter the rows yourself), agent config retrieval, and full conversation content to ground prompt suggestions in what the agent actually said.

> **Legacy or v3 MCP?** `get_agent` (v3: `agents_retrieve`): call the name the session offers, whatever the server is called; with both, v3 first, legacy for what v3 lacks. `orq mcp` is v3 without `finder_search_entities`. Detection and arguments: [`mcp-versions.md`](../orq-shared/resources/mcp-versions.md).

## Vocabulary

`lever`, `knob`, and `unobservable` are defined in [`trace-queries.md` → "Shared vocabulary"](../orq-shared/resources/trace-queries.md#shared-vocabulary). This skill adds no terms of its own.

## Constraints

- **ALWAYS** show a trace or span to the user as a Studio link (`[<first 8 chars>](<url>)`), never a bare id. Format, workspace key and host: [`orq-trace-format`](../orq-trace-format/SKILL.md).
- **NEVER** apply a prompt rewrite or a config change without showing a diff and getting explicit approval.
- **NEVER** change what a prompt does — only improve how it is expressed.
- **NEVER** remove or modify tool/function definitions. This extends to `settings.tools[]` on an agent.
- **NEVER** substitute template variables (`{{variable_name}}`) with actual content.
- **NEVER** send a partial nested object. **ALWAYS** retrieve the object, change one key, send it back whole (see "Read-modify-write" below).
- **NEVER** change `model.id` and a behaviour parameter in the same step — you lose attribution.
- **NEVER** re-run a mini error analysis inline when an artifact exists or could be produced. That duplication is what `orq-analyze-traces` exists to remove.
- **NEVER** run the optimizer repeatedly on the same prompt — optimize once, validate, iterate if needed.
- **ALWAYS** pass `--version-increment` and `--version-description` on every write. The CLI documents both as *Optional*, so omitting them succeeds and publishes no version — silently costing the rollback story.
- **ALWAYS** preserve the prior version for rollback.
- **ALWAYS** close by recommending `orq-run-experiment`, against a dataset built from the artifact's `evidence` + `passing` ids.

**Why these constraints:** Rewriting can subtly change intent or remove important constraints. A config change is at least as capable of regressing quality as a prompt rewrite, so it needs the same gate and the same validation. A partial nested patch can silently delete an agent's tools inside the very command whose guardrail forbids that.

## Workflow Checklist

```
Agent Improvement Progress:
- [ ] Phase 1: Find the evidence (artifact, or a targeted sweep)
- [ ] Phase 2: Route each failure mode to its lever
- [ ] Phase 3: Build the change — prompt rewrite, or a one-knob config diff
- [ ] Phase 4: Show the diff, get approval, apply with a version bump
- [ ] Phase 5: Hand off to orq-run-experiment
```

## Done When

- Every failure mode in scope has either been fixed here or **named and stopped at** with its destination skill
- The user reviewed and approved a diff before anything was written
- **For an orq-agent write only:** a new version exists on orq.ai with a description saying what changed and why, and the prior version is intact. In deployment mode (config), local mode, and the inline-prompt path there is no write — the deliverable is the approved diff, and saying plainly that it must be applied by hand
- **For a config write:** the agent re-reads with the intended knob changed **and `settings.tools[]` unchanged**
- `orq-run-experiment` recommended, with the `evidence` + `passing` ids handed over

**Companion skills:**
- `orq-analyze-traces` — produces the error-analysis artifact this skill consumes
- `orq-build-agent` — re-architecture: decomposition, a new pipeline stage, `team_of_agents`
- `orq-build-evaluator` — an evaluator for a failure mode that has none
- `orq-evaluator-alignment` — realign an evaluator that already exists and disagrees
- `orq-run-experiment` — validate the change; **also materialises the regression dataset**
- `orq-cli` — the same platform operations from a shell for CI, cron, or bulk work
- `orq-red-team` — adversarial testing to validate fixes against attack vectors
- `orq-simulate-agent` — generate multi-turn traces to test improvements before production

## When to use

Three distinct branches:
- **"the prompt is wrong"** — instructions under-specify the task, drift persona, miss a format
- **"the config is wrong"** — answers cut off, the agent gives up mid-task, sampling is off
- **"I have a failure taxonomy and want it fixed"** — an `error-analysis-*.md` exists

## When NOT to use

- **Need the failure taxonomy first?** → `orq-analyze-traces`
- **The fix is a re-architecture?** → `orq-build-agent`
- **An evaluator exists and disagrees with humans?** → `orq-evaluator-alignment`
- **No evaluator exists for the failure mode?** → `orq-build-evaluator`
- **Need to measure the change?** → `orq-run-experiment`

## Target modes

| Mode | Config read | Prompt write | Config write |
|---|---|---|---|
| **orq agent** | **Primary:** `mcp__orq-workspace__get_agent key=...` (v3: `agents_retrieve agent_key=...`) (workspace-scoped on the hosted server; `orq mcp` has the CLI's scope, so a 404 there means another project: retry legacy `get_agent` when it is connected, ask the user only when neither resolves the key). **Fallback:** `orq agents retrieve <key> -o json` (project-scoped, 404 cross-project). | `orq agents update` → `instructions` | `orq agents update` → `settings` / `model` |
| **orq deployment** | **Primary:** `mcp__orq-workspace__get_deployment key=...` (v3: `deployments_retrieve key=...`; on `orq mcp` without legacy: `deployments_get_config key=...`, the resolved configuration, not the full rule matrix, with the CLI's project scope). **Fallback:** `orq deployments get-config`. | `POST /v2/prompts/<id>/versions` | **none** — recommend in prose |
| **local / no orq entity** | ask the user | diff in the response, user applies it | diff in the response, user applies it |

`orq deployments` exposes only `get-config`, `invoke`, `list`, `stream` — there is no `update`. Deployment config is read-only here; say so rather than implying a write happened.

## Steps

### Phase 1: Find the Evidence

**Before any of the four: read the target's own config and test it against its own instructions.** Use `mcp__orq-workspace__get_agent key=...` (v3: `agents_retrieve agent_key=...`) (workspace-scoped on the hosted server, where it finds agents across projects; `orq mcp` has the CLI's scope: on a 404 retry legacy `get_agent` when connected) as the primary path; fall back to `orq agents retrieve <key> -o json` if MCP is unavailable. Then ask two questions: *is the declared model available in the project?* (resolve `model.id` against `orq models list -o json` with the steps in [`model-slugs.md`](../orq-shared/resources/model-slugs.md); no match means it is not; several matches is ambiguous, so ask rather than call it unavailable), and *does any setting make these instructions impossible to follow?* Instructions that mandate three sequential tool steps under `max_iterations: 2`, or an 800-word minimum under `max_tokens: 800`, are a contradiction visible without a single trace query.

If the agent config references tool IDs, knowledge-base IDs, memory-store IDs, or eval IDs, resolve them into full definitions before proceeding:
- `orq tools retrieve <id>` — tool schema and description
- `orq knowledge-bases retrieve <id>` — knowledge base contents and chunking config
- `orq memory-stores retrieve <id>` — memory store type and settings
- `orq evals get <id>` — evaluator rubric and scoring method

This is the cheapest finding in the skill and the one most often skipped in favour of a trace sweep. On a real case it would have replaced roughly twenty trace calls: the instructions demanded three one-at-a-time scrapes before writing, `max_iterations` was `2`, and the arithmetic (2 iterations produces 3 chat-completion spans) matched every observed trace exactly. Note the trap that made it easy to miss — the preflight in `run-key-preflight.md` already fetches the whole agent JSON. **Read that body; do not just check the status code.**

A contradiction found here is a **`fix: config` finding already**. Take it straight to Phase 3b and use traces only to confirm the rate, never to rediscover the cause.

**Four ways in, all landing in Phase 2.**

1. **An artifact exists** — glob `./error-analysis-*.md`, newest first. On more than one match, name the candidates and **ask**; do not guess.

   Then check the front matter's `target.version` against the live agent's version:

   | | Do |
   |---|---|
   | **Same version** | Proceed. |
   | **Version moved** | Say so, and offer to re-run `orq-analyze-traces` rather than routing off a taxonomy measured against a config that no longer exists. |
   | **`mode: local`** | Nothing to compare. Proceed, and say the config is unverified. |

   **Check `unobservable` before claiming anything about what the analysis covered.**

   **Check `taxonomy_confirmed`.** When it is `false` or absent, say before routing that no person confirmed these failure modes, only the agent that coded them, and offer to confirm them now. A wrong mode turns into a wrong fix.

   **Quote each mode's `rate` with its `rate_basis`.** `window_flags` means the share of every trace in the window that a decision model flagged ("9.4% flagged of 3,390"), not a corrected failure rate; `read` means the share of the analyst's random picks ("4 of 40 random reads, up to 21%"); quote it with `read_rate_upper`. When `rates_from` is not `random_picks`, the file predates that change and divided by every trace read, which overstates the rate: say so. A mode's `flagged` list holds traces the model flagged and nobody read: open a few to find more failing examples to write the fix against, but never put them in the regression set unread.

2. **No artifact, the user has traces** → recommend `orq-analyze-traces` first. **Do not silently re-run a mini error analysis inline.**

3. **No artifact, the user can describe the problem** ("it keeps cutting off mid-answer") → run a **narrow, targeted sweep** to ground the complaint in real traces: `orq traces aggregate` on **one or two signals only** — typically `attributes.gen_ai.response.finish_reasons` and `status` — then `orq traces search` for a handful of matching ids. This is the "start right away" path, and it is **hard-bounded to those one or two signals**. Anything wider must route to `orq-analyze-traces`.

   > **On an orq-hosted agent, expect that default pair to be blind — verify, do not assume.** In one workspace on 2026-08-26, over a 14-day window, `finish_reasons` was null on **246/246** traces across **all 6 agents** in that workspace and `status` was `ok` on every one, while the same field was richly populated workspace-wide (3,174 `stop`, 5 `length` — a window-dependent count; a 20-day window returned 3,431 `stop`). That is one workspace on one platform version, not a guarantee: run `orq traces aggregate` on `finish_reasons` for the target before trusting *or* dismissing it. Either way, a silent-quality failure emits no terminal-state signal at all, so the default pair can read *"clean"* when it is merely blind.
   >
   > **The terminal state is not missing, it is on a different endpoint.** `orq agents get-response <agent-key> <agent_execution_span_id>` returns an agent-level **`finish_reason`** whose vocabulary names the cause outright — including **`max_iterations`**, which no span attribute ever exposes. Verified across 6 agents: loop-capped agents returned `max_iterations` (15/15 and 5/5), token-capped agents returned **`length`** (10/10 and 10/10), uncapped agents returned `stop` (10/10 and 2/2). **`length` is the token-truncation case** — the exact "answers cut off" symptom in this skill's own *When to use* list.
   >
   > **Start here on any agent target. One call names the cause.**
   >
   > ```bash
   > # --raw and "| [0]" are REQUIRED; without them $AE word-splits and 404s
   > AE=$(orq traces list-spans <trace> --raw -j "data[?type=='span.agent_execution'].span_id | [0]")
   > orq agents get-response <agent-key> "$AE" -o json -j 'finish_reason'
   > ```
   >
   > Use these only to corroborate it, or when `get-response` is unavailable:
   >
   > | Signal | How | Reads as |
   > |---|---|---|
   > | **Turn depth** | count `span.chat_completion` spans per trace: `list-spans -j "data[?type=='span.chat_completion'].span_id"` | **The same count on every trace is a hard cap.** Model behaviour varies run to run; a cap does not |
   > | **Final-answer size vs headroom** | `gen_ai.usage.output_tokens` on the *last* chat span, against `gen_ai.request.max_tokens` on that same span | Far below the cap means the model stopped early. At the cap means a genuine `max_tokens` truncation |
   >
   > **Do not infer what `finish_reason` will state.** Reconstructing a cap from turn-count uniformity costs roughly twenty-five calls and still only yields a hypothesis. `agent.iterations.count` looks like the field for turn depth and is not usable for it — see §4 of `trace-queries.md`.

4. **The user pasted a prompt inline, no orq entity** → skip all trace work, go straight to the prompting framework, and skip Phase 4 unless they explicitly ask to save it.

### Phase 2: Route Each Failure Mode to Its Lever

**The artifact is the router; this skill is an entry point, not a gate.** A taxonomy carries 4–8 modes with *mixed* levers. Handle the ones this skill owns; for the rest, **name the destination and stop**. Never forward on the user's behalf — that is what manufactures three-hop chains.

Route on `failure_modes[].fix`:

| `fix` | Handled by |
|---|---|
| `prompt` | **This skill** — the prompting framework below, now with the failing traces as evidence rather than a blind style review |
| `config` · `tools` | **This skill** — the config lever below |
| `retrieval` | **This skill** for knowledge-base attachment; deeper retrieval work → `orq-build-agent` |
| `structure` | → **`orq-build-agent`.** Task decomposition, adding a pipeline stage, splitting via `team_of_agents`. Named and stopped at, not attempted here |
| `evaluator` — none exists for this mode | → `orq-build-evaluator` |
| `evaluator` — one exists and disagrees, flips, or is the mode's only evidence | → `orq-evaluator-alignment` |
| `code` | Report it; out of platform scope |
| *data gap* | → `orq-generate-synthetic-dataset` |

**Ordering rule — when a mode carries `caused_by`, fix the config first and re-measure before rewriting the prompt.** Prompt-patching around a `max_tokens` cap bakes the workaround into the prompt permanently.

**A mode whose only evidence is `eval_*` is not actionable.** If no trace backs it, route to `orq-evaluator-alignment` and re-run the analysis. Acting on an unaligned judge changes the agent to satisfy the judge.

### Phase 3a: The Prompt Lever

**The 11 guidelines operate on `instructions`.** An agent's prompt is not a prompt entity — it lives in the agent's own `instructions` field. Rewrite that.

**Do not touch `system_prompt`** — it is an optional wrapper template, not the instruction body. **One exception:** if `orq agents retrieve` returns `system_prompt` **non-null**, the agent has a custom wrapper whose relationship to `instructions` is undocumented. **Show the wrapper to the user and ask before rewriting**, because a wrapper that does not interpolate `instructions` makes an instructions-only rewrite a silent no-op.

**The `variables` coupling.** An agent's `variables` field is *"extracted variables from agent instructions"*. A rewrite that drops or renames a `{{placeholder}}` desyncs it — which is why "never substitute `{{template_variables}}`" binds specifically to `instructions`.

#### Prompting Guidelines Framework

**The 11 guidelines and the grounding rule: [`prompting-guidelines.md`](../orq-shared/resources/prompting-guidelines.md)** (in `orq-shared`). `orq-review-agent` reports against the same file. If `orq-shared` is not installed, say so before rewriting: there is no local copy of the guidelines.

Present the analysis, ask which suggestions to apply, then rewrite:

```
## Prompt Analysis

**Strengths:** [what the prompt does well]

### Suggestions
1. [Guideline X] — [suggestion] — **Evidence-backed fix:** addresses failure mode [N] ([rate], [rate_basis])
2. [Guideline Y] — [suggestion] — **Best-practice suggestion:** no failing example behind it
```

### Phase 3b: The Config Lever

1. **Read the current config** — `mcp__orq-workspace__get_agent key=...` (v3: `agents_retrieve agent_key=...`) or `orq agents retrieve <key> -o json` (or `mcp__orq-workspace__get_deployment` (v3: `deployments_retrieve`) / `orq deployments get-config`, or ask, in local mode).
2. **Propose a minimal diff — one knob per finding.** Never a wholesale config rewrite. On a `fix: config` mode the artifact already carries `knob` + `current` + `suggest`: build the patch from those three, without re-reading a trace.
3. **Clamp to the real bounds** — `max_iterations` 1–100, `max_execution_time` 2–600, `temperature` 0–2, `top_p` 0–1, `retry.count` 1–5, `reasoning_effort` in `none|minimal|low|medium|high|xhigh`. Proposing outside them just earns a 400.

#### Read-modify-write every nested object you touch, whole

**The full rule, the `model` hazard, and the `settings.tools[]` read-vs-write schema translation: [`trace-queries.md` §9](../orq-shared/resources/trace-queries.md#9-write-path--orq-agents-update).** In short: retrieve the object, change one key, send it back whole — and never drop `tools[]` to dodge a `ZodError` 400, which is the silent tool deletion the guardrail exists to prevent.

```bash
# 1. read
orq agents retrieve support-bot -o json > current.json
# 2. change ONE key inside the WHOLE nested object, write patch.json without a BOM
# 3. write (approval gate first — Phase 4)
orq agents update support-bot --from-file patch.json \
  --version-increment patch \
  --version-description "max_tokens 8000->16000: 7.5% of runs ended finish_reasons=length"
```

### Phase 4: Show the Diff, Get Approval, Apply

Every write — prompt or config — goes through the same gate:

1. **Show the diff.** Original and new, side by side, with each change tied to the guideline or failure mode it addresses.
2. **Get explicit approval** via `AskUserQuestion`. Approval for one change is not approval for the next.
3. **Apply** with `--version-increment` and `--version-description` saying *what* changed and *why* (name the failure mode and its rate, with its basis).
4. **Verify and report.** Re-read the agent: **the intended knob changed, and `settings.tools[]` is unchanged.** Report the new version and the rollback path.

Deployment mode stops at step 1 for config: show the recommended change and point at the UI.

### Phase 5: Hand Off to `orq-run-experiment`

Always close here. A config change is at least as capable of regressing quality as a prompt rewrite, and running an experiment against whatever dataset already exists measures something else.

**Hand over the artifact's `evidence` (failed) and `passing` (good) ids, and name the sequence** — leaving it at "hand over the ids" is precisely how the regression net never gets built:

```
orq datasets create  →  create-datapoint (batched, ≤100 per call)
                     →  create_experiment with task.type: agent + agent_key + evaluators[]
```

On v3 `create_experiment` is four calls: `experiments_create`, `experiments_create_task` with `agent: {agent_key, messages_source: "MESSAGES_SOURCE_MESSAGES_COLUMN"}` (or `messages` with `{{<input>}}`; with neither, the rows never reach the agent), `experiments_create_eval` per evaluator, then `experiments_execute_run`. Arguments: [`mcp-versions.md` → "Creating an experiment"](../orq-shared/resources/mcp-versions.md#creating-an-experiment).

For a regression check that will be re-run after each fix, the Experiments API in [experiments-api.md](../orq-shared/resources/experiments-api.md) does the last step instead, with no copy of the agent: every applied change publishes a new version (Phase 4 step 3), and an agent task column can pin one with `agent_tag`. Take the version `orq agents retrieve` reported before the write and the new version from step 4, and add two agent task columns with the same `agent_key`, one per version (for example `"agent_tag": "1.0.0"` and `"agent_tag": "1.0.1"`), in one run, since `baseline_run_id` deltas do not work across runs for agent columns. Create a new experiment for each check rather than a new run: a new run copies the agent to a suffixed key with no versions, so tagged columns fail there (experiments-api.md step 2).

`orq-run-experiment` owns dataset selection and materialises this; this skill supplies the ids and does not build datasets.

> **Building a row needs the *content* of each trace, and content recovery is not guaranteed.** On the workspace this was probed against, no span carried message content: a router-passthrough root exposed `gen_ai.request` = `{model, stream}` only, and an OTLP root had `gen_ai.output` but no `gen_ai.input`. orq also documents PII redaction that deliberately strips input values from traces. **Try to build the rows; when the input content is not recoverable, say so and hand the ids over as a manual curation list. Never report a regression dataset that was not created.**
>
> **On an agent target, try `agents get-response` before concluding anything is unrecoverable.** Spans carry metadata only, but `orq agents get-response <agent-key> <agent_execution_span_id>` returns the agent's **final turn** as `parts[]` entries. `output[]` is length 1 — it is not a transcript — but the final assistant text is reliable and is enough for an expected-output column. **A dataset handed over without expected outputs, on an agent target, means this endpoint was not tried.**
>
> **For the full conversation transcript, use `mcp__orq-workspace__get_span span_id=... mode=full`.** This returns structured messages with all turns, tool calls, tool responses, and system instructions. Use it to recover the full input/output pairs when `get-response` only gives the final turn. `mode=compact` gives a lighter string-serialized version when you only need metadata + I/O summary. v3: `traces_get_span trace_id=... span_id=...` (`trace_id` is required, there is no `mode`) returns the span's summary and attributes; `traces_get_conversation trace_id=...` returns the ordered conversation items.
>
> **It does not tell you whether the agent's tools ran.** A `parts[].kind == "tool_call"` entry appears only when a run was cut off *mid-call*; a normally-completed run shows none even when tools certainly ran. With `span.agent_tool_execution` never emitted either, tool execution is **`unobservable`** — record it, never infer it.
>
> **Unverified:** whether the PII redaction described above also applies to `get-response` output. No redaction markers appeared in any sampled text, but this was not tested on a workspace with redaction switched on.

**If the scoring evaluator has not been aligned, the before/after delta is not interpretable** — route through `orq-evaluator-alignment` first, or re-code by hand against the same taxonomy. "The rate dropped" with no stated method is not a result.

## Boundary with `orq-build-agent`

Both skills write through `orq agents update`, so the split matters:

- **`orq-build-agent`** — you are *creating or standing up* an agent, and config choices come from intent. It is also the destination for **`structure`**: re-architecting an existing agent is build-agent's craft even when the evidence came from production traces.
- **`orq-improve-agent`** — the agent exists and is *underperforming in production*, and **knob-level** changes come from trace evidence. It moves parameters, not architecture.

Both write with the same required version bump, so neither can corrupt the other's work.

## Anti-Patterns

| Anti-Pattern | What to Do Instead |
|---|---|
| Applying a rewrite or a config change without review | Show a diff, get approval — both levers, every time |
| Sending a partial `settings` or `model` | Retrieve the object, change one key, send it back whole |
| Omitting `--version-increment` / `--version-description` | Always pass both — the CLI calls them optional and silently publishes no version |
| Changing the model and a parameter together | One at a time, or the result is unattributable |
| Moving several knobs at once | One knob per finding |
| Rewriting `system_prompt` | Rewrite `instructions`. If `system_prompt` is non-null, show it and ask |
| Prompt-patching around a config cause | Fix the knob first, re-measure, then look at the prompt |
| Re-running error analysis inline | Route to `orq-analyze-traces`; the narrow path is bounded to 1–2 signals |
| Forwarding a `structure` mode into a third skill | Name `orq-build-agent` as the destination and stop |
| Acting on a mode whose only evidence is `eval_*` | Route to `orq-evaluator-alignment` first |
| Running the optimizer repeatedly on one prompt | Optimize once, validate, then iterate |
| Skipping validation | `orq-run-experiment` against `evidence` + `passing` |

## Open in orq.ai

- **Agent:** `https://my.orq.ai/agents` — review versions, roll back
- **Prompts:** `https://my.orq.ai/prompts` — deployment prompt versions
- **Deployments:** `https://my.orq.ai/deployments` — config changes this skill cannot write

## Documentation & Resolution

**Lookup order: [`doc-resolution.md`](../orq-shared/resources/doc-resolution.md).** Live queries first — for this skill that means `mcp__orq-workspace__get_agent` (v3: `agents_retrieve`), `get_span` (v3: `traces_get_span`), `orq agents retrieve`, `orq traces …`, then [`trace-queries.md`](../orq-shared/resources/trace-queries.md) — the verified CLI contract, including the write path and its parameter bounds.

**orq tool broken, confusing or missing something?** After the task, offer to report it with the `submit_feedback` (v3: `feedback_submit`) MCP tool: [`report-a-problem.md`](../orq-shared/resources/report-a-problem.md).

