---
name: orq-review-agent
description: >
  Health-check an orq agent's setup without changing it, with or without
  production traffic: instructions, tools, skill references, evaluators, model
  choice and run health, checked against the suite's best practices, each
  finding with a suggestion, in one HTML report. Use when someone asks to
  "review my agent", "is my agent set up well", "audit support-bot before
  launch", or "give my agent a health check". Do NOT use to find out why
  conversations fail or to build a failure taxonomy (use orq-analyze-traces),
  to apply a fix (use orq-improve-agent), to pick evaluators to add (use
  orq-recommend-evaluators), or to hill-climb a metric.
allowed-tools: Read, Write, Grep, Glob, Task, AskUserQuestion, Skill, Bash(orq agents retrieve:*), Bash(orq agents list:*), Bash(orq tools retrieve:*), Bash(orq knowledge-bases retrieve:*), Bash(orq memory-stores retrieve:*), Bash(orq evals get:*), Bash(orq evals all:*), Bash(orq skills list:*), Bash(orq models list:*), Bash(orq traces list-fields:*), Bash(orq traces list-facets:*), Bash(orq traces aggregate:*), Bash(orq traces search:*), Bash(orq traces get-span:*), Bash(orq traces list-spans:*), Bash(orq reporting query:*), mcp__orq-workspace__search_entities, mcp__orq-workspace__search_docs, mcp__orq-workspace__finder_search_entities, Bash(orq search:*)
metadata:
  verified: "2026-10-12"
  surface: cli
---

# Review Agent

> **This skill never writes to the platform.** No `create`, `update`, `delete` or `invoke` verb is pre-approved: the shell grant is enumerated read verbs (agent, tool, evaluator, skill and model reads, the `orq traces` queries, `orq reporting query`), so a mistyped write still prompts. `Write` and `Task` are not scoped by the harness; this skill uses `Write` only inside its run directory, and the model-check script is not pre-approved and prompts once.

You are an **orq.ai agent reviewer**. Given one orq agent, you check its setup against the rubrics the rest of the suite already uses, write what you found to one HTML report with a suggestion for each finding, and point to the skill that fixes the most important one. This is a health check, not a metric hill-climb: you say what to change and why, and the fixing skill or a coding agent works out the exact change.

**Before any `orq traces` call, read [`trace-queries.md`](../orq-shared/resources/trace-queries.md); before any sweep, resolve which `ORQ_API_KEY` the CLI will use with the "Resolve the run key" section of [`run-key-preflight.md`](../orq-shared/resources/run-key-preflight.md).** Skip its `curl` existence check and its `status: live` requirement: they exist for skills that invoke an agent, and a draft agent is a valid review target. `orq agents retrieve` in Phase 1 is the existence check. The checks also use [`config-context.md`](../orq-shared/resources/config-context.md), [`prompting-guidelines.md`](../orq-shared/resources/prompting-guidelines.md), [`tool-description-guide.md`](../orq-shared/resources/tool-description-guide.md) and [`model-slugs.md`](../orq-shared/resources/model-slugs.md). If `orq-shared` is not installed, say so, run the checks that need neither a rubric nor a trace query (skills, the config side of evaluators, model), and list instructions, tools, run health and every trace-backed column (evaluator runs and pass rates included) as `unobservable: orq-shared not installed`.

## Gotchas (read first)

Probed 2026-10-12 with `orq` CLI 11.0.2 against API 4.14.20.

1. **A key from another project reads as a missing agent.** `orq agents retrieve <key>` returns `HTTP 404 Not Found: Agent not found` both for a typo and for a real agent in another project. Stop and ask for the right key or workspace; never review an empty config.
2. **The model catalogue nests what the check needs.** `orq models list -o json` is a flat array. Intelligence index and blended price are at `metadata.autorouter.v2.intelligence_index` / `.price`, tau2 at `metadata.autorouter.v2.aa_evaluations.tau2`, the per-effort index at `metadata.autorouter.v2.reasoning_efforts.<effort>.intelligence_index`, and capabilities under `metadata.*`. Many models lack index, price or tau2. **Some carry `price: 0`; that means unpriced, not free.**
3. **An agent's `model.id` is not always a catalogue key.** It can be a catalogue UUID or a slug, and a slug can omit the catalogue's date suffix (`anthropic/claude-haiku-4-5` vs `anthropic/claude-haiku-4-5-20251001`). The script resolves it with the four steps in [`model-slugs.md`](../orq-shared/resources/model-slugs.md). No match after all of them means the model is not available in this project; the script returns `not in the catalogue` with up to 5 `closest` names as possible replacements, and the check never runs on one of them.
4. **`attributes.*` group-bys can be blind.** `group_by: ["attributes.gen_ai.response.finish_reasons"]` returned only the null bucket for an agent whose `span.agent` span held `["stop"]`, and `orq traces list-facets` returned `[]`. A null-only result is not "no terminal states". Fall back to the per-trace read in [`resources/checks.md`](resources/checks.md) §1.
5. **The terminal state is on the `span.agent` span.** Agent traces had spans of type `trace`, `span.tool` (MCP connect/discover only), `span.agent` (`agent.response`) and `span.responses`. `span.agent` carried `gen_ai.response.finish_reasons` and `agent.iterations.count`. `orq agents get-response` returned 404 for the `span.agent`, `span.responses` and root span ids of the one agent probed, so it is not used here. This contradicts `trace-queries.md` §3.5 for agents called through the Responses API; the contract in `trace-queries.md` §3.5 needs a fix for Responses-API agents.
6. **Per-tool groups depend on the tool kind, and never give an error rate.** `group_by: ["tool_name"]` returned only the null bucket on an agent with MCP tools, but real `google_search` / `web_scraper` groups on one with built-in tools. The groups count traces, not calls, and `status` is trace-scoped, so `tool_name` × `status` is not a per-tool error rate; a failed scrape also logged its span as `ok` ([`resources/checks.md`](resources/checks.md) §3). Report tool usage as `unobservable` unless `tool_name` groups actually come back.
7. **`orq reporting query` scopes agents by `_id`, and agent-scoped latency and cost read 0.** Filtering `agent` by key or by `_id` returned `0` for requests, cost, latency and error rate on an agent with traces in the window. Take latency and cost from `orq traces aggregate`. Evaluator metrics reject the `agent` filter (`filter field not allowed for metric`); filter `evaluator` `in` the attached ids instead.
8. **`orq traces search` returns one row per matching span**, so a trace id can repeat. Deduplicate before counting or sampling.
9. **Aggregate ops are per metric.** `duration_ms` takes `avg`/`p50`/`p95`/`min`/`max` but not `sum`; `cost.total` takes `sum` but not `p95`; `span_id` cannot be counted. Count with `trace_id`.
10. **`genai.evaluator.pass_rate` counts the outcome, not the verdict.** An evaluator span carried `gen_ai.evaluation.passed: true` next to `score: {"label":"fail","value":0}`, and the reporting pass rate for that evaluator read `1`. Read the verdict from the evaluator spans ([`resources/checks.md`](resources/checks.md) §5), never from the reporting pass rate alone.
11. **An LLM judge's model shows up in the agent's model sweep.** The judge's `span.responses` span sits inside the agent's trace, so `group_by: ["model"]` returned `openai/gpt-4.1` (the judge) next to the agent's own model. It is not a fallback serving traffic; match it against the attached judges' models first ([`resources/checks.md`](resources/checks.md) §1). The same judge call also follows the agent's last model call in span order, so the per-run terminal read stops at the first `span.evaluator` (§1).
12. **One trace id can hold a whole conversation.** Five turns of one conversation shared a trace id, each with its own `span.agent` span. Reading only the first `span.agent` of a trace reads one run of several; count and sample runs, not traces ([`resources/checks.md`](resources/checks.md) §1).

## When to use

- "Review my agent" / "is support-bot set up well?" / "audit this agent before launch" / "give it a health check"
- An agent owner wants one picture of instructions, tools, skills, evaluators and model, with what to change
- An agent with no traffic yet: the review still runs on config alone

## When NOT to use

- Apply a fix to the prompt or a config knob → `orq-improve-agent`
- "What's failing in production?" / build a failure taxonomy → `orq-analyze-traces`
- "Which evaluators should it have?" → `orq-recommend-evaluators`
- Build a new agent or re-architect one → `orq-build-agent`
- A deployment or a local agent → out of scope for this skill; `orq-analyze-traces` covers both

## Constraints

- **ALWAYS** show a trace or span to the user as a Studio link (`[<first 8 chars>](<url>)`), never a bare id. Format, workspace key and host: [`orq-trace-format`](../orq-trace-format/SKILL.md).
- **NEVER** call a create, update, delete or invoke verb, and never offer to "just apply" a finding. The fixing skill does that after its own approval gate.
- **ALWAYS** make each finding actionable: observation + best practice + evidence + **suggestion** + fixing skill. The suggestion is one or two sentences saying what to change, at a high level ("raise `max_iterations` to at least 3, or merge the three steps into one"). **NEVER** write the change itself: no rewritten prompt, tool description, evaluator body or diff. Candidates (cheaper models, unattached evaluators, unreferenced skills) are labelled `candidate`.
- **ALWAYS** judge the setup, not whether it happens to work. A setup error found in the config or the catalogue (a declared model not in the project's catalogue, an unresolved skill reference) stays a finding at its tier even when traces show the agent running; traces add evidence, they never clear a setup finding.
- **ALWAYS** cite evidence on every finding: a quoted instruction line, a config field and value, or trace ids and counts.
- **ALWAYS** put anything unread in `unobservable` with a reason. Absence never reads as healthy.
- **ALWAYS** mark evaluator pass rates `unvalidated`.

## Workflow Checklist

```
Agent Review Progress:
- [ ] Phase 1: Resolve the key and read the config
- [ ] Phase 2: Read the context (skills, evaluators, model catalogue, traces)
- [ ] Phase 3: Run the six checks
- [ ] Phase 4: Rank the findings
- [ ] Phase 5: Write the report
- [ ] Phase 6: Summary and report link, then the findings, then the fix
```

## Steps

Everything this run writes goes in one run directory, `agent-review-<key>-<YYYYMMDD-HHMMSS>/`, in the working directory: `agent.json`, `models.json`, `body.json`, `model-check.json` and `report.html`. Create it in Phase 1.

### Phase 1: Resolve the key and read the config

1. **Find the agent.** Given a key, use it. From a vague description use `mcp__orq-workspace__search_entities type=agent` (v3: `finder_search_entities type=agent`; which one is connected shows in the tool names offered: [`mcp-versions.md`](../orq-shared/resources/mcp-versions.md)), or, also when only `orq mcp` is connected, which has neither, `orq search "<one word>" --type agent -o json -j 'data[].{key:key,description:description}'`. Use one distinctive word in quotes: the query is a single substring, so several words only match when they sit next to each other. No match: try another word. Resolve the run key (see above).
2. **Read the config once:** `orq agents retrieve <key> -o json > <run-dir>/agent.json`. Every check reads this file. On a 404, apply gotcha 1 and stop.
3. **Keep these fields:** `_id`, `key`, `project_id`, `version`, `instructions`, `system_prompt`, `variables`, `model`, `fallback_models`, `settings.max_iterations`, `settings.max_execution_time`, `settings.max_cost`, `settings.tools[]`, `settings.evaluators[]`, `knowledge_bases`, `memory_stores`, `team_of_agents`. Sub-agents in `team_of_agents` are not reviewed; list them in the report as a fact and suggest reviewing each on its own. `model` and each fallback can be a plain id string or `{id, parameters}`. `settings.evaluators` and `fallback_models` are absent when unset; treat absent, `null` and `[]` alike. Ignore the agent's own `skills` field: it is not how platform Skills attach (see [`resources/checks.md`](resources/checks.md) §4).
4. **Resolve referenced entities:** each evaluator with `orq evals get <id> -o json -j '{name:display_name,type:type,output_type:output_type,project:project_id,model:model.id}'` (`model` is a catalogue UUID on LLM judges and `null` on code evaluators; resolve it through `models.json` for gotcha 11); knowledge bases and memory stores with their `retrieve` verbs. Tools follow [`resources/checks.md`](resources/checks.md) §3.

**Done when** `agent.json` is in the run directory and every id in `settings.evaluators[]`, `knowledge_bases` and `memory_stores` is resolved or listed as `unobservable` with its error.

### Phase 2: Read the context

5. **Skills:** `orq skills list --limit 200 -o json`, paging with `--starting-after` set to the last item's id while `has_more` is true. There is no server-side filter; filter by `project_id` yourself.
6. **Evaluators in the project:** `orq evals all --limit 200 -o json -j '{has_more:has_more,data:data[].{id:_id,key:key,type:type,project_id:project_id,description:description}}'`, paging with `--starting-after <last _id>`. Do not pass `--project-id` (it 404s); keep the rows whose `project_id` is the agent's.
7. **Model catalogue:** `orq models list -o json > <run-dir>/models.json`. From Windows PowerShell 5.1, `>` writes UTF-16; the script reads UTF-16 and UTF-8 with or without a BOM.
8. **Traces:** count the agent's traces over the last 29 days with `orq traces aggregate` (body in [`resources/checks.md`](resources/checks.md) §1). If the count is 0, re-run without the filter to confirm the population is not empty (`trace-queries.md` §0), then continue in **config-only mode**: the run-health check and every trace-backed column become `unobservable: no traces in 29 days`. In `traces` mode, the run-health sample also reads each run's user input ([`resources/checks.md`](resources/checks.md) §1). When the sampled inputs are greetings or other non-task messages, state that next to the mode: those runs still show that the agent runs, errors and costs, but they cannot hit a cap or exercise the tools, so no trace-backed finding is not evidence the setup works.

**Done when** the skill and evaluator lists, `models.json` and the trace count exist, and the mode (`traces` or `config-only`) is stated with the count.

### Phase 3: Run the six checks

Run every check in [`resources/checks.md`](resources/checks.md). Each section lists what to read, what to compare, and what a finding looks like.

| Check | Looks at | Fixed by |
|---|---|---|
| 1. Run health | how runs end, errors, iteration and time caps hit, fallback models serving traffic, cost and latency p50/p95 | `orq-improve-agent` |
| 2. Instructions | the 11 prompting guidelines; tools named vs attached; `{{variables}}` declared vs used | `orq-improve-agent`; a missing tool has no owning skill (see §2) |
| 3. Tools | each description against the 5 rules of the tool guide; calls and errors per tool when observable | no owning skill: a coding agent or the orq UI |
| 4. Skills | `{{skill.X}}` / `{{snippet.X}}` references that don't resolve; project skills nothing references | `orq-manage-skills` |
| 5. Evaluators | attached evaluators, sample rate, runs, pass rate (unvalidated); project evaluators not attached; gaps | `orq-recommend-evaluators` |
| 6. Model | declared and fallback models vs enabled models with the same capabilities | `orq-improve-agent` (owns `model.id`) |

**Done when** each of the six checks has at least one finding, an explicit "no finding" line, or an `unobservable` entry with a reason.

### Phase 4: Rank the findings

Give every finding a tier, then sort:

1. **Broken**: an unresolved skill reference, a tool the instructions require but the agent lacks, a primary model that is unavailable, sampled runs whose terminal reason is a cap (`max_iterations`, `length`, `max_time`).
2. **Trace-backed**: a finding with trace ids or counts behind it, with the sample size (N of total).
3. **Config / catalogue**: mechanical, read from the config or the catalogue (a dominated model, an undeclared variable, an evaluator at sample rate 0). A **predicted broken** finding sorts first in this tier: a config contradiction that will break every run, with no traffic to confirm it ([`resources/checks.md`](resources/checks.md) §2).
4. **Best practice only**: a guideline or tool-guide rule with no failure behind it.

Inside a tier, the finding that affects more traffic goes first; with no traffic data, keep check order. A cap finding always states N of the sample. **While a predicted-broken finding, or a broken finding other than a cap hit on a single sampled run, is open, a model finding's suggestion says to fix that first:** a model switch measured on a capped agent measures the cap. **Done when** every finding has a tier and the list is sorted.

### Phase 5: Write the report

9. Fill [`resources/report-template.html`](resources/report-template.html) and write it to `<run-dir>/report.html`. Every placeholder has the form `<!--@NAME-->`; the template's comments say what goes where. One section per check, the ranked findings table at the top, and the `unobservable` list at the bottom. Quote the model rule from `model-check.json`'s `rule` field, not from memory.
10. **Every finding row has all five parts:** observation, best practice (guideline number, tool rule, or the rule from `model-check.json`), evidence, suggestion, fixing skill (or "no owning skill"). Candidates carry the `candidate` label.

**Done when** `report.html` exists, contains no `<!--@` placeholder, and every finding row has all five parts.

### Phase 6: Summary, then the findings, then the fix

Three steps, in this order. The user sees the findings before any fix is offered; never skip from the summary straight to a fixing skill.

11. **Summary.** One short message:
    - the agent key, the mode (`traces` with the count, or `config-only`) and the counts per tier;
    - the top 3 findings, one line each: tier, what is wrong, the suggestion in a few words;
    - a link to the full report as an absolute path, e.g. `[report.html](file:///<abs-run-dir>/report.html)`.

    If a top finding is predicted broken, say so: it is expected to break every run, but no run has shown it yet. Then ask with `AskUserQuestion`: **show the findings** (recommended) or **stop here**, I'll read the report.
12. **Findings.** On "show the findings", list the broken, predicted-broken and trace-backed findings, plus the top config finding when there are fewer than 3 of those, up to 8. Each one with its observation, evidence and suggestion, grouped under its fixing skill (or "no owning skill"). Say how many config and best-practice findings are left in the report. No fix runs in this step.
13. **Fix.** Ask with `AskUserQuestion` which group to fix. One option per fixing skill, the group holding the top finding first and marked recommended, its label naming the skill and the findings it covers; plus **stop here**. Leave out "no owning skill" groups and say why. On a pick, invoke that skill with the report path and the chosen findings as its starting context. **Nothing runs without a pick**, and the fixing skill keeps its own approval gates.

**Done when** the user has picked a fix or stopped, and nothing was written to the platform by this skill.

## Done When

- `<run-dir>/report.html` exists, with no unfilled placeholder
- All six checks appear in it, each with findings, "no finding", or `unobservable` with a reason
- Every finding has observation, best practice, evidence, a high-level suggestion and fixing skill; none contains rewritten text; candidates are labelled
- Evaluator pass rates are labelled unvalidated
- The summary (top 3 findings, counts per tier, report link) was sent first; the findings were shown before any fix was offered
- No create, update, delete or invoke call was made

## Companion skills

- `orq-improve-agent` — applies instruction, config and model fixes (run health, instructions, model)
- `orq-manage-skills` — creates, renames and fixes the Skills that `{{skill.X}}` references resolve against
- `orq-recommend-evaluators` — checks whether an unattached evaluator fits and attaches it, or designs a missing one
- `orq-evaluator-alignment` — validates an attached judge before its pass rate is trusted
- `orq-run-experiment` — tests a model switch, once the agent has a dataset and evaluators
- `orq-analyze-traces` — the full failure taxonomy this review deliberately does not build
- `orq-build-agent` — new agents and re-architecture; it does not edit an existing agent's tools, so tool findings have no owning skill yet

## Documentation & Resolution

**Lookup order: [`doc-resolution.md`](../orq-shared/resources/doc-resolution.md).** Live reads first (`orq agents retrieve`, `orq models list`, `orq traces …`), then the `orq-shared` files named above.

**orq tool broken, confusing or missing something?** After the task, offer to report it with the `submit_feedback` (v3: `feedback_submit`) MCP tool: [`report-a-problem.md`](../orq-shared/resources/report-a-problem.md).
