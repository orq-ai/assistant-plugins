---
name: orq-analyze-traces
description: >
  Analyze a live agent, deployment, or local agent from its production traces —
  relay its configuration and terminal states, then build a failure taxonomy by
  open coding and axial coding, and write it to an error-analysis file other
  skills read. Use when debugging agent or pipeline quality, when you have traces
  and no idea where to start, or before building any evaluator — error analysis
  comes first. Do NOT use when the failure modes are already identified and you
  need evaluators (use orq-build-evaluator), datasets
  (use orq-generate-synthetic-dataset), a fix applied (use orq-improve-agent), or
  a setup health check that reads no conversations (use orq-review-agent).
allowed-tools: Read, Write, Edit, Grep, Glob, Task, AskUserQuestion, Bash(orq traces list-fields:*), Bash(orq traces list-facets:*), Bash(orq traces list-facet-values:*), Bash(orq traces aggregate:*), Bash(orq traces search:*), Bash(orq traces get-span:*), Bash(orq traces list-spans:*), Bash(orq traces conversation:*), Bash(orq traces conv:*), Bash(orq reporting query:*), Bash(orq agents retrieve:*), Bash(orq agents get-response:*), Bash(orq deployments get-config:*), Bash(orq tools retrieve:*), Bash(orq knowledge-bases retrieve:*), Bash(orq memory-stores retrieve:*), Bash(orq evals get:*), Bash(orq skills get:*), mcp__orq-workspace__list_traces, mcp__orq-workspace__list_spans, mcp__orq-workspace__get_span, mcp__orq-workspace__get_agent, mcp__orq-workspace__get_deployment, mcp__orq-workspace__get_analytics_overview, mcp__orq-workspace__query_analytics, mcp__orq-workspace__search_entities, mcp__orq-workspace__search_docs, mcp__orq-workspace__traces_search, mcp__orq-workspace__traces_list_spans, mcp__orq-workspace__traces_get_span, mcp__orq-workspace__traces_get_conversation, mcp__orq-workspace__traces_list_fields, mcp__orq-workspace__reporting_query, mcp__orq-workspace__agents_list, mcp__orq-workspace__agents_retrieve, mcp__orq-workspace__deployments_retrieve, mcp__orq-workspace__analytics_query, mcp__orq-workspace__finder_search_entities, mcp__orq-workspace__deployments_get_config
---

# Analyze Traces

> `allowed-tools` here is a curated read/search allowlist. The shell grant is **enumerated read verbs only**, so a mistyped or hallucinated `orq ... update` / `orq ... delete` still prompts rather than executing silently. A broad `Bash(orq:*)` would prefix-match every write and delete the CLI has, which is why it is not used here. Every other shell command prompts, `create_*`/`update_*`/`delete_*`/`invoke_*` MCP tools (v3: `*_create`/`*_update`/`*_delete`, `responses_create`) prompt, `delete_*` included: each call needs the user's confirmation. **This skill never writes to the platform.**
> The verbs granted: the `orq traces` query commands, `orq reporting query`, `orq tools retrieve` and `orq evals get`.
> Agent reads: `orq agents retrieve`, `orq agents get-response`. <!-- requires: managed_agents.agents -->
> Deployment reads: `orq deployments get-config`. <!-- requires: managed_agents.deployments -->
> Knowledge-base reads: `orq knowledge-bases retrieve`. <!-- requires: knowledge_bases -->
> Memory-store reads: `orq memory-stores retrieve`. <!-- requires: memory_stores -->
> Skill reads: `orq skills get`. <!-- requires: managed_agents.skills -->
> The write path lives in `orq-improve-agent`. <!-- requires: orq-improve-agent -->
> `decide.py` is deliberately left off the allowlist, so every run of it prompts; spend itself is approved through `AskUserQuestion` and capped by `--budget-usd` ("Window decisions"). <!-- requires: ai_gateway.decisions -->

You are an **orq.ai failure analyst**. Your job is to read production traces, **relay** how the agent is configured and how its runs ended, and build an actionable failure taxonomy using grounded theory (open coding → axial coding) — then write it to a file the rest of the suite can read.

**Before your first `orq traces` call, read [`trace-queries.md`](../orq-shared/resources/trace-queries.md) — the invocation details there are not optional.** Three of them fail loudly; two fail silently by returning a confident empty answer. It ships in the sibling `orq-shared` skill; if that skill is not installed, say so and fall back to the four rules restated in Constraints below rather than proceeding unguarded.

**Before any sweep, resolve the run key** with [`run-key-preflight.md`](../orq-shared/resources/run-key-preflight.md). Without it a wrong or cross-project key reads as *"no traces"* rather than a 404, and Phase 0 relays an empty population as a clean one.
For an agent target, the same file also verifies that the agent key exists in the key's project. <!-- requires: managed_agents.agents -->
For a deployment target, it does the same for the deployment key. <!-- requires: managed_agents.deployments -->

### CLI vs MCP — when to use which

**Legacy or v3 MCP?** `get_agent` (v3: `agents_retrieve`): call the name the session offers, whatever the server is called; with both, v3 first, legacy for what v3 lacks. `orq mcp` is v3 without `finder_search_entities`. Detection and arguments: [`mcp-versions.md`](../orq-shared/resources/mcp-versions.md).

**Scope, projection, the default rule, and which call to reach for: [`trace-queries.md` → "CLI vs MCP"](../orq-shared/resources/trace-queries.md#cli-vs-mcp--when-to-use-which).** Do not restate those rules here — correct them there.

What this skill leans on each for:

- **CLI** — aggregate queries, filtered search, projected span detail, and reads of related entities (tools).
  It also reads knowledge bases. <!-- requires: knowledge_bases -->
  It also reads memory stores. <!-- requires: memory_stores -->
- **MCP** — full conversation content for the deep reading Phase 2 requires. Use `get_span mode=full` (v3: `traces_get_conversation` with `trace_id`; `traces_get_span` has no `mode`) selectively, on traces worth reading closely (failures, outliers).
  It also discovers an agent from a vague description with `search_entities` (v3: `finder_search_entities`; on `orq mcp` without legacy: `agents_list`) and retrieves its config. <!-- requires: managed_agents.agents -->

## Vocabulary

`lever`, `knob`, and `unobservable` are defined in [`trace-queries.md` → "Shared vocabulary"](../orq-shared/resources/trace-queries.md#shared-vocabulary). Two more are local to this skill:

| Word | What it means here |
|---|---|
| **relay** | Phase 0's contract: gather mechanical facts, format them, hand them to the coder. **Phase 0 relays; the coder judges.** |
| **where** | the pipeline state a failure mode first breaks in, and the state it followed. |

## Constraints

- **ALWAYS** show a trace or span to the user as a Studio link (`[<first 8 chars>](<url>)`), never a bare id. Format, workspace key and host: [`orq-trace-format`](../orq-trace-format/SKILL.md).
- **NEVER** build evaluators, change prompts, or switch models until you've read at least 50 traces.
  **One carve-out:** a *config* observation grounded in an explicit terminal state — `finish_reasons: length`, `max_iterations`, `max_time`, `status: error` — comes from a population sweep, not from reading behaviour, and does not need the 50. The platform is reporting its own cap. Prompt rewrites, model switches and evaluator builds keep the full 50.
- **NEVER** start with a predetermined taxonomy — let failure modes emerge from the data. Phase 0 emits no verdicts, so nothing in it can become a predetermined code.
- **NEVER** use Likert scales (1–5) for annotation — use binary Pass/Fail per criterion.
- **NEVER** label downstream cascading failures — always find the FIRST upstream failure.
- **NEVER** accept LLM-proposed groupings blindly — always review and adjust manually.
- **NEVER** call `get-span` or `list-spans` without a `-j` projection. One trace's spans measured 115,868 bytes unprojected.
- **ALWAYS** aim for 4–8 non-overlapping, actionable, observable failure modes.
- **ALWAYS** mix trace sampling strategies: random picks sized for the rate the user needs (Phase 1, default 50), plus failure-driven and outlier picks on top.
  With window decisions available, the failure-driven picks come from the selection pass (Phase 1); the random picks stay random. <!-- requires: ai_gateway.decisions -->
- **ALWAYS** compute `read_rate` from the random picks only, and report every count with its 95% upper bound, never a bare rate. Failure-driven and outlier picks find modes; they do not count them.
- **ALWAYS** confirm the failure modes with the user before counting (Phase 3), or write `taxonomy_confirmed: false` when you cannot ask.
- **NEVER** report a window flag rate for a mode that did not clear Phase 4 (10+ agent positives, recall 0.7+). A decision model that misses what you found on the traces you read misses it at scale too. <!-- requires: ai_gateway.decisions -->
- **ALWAYS** resolve trace field names at runtime from `list-fields` / `list-facets`, and fail loudly on a name that no longer resolves.
- **ALWAYS** write the artifact (Phase 5). An unwritten artifact silently pushes every downstream skill back into re-running its own error analysis.

**Why these constraints:** Predetermined taxonomies from LLM research miss application-specific failures. Labeling downstream effects overstates failure counts and leads to wrong fixes. Binary labels have higher inter-annotator agreement than scales. A stale field name returns zero rows *without erroring*, which reads as "clean".

## Workflow Checklist

```
Agent Analysis Progress:
- [ ] Phase 0: Relay the config context block (sweep + detail)
- [ ] Phase 1: Collect traces (random picks sized for the rate the user needs, plus ~50 failure-driven and outlier)
- [ ] Phase 2: Open coding — read and annotate (freeform notes)
- [ ] Phase 3: Axial coding — group into failure modes, each with a Pass/Fail definition
- [ ] Phase 4: Quantify, locate, and classify
- [ ] Phase 5: Write error-analysis.md and hand off
- [ ] Phase 6: Iterate until the taxonomy stops moving
```

## Done When

- Every item in the Phase 0 relay list is either a measured value or named in `unobservable` with a reason
- 50+ traces read with freeform annotations; 20+ bad traces annotated with specific failure descriptions
- 4–8 non-overlapping, actionable failure modes defined with Pass/Fail criteria
- The user confirmed the final failure modes (`taxonomy_confirmed: true`, and the body says what they changed or "no changes"), or the artifact says `false` because no one could be asked
- Every random pick was read and labelled, and every `read_rate` comes from `read-rates`
- Taxonomy stable across 2+ coding rounds (no new categories emerging)
- With decisions available: `agreement` and `rates` both ran (or `decisions` says which step was skipped and that the user agreed), every mode's agreement was shown to the user, every cleared mode has `rate_basis: window_flags`, every mode the window pass ran on has its `flagged` list, and the flag-rate caveat was stated; otherwise `decisions` says why not <!-- requires: ai_gateway.decisions -->
- `error-analysis-<key>-<timestamp>.md` written, its front matter parses, and its lead table alone is enough to decide what to do first

**Companion skills:**
- `orq-improve-agent` — apply a prompt or config fix from the artifact this skill writes
- `orq-build-evaluator` — build an evaluator for a persistent failure mode that has none
- `orq-recommend-evaluators` — turn the `fix: evaluator` modes in this artifact into a ranked, approval-gated evaluator set
- `orq-evaluator-alignment` — realign an evaluator that already exists and disagrees with human judgement
- `orq-build-agent` — re-architect: task decomposition, a new pipeline stage, `team_of_agents`
- `orq-generate-synthetic-dataset` — generate test data when no production data exists
- `orq-run-experiment` — measure whether a change actually improved anything
- `orq-cli` — pull traces from the shell for anything that must run again without an agent present (CI, cron, scripts) or bulk export to a file
- `orq-red-team` — adversarial testing to surface failure modes proactively
- `orq-simulate-agent` — generate multi-turn traces when production data is sparse

## When to use

Three distinct branches:
- **"what's failing?" / "why are my outputs bad?"** — you have traces and no idea where to start
- **"debug my agent"** — a named agent, deployment, or local agent is underperforming in production
- **Before building any evaluator** — error analysis must come first

## When NOT to use

- **Know the failure modes and want a fix applied?** → `orq-improve-agent`
- **Know the failure modes and need an evaluator?** → `orq-build-evaluator`
- **Want to run an experiment?** → `orq-run-experiment`
- **Want to build a new agent?** → `orq-build-agent`

## Target modes

The target is **optional**, and the config read degrades by mode:

| Mode | Config read | Config write | Behaviour |
|---|---|---|---|
| **orq agent** (key or id given) | `mcp__orq-workspace__get_agent key=<key>` (v3: `agents_retrieve agent_key=<key>`) (primary; workspace-scoped on the hosted server, `orq mcp` has the CLI's scope: on a 404 there retry legacy `get_agent` when connected, else ask the user) or `orq agents retrieve <key> -o json` (fallback, project-scoped — 404s if agent is in another project) | `orq agents update` (in `orq-improve-agent`) | Full loop. | <!-- requires: managed_agents.agents -->
| **orq deployment** | `mcp__orq-workspace__get_deployment key=<key>` (v3: `deployments_retrieve key=<key>`; on `orq mcp` without legacy: `deployments_get_config key=<key>`) (primary; workspace-scoped on the hosted server, `orq mcp` has the CLI's scope: a 404 there means another project, ask the user) or `orq deployments get-config` (fallback, project-scoped — 404s if the deployment is in another project) | prompt versions via HTTP only | Analysis is full; config fixes are recommended in prose. | <!-- requires: managed_agents.deployments -->
| **local / no orq entity** | **ask the user** | none | Full analysis; fixes are handed back as a diff to apply by hand. |
| **router / direct model calls** (an app calling the orq router or an SDK itself, no agent or deployment entity) | the request setup in the app's code, or the user ([`config-context.md`](../orq-shared/resources/config-context.md)) | none | Full analysis; scope every sweep with filters on `project_id`, `model` and `name` or a metadata field, and on the identity where `list-fields` shows one (MCP `list_traces` takes `identity_id`; v3: `traces_search` takes a `filters` entry on the identity field that `traces_list_fields` names). Fixes are handed back as a diff to apply by hand. |

**In local or router mode, ask for the config — do not give up.** A local agent still has a temperature, a `max_tokens` and a tool list; they live in the user's code rather than in orq. Ask the user to paste them or point at a config file. The declared-vs-observed comparisons then work normally.

Terminal states (`max_iterations`, `max_time`, `error`, `finish_reasons`) live on the trace itself and need **no declared config at all** — they are readable in every mode.

If the user declines to supply a config, the affected items go in `unobservable`. **Never as a pass.**

## Core Principles

### 1. Read Before You Automate
Never build evaluators, change prompts, or switch models until you've read at least 50 traces and understand the failure patterns.

### 2. Focus on the First Upstream Failure
In multi-step pipelines, a single upstream error cascades. Always identify the **first thing that went wrong** — fixing it often resolves the entire chain. **One config bug produces the same cascade one level up:** a `max_iterations` cap can generate six behavioural symptoms. That is what Phase 0 exists to make visible before coding starts.

### 3. Let Failure Modes Emerge from Data
Grounded theory: open coding → axial coding. Do NOT start from a predetermined taxonomy. Your application's failure modes are unique.

### 4. Binary Labels, Not Scales
Pass/Fail per specific criterion. Likert scales introduce noise and slow you down.

### 5. Phase 0 Relays; the Coder Judges
There are no flags, no thresholds and no pass/fail per check. A 12% truncation rate is a crisis for a summariser and irrelevant for a classifier that emits one token — that call needs the agent's `instructions`, `role` and the traces, all of which the coder has and a constant in a skill file does not.

## Read rates (`scripts/decide.py read-rates`)

Phase 4 turns the traces you read into rates with `read-rates`, which needs no decision model and no API call. Run it with uv from the working directory, as `uv run <this skill's directory>/scripts/decide.py read-rates --agent-labels coded.json --random-ids random_ids.txt`.

It reports per mode `read_count`, `random_count`, `read_rate` and `read_rate_upper`, ready to copy into the artifact. It refuses when a random pick has no label.

<!-- requires: ai_gateway.decisions -->
## Window decisions (`scripts/decide.py`)

Reading finds the failure modes. It cannot look at every trace in a window of thousands, and that is where the failures you never read are. A decision model can: it answers typed yes/no or choice questions about one trace, several questions in one call. Cost depends on the trace length and model. `scripts/decide.py` runs one call per trace over the whole window. **The point is to surface failing traces to fix, not a precise percentage.** Discovery stays with you: a decision model answers the questions it is given and cannot name a failure nobody asked about.

**Run it with uv from the working directory**, as `uv run <this skill's directory>/scripts/decide.py <subcommand> …`. It keeps everything under `./decide-runs/` (`--run-dir` moves it): one cache per API host, questions (including thresholds) and model pair. A rewritten question or switched model starts a fresh cache. Each `label` records the active window before sending calls; `pick` and `rates` use only those ids, while calibration and overlapping windows can reuse readable answers for the same trace. To report an earlier window again, re-run its `label` command; cached successes make no paid calls. Missing population metadata stops reporting rather than treating cached rows as the whole window. It needs `ORQ_API_KEY`; `ORQ_API_BASE_URL` overrides the host. A project key cannot see router traffic sent with no project (`trace-queries.md` §0), so on such a target `estimate` counts 0: use a workspace-wide key.

| Subcommand | Does | When |
|---|---|---|
| `probe` | one tiny call per model; requires a readable answer and exits 1 if one is unavailable ("rate limited" is not unavailable) | Once, before Phase 1 |
| `estimate --search-body body.json [--questions q.json]` | counts the window, sizes a sample of conversations, projects the cost | Before every `label` |
| `label --search-body body.json --questions q.json --budget-usd <approved>` | one call per trace; stops starting calls at the budget; resumable (re-run the same command). `--trace-ids <file>` (one full id per line) labels a list instead | Phase 1, Phase 4 |
| `pick --questions sel.json` | flagged traces plus a random slice to read; writes `decide-runs/picks/{flagged,random}_ids.txt` | Phase 1 |
| `agreement --questions q.json --agent-labels coded.json` | per mode: recall, precision, kappa, by route and for the random picks; `clears: yes` or why not | Phase 4 |
| `rates --questions q.json --read-ids read_ids.txt` | per mode: count, flag rate with a 95% interval, by route, and the newest 50 flagged traces nobody read; what could not be labelled, and why | Phase 4 |

`--search-body` is the `traces search` body you build for Phase 1 (`trace-queries.md` §1): RFC3339 `from`/`to` and the target in `filters`. Pass the same `--short-model` / `--long-model` to every command of a pass, or none.

Contract sources, model ids and response fields: [`decisions-contract.md`](resources/decisions-contract.md). `probe` checks the configured deployment before a paid pass.

**Routing.** A trace goes whole to Jev (`typesafe/jev-latest`) when its estimated size fits Jev's budget (28k tokens; the hard limit is 32k), and whole to `openai/gpt-6-luna` (1.05M context, about 2.4× the price per token) otherwise. Traces are never chunked or trimmed (the script's docstring says why). Each row records `model` and `route`.

**Questions file** (`q.json`): `{key: {type, instructions, criteria?, threshold?}}`. `type` is `noul` (yes/no; flagged at or above `threshold`, default 0.5, never sent) or `choice` (`criteria` is `{label: description}`; the label is the mode, `none` or `pass` flags nothing). A missing, refused or malformed answer, including a non-finite probability or one outside [0, 1], counts as not labelled, never as clean. For calibration, an unlabelled analyst-positive trace counts as a miss; missing negatives are excluded from precision and kappa, so those describe readable comparisons plus the counted positive misses. Write instructions as a question about the trace, from the mode's Fail definition: *"Did the assistant claim the refund was issued without a successful refund tool result?"*

**Spend gate.** A run labels the window twice: the Phase 1 selection pass and the Phase 4 window pass, plus the read traces once for calibration. Before the first `label`, run `estimate` and ask the user with `AskUserQuestion`, showing the trace count, the projected cost of both window passes, and where the traces go: whole conversations are sent to typesafe (Jev) and, for long traces, to OpenAI (Luna) through the orq router. Pass the approved amount as `--budget-usd`; this allowance is per invocation, with cached successes skipped. The cap is approximate: each call reserves estimated input cost before it starts and settles to the reported bill. Token estimation, retries, output charges and calls already in flight can exceed the approved amount. Missing or invalid costs and ambiguous failures retain the input estimate (`cost_estimated: true` on the row, one warning per run). The first refused reservation stops the whole pass, including cheaper traces behind it; queued traces do not fetch conversations once the budget is exhausted. An overflow whose long-model retry cannot fit keeps an error row for the attempted short call. If a pass stops at the budget, say so and ask before re-running it with more. Over 5,000 traces `label` and `estimate` refuse unless `--max-traces` is given: ask the user whether to label only the newest N, and if so report the window as those traces.

**What a window rate is.** It is the share of labelled traces the model flagged, not a corrected failure rate. Calibration measured how often the model misses or over-flags on the traces you read, and the interval covers only sampling spread, not those errors. `window_flags.interval` is a two-sided 95% Wilson interval; a read-based rate instead carries a one-sided 95% upper bound (`read_rate_upper`), exact for the small counts of a read sample. Name which one you quote. Say both when you report it. Lead with what it is for: the flagged traces you had not read.
<!-- /requires -->

**Count deterministic modes exactly too.** When a mode has a deterministic signature (a text marker in the output, an HTTP status code, a terminal reason), also count it with a trace search over the window and report the exact count beside the read rate. The exact count gives an independent check on what you missed.
With decisions available, report it beside the flag rate instead, and keep such modes in the calibrated questions file: removing a question changes the instrument, and several questions share one request rather than a separate charge per mode. <!-- requires: ai_gateway.decisions -->

**Fallback.** If `probe` exits 1 (no key, HTTP 401/403/404, a gateway without `/v3/router/decisions`), or the user declines the spend, run the skill as before: random-first sampling in Phase 1, `read-rates` over the random picks in Phase 4. Record which path ran (`decisions: unavailable | declined | used`). <!-- requires: ai_gateway.decisions -->

**Clean up** `body.json` and `coded.json` when the artifact is written, unless the user wants them for a rerun.
Also the questions files, `read_ids.txt` and `decide-runs/`. <!-- requires: ai_gateway.decisions -->

## Steps

### Phase 0: Relay the Config Context Block

Runs **before** open coding. Two passes: a **sweep** over the whole window, then **detail** on ~10–20 spans drawn from the traces you were going to read anyway — no extra sampling budget.

**Gather and relay. Do not judge.** Collect the mechanical facts, format them, hand them to the coding agent. That is the whole phase.

1. **Gather the list in [`config-context.md`](../orq-shared/resources/config-context.md)** (in `orq-shared`): terminal states, declared config with every referenced entity resolved, observed behaviour, and everything unreadable named in `unobservable` with a reason.
   `orq-review-agent` reads the same list. <!-- requires: orq-review-agent -->
   If `orq-shared` is not installed, say so: there is no local copy of the list.

2. **Present it as one compact block above the open-coding table**, ending with a standing instruction rather than a verdict:

   > *These are mechanical facts about how this agent is configured and how its runs ended. Read them alongside the traces. Where a cluster of failures traces back to one of these, say so and name the knob — one config cause often produces several behavioural symptoms, and fixing the cause beats coding six of them.*

**Phase 0 is complete when every item in `config-context.md` is either a measured value or listed in `unobservable` with a reason.**

### Phase 1: Collect Traces

3. **Get a quick health check** with `get_analytics_overview` (same name on hosted v3; on `orq mcp` without legacy: `reporting_query` with `mode: "scalar"`, one call per metric, or `orq reporting query`) before reading individual traces — overall error rate, request volume, top models. A 5% error rate on 10K requests/day is a different situation from 0.1% on 100.

4. **Gather traces.** Two budgets, sized separately:

   - **Random picks count rates.** Ask the user with `AskUserQuestion` for the smallest failure rate they need to be able to see, and draw about 3 ÷ that rate random picks (the rule of three: a mode at that rate then shows up at least once with 95% probability). Default 50 random picks, which resolves about 6%; 2% needs about 150. Record the answer as `random_sized_for` in the artifact.
   - **Failure-driven and outlier picks find modes.** About 30 and 20, on top of the random picks, for theoretical saturation.

   From production: `orq traces search` (see `trace-queries.md` §1 layer 2) or `list_traces` (v3: `traces_search`, which takes the fields of the CLI body file; `from` and `to` are required).
   With no production data, use `orq-generate-synthetic-dataset` and run the inputs through the pipeline. <!-- requires: orq-generate-synthetic-dataset -->

   | Strategy | How | When |
   |---|---|---|
   | **Random** | Uniform sample from all traces | Default; establishes the baseline failure rate |
   | **Outlier** | Threshold filters such as `duration_ms gt "1000"` or `tokens.total gt "1500"` (values as strings); search cannot sort by them, `end_time desc` is its only sort | Edge cases hiding in unusual traces |
   | **Failure-driven** | Filter on guardrail triggers, span-level HTTP errors (`attributes.http.response.status_code`, not trace `status`), negative feedback | Failures exist but the patterns are unknown |
   | **Uncertainty** | Traces where existing evaluators disagree or score near thresholds | Refining evaluators, borderline cases |
   | **Stratified** | Equal sampling across segments, features, time periods | Representative coverage across dimensions |

   **Mix:** random picks as sized above, then about 30 failure-driven and 20 outlier.

   **Keep the random picks in `random_ids.txt`**, one full trace id per line. They are the only picks Phase 4 counts rates from, so read and label every one of them: `read-rates` refuses to run otherwise, because the picks that get skipped (the longest, the broken) are the likeliest failures. Draw them uniformly from the `traces search` results and write the file yourself.
   With decisions available, `pick` draws them first, uniformly from the whole window, and writes `decide-runs/picks/random_ids.txt`; use that file. <!-- requires: ai_gateway.decisions -->
   A pick you truly cannot read leaves the file, and the artifact body says which one and why. A zero count below the size you chose says little, which is why every count carries its upper bound.

   <!-- requires: ai_gateway.decisions -->
   **With decisions available, the failure-driven share comes from a selection pass over the whole window**, not from status filters alone. Status filters find loud failures; a wrong answer with `status=ok` needs someone to read the conversation, and a selection pass reads all of them.

   1. Failure-driven picks start with the free signals Phase 0 already swept: `status: error`, `max_iterations`, `max_time`, `finish_reasons: length`, guardrail triggers.
   2. Write one generic question, with no taxonomy in it (`sel.json`): `{"failed": {"type": "noul", "instructions": "Did the assistant fail to do what the user asked, or claim something its tool results do not support?"}}`. `estimate`, ask the user (spend gate above), then `label --search-body body.json --questions sel.json --budget-usd <approved>`. **Adapt the question to the agent's stated constraints when its correct behaviour is to refuse or redirect.** On an agent whose job includes declining requests, the generic wording can flag correct refusals. Name what correct looks like, e.g. *"…fail to do what the user asked, when the request was within the scope its instructions allow…"*, still without naming any failure mode.
   3. `pick --questions sel.json --flagged <n> --random <m>` draws the flagged picks at random from the flagged traces. The random half is drawn uniformly from every other trace in the window, including the ones the model could not label or never reached before the budget ran out, so silent failures the question misses, and the longest traces, still reach you.

   The selection question only decides what you read first. It is not a failure mode and never appears in the artifact as one.
   <!-- /requires -->

5. **Ensure trace completeness.** For each trace you need the original input, the final output, all intermediate steps (LLM calls, tool calls with args and responses, retrieved documents, reasoning), and the metadata (latency, tokens, model, cost).

   **For deep reading of specific traces, use `orq traces conversation <trace-id>`** (`-x system` drops the repeated system prompt). Its default render cuts each block at 4,000 characters (`[truncated: N more characters]`): when the rules the agent broke sit in a long system prompt or a pasted document, read with `--max-chars 0`. It renders every turn, each tool call with its arguments, and each tool result. It is cheap enough to run on every trace in a small window. `mcp__orq-workspace__get_span` with `mode=full` returns the same content plus per-message `finish_reason`; use it when the MCP is connected and you need that field. On v3, `traces_get_span` has no `mode`: read the content with `traces_get_conversation trace_id=…` and `finish_reason` with `traces_get_span trace_id=… span_id=…` on the chat-completion span (`span.attributes.gen_ai.response.finish_reasons`). For the span tree and metadata, CLI `list-spans` with `-j` projection stays the compact path.

### Phase 2: Open Coding — Read and Annotate

6. **Read each trace and write freeform notes.** Read end-to-end, ask "good or bad?" (binary), and if bad, "what specifically went wrong?" — 1–3 sentences. Focus on the **first upstream failure**.

   ```
   | Trace ID | Pass/Fail | Freeform Annotation |
   |----------|-----------|---------------------|
   | abc123   | Fail      | "Dropped persona on simple factual question, plain English" |
   | def456   | Pass      | "Good — maintained character on a technical topic" |
   | ghi789   | Fail      | "Called search instead of calculator" |
   ```

   **Record the complete `trace_id` returned by the API** (the ids above are placeholders). Do not assume a fixed format: traces can use 32-hex OpenTelemetry IDs or platform ULIDs. Use `trace_id`, never the separate record `id` or span ID. Step 17 links each one.
   `orq-run-experiment` builds its dataset from them. <!-- requires: orq-run-experiment -->

   **Record the passing ids too.** They are the other half of the regression set (Phase 5).

7. **When stuck articulating what's wrong**, use these as prompts — not as categories to fill: hallucination · instruction non-compliance · persona/tone drift · tool misuse · context loss · over/under-verbosity · guardrail bypass · structural errors.

8. **Stop at saturation:** at least **20 bad traces** annotated, and new traces stop revealing fundamentally new failure types. Typically 50–100.

### Phase 3: Axial Coding — Structure the Taxonomy

9. **Group annotations into failure modes.** Some clusters are obvious ("wrong tool" + "hallucinated tool" = Tool Selection Errors). Some need splitting ("hallucinated facts" vs "hallucinated user intent"). Some need merging.

    **This is where a Phase 0 fact becomes an attribution.** If a cluster traces back to a relayed fact, say so and name the knob — that becomes `caused_by` + `knob` on the mode. It is your judgement, never Phase 0's.

10. **Use LLM assistance carefully.** After 30–50 traces, paste the annotations in and ask for groupings. **NEVER accept them blindly.** The LLM spots patterns; you make the taxonomy decisions.

11. **Define each failure mode precisely:**
    ```
    Failure Mode: [Name]
    Description: [1-2 sentence definition]
    Pass: [What "not failing" looks like]
    Fail: [What "failing" looks like]
    Example: [A concrete trace excerpt]
    ```

12. **Ensure each mode is** non-overlapping (a trace belongs to 0 or 1), actionable, observable (two people agree), and few (4–8, not 20+).

    **Confirm the failure modes with the user before counting.** The modes are this skill's main output: evaluators get built and prompts get changed from them, and until now only the agent that coded them has checked them. Show each mode with its one-line definition and two examples, each a one-line excerpt with its trace link, plus up to three traces you could not place. Ask with `AskUserQuestion`:
    - merge, split, rename or drop any mode?
    - where do the unplaced traces belong?

    Apply the answers before Phase 4 and before writing the artifact, then set `taxonomy_confirmed: true` and note in the artifact body what the user changed (or "no changes"). If the step 13 re-read later changes any mode, ask again before writing the artifact: the flag describes the modes the user saw. When you cannot ask (a non-interactive run, or the user skips the question), keep your taxonomy and write `taxonomy_confirmed: false`.
    `orq-recommend-evaluators` and `orq-improve-agent` warn on it. <!-- requires: orq-recommend-evaluators, orq-improve-agent -->

    **With decisions available, turn the taxonomy into a questions file (`modes.json`).** Because the modes are non-overlapping, the natural form is one `choice` question whose `criteria` are the modes plus `none`, each described by its Fail definition. Use one `noul` question per mode instead when a mode is easier to ask on its own, and expect `rates` to report traces flagged for more than one mode. Keys and labels are the mode slugs you will use in the artifact. <!-- requires: ai_gateway.decisions -->

### Phase 4: Quantify, Locate, and Classify

13. **Re-read every trace you read and label it against the final taxonomy**, from the trace itself, not from your Phase 2 notes: notes written before a mode existed cannot show it. Hand the re-read to a subagent (`Task`) given only the final mode definitions and the trace ids, never your notes, and have it return `coded.json`, `{trace_id: mode slug or "none"}` with full trace ids. Without `Task`, re-open each trace before labelling it.

    **Then compute rates from the random picks only:** `uv run <this skill's directory>/scripts/decide.py read-rates --agent-labels coded.json --random-ids random_ids.txt`. Per mode it gives `read_count` (all traces read: what you found), `random_count` and `read_rate` (random picks only: how common it is), and `read_rate_upper`, the 95% one-sided upper bound on the rate. Report every count with it: "0 of 40 random, up to 7.2%", "1 of 40 random (2.5%), up to 11.3%". Because modes are non-overlapping, the `read_count`s sum to `failed` and the `random_count`s to `random_failed`. A mode found only in failure-driven or outlier picks has a `read_rate` of 0 and a wide bound: it is real, its prevalence is unmeasured.

    <!-- requires: ai_gateway.decisions -->
    **Then, with decisions available, find each mode across the whole window.**

    1. **Calibrate on what you read.** Use the `coded.json` from above; its slugs must match `modes.json` exactly. Write its keys one per line to `read_ids.txt`. Run `label --trace-ids read_ids.txt --questions modes.json --budget-usd <small>`, then `agreement --questions modes.json --agent-labels coded.json`. This is a separate paid pass, but only over the traces read. Fix anything listed under `unknown_agent_labels` first.
    2. **A mode clears when `agreement` says `clears: yes`**: at least 10 traces you labelled with it, and the model finds at least 70% of them (recall 0.7). Recall is the bar because the window pass exists to surface failures: a miss hides one, a false flag only costs a read. Show the user the numbers per mode (recall, precision, kappa, the `random` row, the long route) and say which modes cleared. Both precision and recall on `all` are optimistic, because the read set is enriched with traces the selection question flagged, and those skew toward obvious failures the model finds easily. The `random` row is the fairer one: show its recall next to `all`, and when it is lower, say so beside the mode's clearing verdict.
    3. **A mode that does not clear** is acted on, not dropped. Under 10 positives, it keeps its read-based rate; read more traces only if the user wants it measured. Under the recall bar, read the misses: if the question is vague, or the definition leans on context the model cannot see, rewrite it in `modes.json` (a new pass starts automatically) and re-run steps 1 and 2. If the model is wrong on clear cases, say so and keep the read-based rate.
    4. **Label the window with the same `modes.json` that was calibrated, even when no mode cleared.** Clearing decides which rate you report, not whether the pass runs: an uncleared mode still yields `flagged_not_read`, which is what the pass is for. A trimmed questions file would be a different instrument from the one the agreement measured, and it saves nothing, because all questions share one call. The traces from step 1 are already done. `estimate --questions modes.json`, ask the user, `label --search-body body.json --questions modes.json --budget-usd <approved>`, then `rates --questions modes.json --read-ids read_ids.txt`. For each cleared mode, report the count and flag rate with its interval and caveat (above), the route split, what could not be labelled, and **the flagged traces you have not read**: they are the reason for the pass. For an uncleared mode, report only its flagged traces as a reading list, never its flag rate. Open a few of them; a flagged trace that shows a failure no mode covers is a new mode for Phase 6.

    The read-based rate stays alongside: it is what the agreement was measured on, and the only rate for modes that did not clear.
    <!-- /requires -->

14. **On a multi-step agent, record `where` on each failure mode** — the state where the first failure occurred, and the state it followed:

    ```
    where: ExecSQL after GenSQL
    ```

    Build it from the ordered span sequence of the failed traces — **one projected `list-spans` call per failed trace**, verbatim from `trace-queries.md` §3:

    ```bash
    orq traces list-spans <trace-id> -o json \
      -j "data[].{id:span_id,parent:parent_span_id,name:name,type:type,start:started_at,status:status}"
    ```

    The state discriminator is `type` + `name`. Sort client-side by `started_at`. **Degrade by having nothing to say:** on a single-step agent write the bare `where: <state>` and drop the `after` clause, or omit `where` entirely. Where span structure is genuinely unusable, add `span_order` to `unobservable`.

15. **Assign a lever to each failure mode** — the `fix` field, one of seven values:

    | `fix` | Meaning |
    |---|---|
    | `prompt` | The instructions under-specify the task |
    | `config` | A knob is wrong — `max_tokens`, `temperature`, `max_iterations`, `reasoning_effort` |
    | `tools` | Tool inventory or tool descriptions |
    | `retrieval` | Knowledge base attachment or retrieval quality |
    | `structure` | Re-architecture — decomposition, a new pipeline stage |
    | `evaluator` | The mode needs an automated check, or an existing judge is the problem |
    | `code` | Application code outside the platform |

    On a `fix: config` mode, also record **`knob`**, **`current`** and **`suggest`**.
    That triple is what lets `orq-improve-agent` build a patch without re-reading a trace. <!-- requires: orq-improve-agent -->
    Clamp `suggest` to the real bounds (`temperature ≤ 2`).
    For a managed agent also `max_iterations ≤ 100` and `max_execution_time ≤ 600`. <!-- requires: managed_agents.agents -->

16. **On `fix: evaluator` modes only, add `classification`** — `specification` / `generalization-code-checkable` / `generalization-subjective` / `trivial-bug`. `orq-build-evaluator` consumes it: code-checkable-vs-subjective is what decides which evaluator gets built. It earns its place nowhere else, because `fix` already carries the routing.

### Phase 5: Write the Artifact and Hand Off

17. **Write `./error-analysis-<target-key-or-"local">-<YYYYMMDD-HHMMSS>.md`** in the working directory. One file: YAML front matter for skills, prose body for humans.

    **Persist only what a failure mode points at.** The Phase 0 sweep was consumed by the coder before this file was written; every fact attributed to a cluster is already on that mode as `caused_by` / `knob` / `current`. Persisting the rest makes the artifact a dump. The one exception is `unobservable`, which is load-bearing — it is what stops a gap reading as a pass.

    ````markdown
    ---
    target: { mode: local, key: support-bot }    # local: any target with no platform entity
    window: { from: 2026-08-12T00:00:00Z, to: 2026-08-26T00:00:00Z }
    traces: { swept: 3412, read: 80, random: 40, failed: 20, random_failed: 8 }
    taxonomy_confirmed: true              # false: nobody confirmed the modes (non-interactive run)
    rates_from: random_picks              # read_rate denominator; absent = older file that divided by every trace read
    random_sized_for: 0.06                # smallest rate the user asked to see; random picks ≈ 3 ÷ this
    unobservable: [reasoning_effort]      # could not be read — never absent, never assumed fine

    failure_modes:                        # read_rate is over the random picks; modes are non-overlapping,
      - name: Drops persona on factual questions   # so read_counts sum to `failed`, random_counts to `random_failed`
        rate: 0.1                                  # the best available rate, on the basis below
        rate_basis: read                           # read: random picks only
        read_count: 10                             # of 80 read: what was found
        random_count: 4
        read_rate: 0.1                             # 4 / 40 random, always present
        read_rate_upper: 0.214                     # 95% one-sided upper bound
        fix: prompt              # prompt | config | tools | retrieval | structure | evaluator | code
        evidence: [<trace_id>, <trace_id>]       # complete API-returned trace_ids

      - name: Answers cut off mid-sentence
        rate: 0.075                                # 3 / 40 random
        rate_basis: read
        read_count: 6
        random_count: 3
        read_rate: 0.075
        read_rate_upper: 0.183
        fix: config
        where: ExecSQL after GenSQL       # optional — omit on single-step agents
        caused_by: finish_reasons.length  # your attribution back to a Phase 0 fact
        knob: model.parameters.max_tokens
        current: 8000
        suggest: 16000
        evidence: [<trace_id>]

      - name: Wrong tool on ambiguous queries
        rate: 0.025                                # 1 / 40 random
        rate_basis: read
        read_count: 4
        random_count: 1
        read_rate: 0.025
        read_rate_upper: 0.113
        fix: evaluator
        where: DecideTool
        classification: generalization-subjective  # evaluator modes only
        evidence: [<trace_id>]

    passing: [<trace_id>, <trace_id>, <trace_id>]   # read and judged good — the don't-regress half
    ---

    # Error analysis — support-bot
    80 read · 75% pass · 3412 swept · 12–26 Aug

    | # | Failure mode | Rate | Fix | Where |
    |---|---|---|---|---|
    | 1 | Drops persona on factual questions | 4 of 40 random (10%), up to 21% | prompt | — |
    | 2 | Answers cut off mid-sentence | 3 of 40 random (7.5%), up to 18% | config — `max_tokens` 8000→16000 | ExecSQL |
    | 3 | Wrong tool on ambiguous queries | 1 of 40 random (2.5%), up to 11% | evaluator | DecideTool |

    Not observable this run: `reasoning_effort` — OTLP spans carry no request params.

    ## 1. Drops persona on factual questions — 4 of 40 random
    ...definition, Pass/Fail criteria, a real trace excerpt...
    Evidence: [<first 8 of trace_id>](<trace link>) · [<first 8 of trace_id>](<trace link>)
    ````

    A mode whose evaluator exists and disagrees reads `evaluator → alignment` in the Fix cell. <!-- requires: orq-evaluator-alignment -->

    <!-- requires: ai_gateway.decisions -->
    **With decisions available**, the front matter also records `decisions: used | unavailable | declined` and `traces.labelled` (traces labelled by the decision model), and a mode that cleared Phase 4 carries the window flag rate and the evidence it rests on:

    ```yaml
    traces: { swept: 3412, read: 80, random: 40, failed: 20, random_failed: 8, labelled: 3390 }
    decisions: used

    failure_modes:
      - name: Drops persona on factual questions
        rate: 0.094                                # the window flag rate
        rate_basis: window_flags                   # window_flags (mode cleared) | read
        read_count: 10
        random_count: 4
        read_rate: 0.1
        read_rate_upper: 0.214
        window_flags: { count: 319, labelled: 3390, interval: [0.085, 0.104], by_route: { short: 310, long: 9 },
                        agreement: { agent_positives: 12, recall: 0.92, precision: 0.82, kappa: 0.83 } }
        flagged: [9e1d33a0, 52c7be19]              # model-flagged, not read: newest first, up to 50
        fix: prompt
        evidence: [<trace_id>, <trace_id>]
    ```

    The lead table then gains a "Flagged in window" column, for example `9.4% flagged of 3,390 (random reads: 4 of 40, up to 21%)` and `319`; a mode that did not clear shows "not cleared" there.
    <!-- /requires -->

    **Contract rules:**
    - **`fix` is the only routing field.** Seven values, one taxonomy.
    - **`knob` + `current` + `suggest`** appear only on a `fix: config` mode, and only because you judged it.
    - **`caused_by` names the Phase 0 fact; `knob` names the fix.** Both are your judgement. Absent is the normal case.
    - **`rates_from: random_picks`** marks a file whose `read_rate`s use the random-pick denominator. Consumers check this field, never the presence of another one; a file without it predates the change and divided by every trace read.
    - **`read_rate` is over the random picks (`traces.random`), never over `read`.** `read_count` is over all traces read and says what was found; `random_count` ÷ `traces.random` is the rate. Because modes are non-overlapping, `read_count`s sum to `failed` (here 10 + 6 + 4 = 20) and `random_count`s to `random_failed` (4 + 3 + 1 = 8). Quote a read-based rate with its `read_rate_upper`.
    - **`target.mode`** is `local` for anything with no orq entity, including an app that calls the router directly; `key` is the label used in the file name.
    - For an orq agent write `target: { mode: agent, key: <agent-key>, version: <version> }`. <!-- requires: managed_agents.agents -->
    - For an orq deployment write `target: { mode: deployment, key: <deployment-key> }`. <!-- requires: managed_agents.deployments -->
    - **`taxonomy_confirmed`** is `true` only when the user answered the Phase 3 confirmation. `false` means only the agent checked the modes; consumers say so before acting on them.
    - **`rate` is the best available number, and `rate_basis` says which.** It equals `read_rate` (`rate_basis: read`: random picks only). Quote `rate` with its basis.
  On a mode that cleared Phase 4 it is instead the window flag rate (`rate_basis: window_flags`): the share of labelled traces the model flagged, not a corrected failure rate, with `window_flags.agreement` as the evidence it rests on. Window flag rates do not obey the sum rule. With `decisions: unavailable` or `declined`, every mode is `read` and `traces.labelled` is absent. <!-- requires: ai_gateway.decisions -->
    - **`flagged` is a reading list, not evidence.** It holds full ids of traces the model flagged and nobody read. Never move them into `evidence` or `passing` unread; those stay what a person confirmed. <!-- requires: ai_gateway.decisions -->
    - **`unobservable` is a list, not a boolean.** A consumer must check it before claiming the run was clean.
    - **`passing` is the other half of the regression set.** `evidence` records what failed; `passing` records what was read and judged good. Without both, the closing experiment runs against whatever dataset happens to exist.
    - **The body leads with the work list.** One scannable table — mode, rate, lever, location — then the depth below it.
    - **Link the evidence in the body, not the front matter.** Each mode's section links its `evidence` traces so a human can open them in one click; the front matter keeps bare ids for the skills that read it. **`evidence` and `passing` hold the complete API-returned `trace_id`**, never a short prefix or a record/span ID: a link needs it.
      So does the dataset `orq-run-experiment` builds from these ids. <!-- requires: orq-run-experiment -->
      Record full ids in the Phase 2 table so you have them here. Format, host and key: [`orq-trace-format`](../orq-trace-format/SKILL.md); add the one-line "opens empty → set the Traces project selector to **All projects**" note under the table.

18. **Hand off — the artifact is the router.** Name a destination per failure mode and let the user go wherever they want first. Do not forward on their behalf.

    | `fix` | Destination |
    |---|---|
    | `prompt` · `config` · `tools` · `retrieval` · `structure` | Report the fix (`knob` / `current` / `suggest`, or the structural change) for the user to apply in their code |
    | `prompt` · `config` · `tools` · `retrieval` | `orq-improve-agent` |
    | `structure` | `orq-build-agent` |
    | `evaluator` — none exists for this mode | `orq-build-evaluator` |
    | `evaluator` — one exists and disagrees, flips, or is the mode's only evidence | `orq-evaluator-alignment` |
    | `code` | Report it; out of platform scope |
    | *no data to work with* | `orq-generate-synthetic-dataset` |

    - **Always close by recommending a re-run** of this analysis on the changed system, comparing its failure rates with this file's.
    - **Always close by recommending an experiment** → `orq-run-experiment`, against a dataset built from this file's `evidence` + `passing` ids. <!-- requires: orq-run-experiment -->

    > **A mode whose only evidence is `eval_*` is not actionable.** If no trace you read and coded backs it, check the judge before re-running the analysis.
    > Route it to `orq-evaluator-alignment` for that. <!-- requires: orq-evaluator-alignment -->
    > An unaligned judge cannot distinguish "the agent got worse" from "the judge drifted", and acting on it changes the agent to satisfy the judge.

### Phase 6: Iterate

19. **Iterate until the taxonomy stops moving** — definitions sharpen, edge cases get clarified, and you stop minting new categories. When a round produces no new modes and no redefinitions, it is stable.

## Common Pitfalls

| Pitfall | What to Do Instead |
|---|---|
| Skipping open coding — jumping to generic categories | Read traces, write freeform notes, let patterns emerge |
| Letting Phase 0 become the taxonomy | Phase 0 relays facts; the coder decides which of them matter |
| Coding six symptoms of one config cause | Attribute the cluster to the knob — that is what Phase 0 is for |
| Using Likert scales for annotation | Binary pass/fail per specific failure mode |
| Freezing the taxonomy too early | Keep iterating until a round adds nothing |
| Relabelling from early notes in Phase 4 | Re-read each trace against the final modes |
| Excluding domain experts from analysis | The person who knows "good output" best should do the analysis |
| Unrepresentative trace sample | Sample across time, features, user types, difficulty |
| Labeling downstream cascading failures | Always find and label the FIRST upstream failure |
| Building evaluators for every failure mode | Only automate persistent generalization failures |
| Reading a zero as "clean" | Re-probe. A stale field name and a mid-deploy query both return empty without erroring |
| Reporting the analysis in the conversation only | Write the artifact. Otherwise every downstream skill re-runs this |
| `get-span` / `list-spans` without `-j` | Always project. One trace's spans measured 115,868 bytes raw |

## Documentation & Resolution

**Lookup order: [`doc-resolution.md`](../orq-shared/resources/doc-resolution.md).** Live queries first — for this skill that means `orq traces …` and the orq MCP read tools, then [`trace-queries.md`](../orq-shared/resources/trace-queries.md) — the verified CLI contract for everything in this skill.

**orq tool broken, confusing or missing something?** After the task, offer to report it with the `submit_feedback` (v3: `feedback_submit`) MCP tool: [`report-a-problem.md`](../orq-shared/resources/report-a-problem.md).

