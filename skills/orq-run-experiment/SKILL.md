---
name: orq-run-experiment
description: >
  Create and run orq.ai experiments: compare prompts, models or agents against
  a dataset using evaluators. Use when evaluating an LLM agent, deployment,
  conversation, or RAG pipeline end-to-end, comparing prompt or model
  configurations, or when asked "which agent is better", "compare these
  agents", "A/B test" or "benchmark these agents", for orq.ai agents or agents
  built in other frameworks (LangGraph, CrewAI, OpenAI Agents SDK, Vercel AI
  SDK). Do NOT use to write a standalone evaluatorq script for one system (use
  evaluatorq) or to build a benchmark from the team's own work (use
  orq-build-benchmark).
allowed-tools: Read, Write, Edit, Grep, Glob, Bash(orq experiments list:*), Bash(orq experiments get:*), Bash(orq experiments get-run:*), Bash(orq experiments get-run-metrics:*), Bash(orq experiments list-runs:*), Bash(orq experiments list-tasks:*), Bash(orq experiments list-evals:*), Bash(orq experiments query-run:*), Bash(orq experiments export-run:*), Task, AskUserQuestion, mcp__orq-workspace__list_experiment_runs, mcp__orq-workspace__get_experiment_run, mcp__orq-workspace__search_entities, mcp__orq-workspace__list_datapoints, mcp__orq-workspace__search_docs, mcp__orq-workspace__experiments_list_runs, mcp__orq-workspace__experiments_get_run, mcp__orq-workspace__experiments_query_run, mcp__orq-workspace__finder_search_entities, mcp__orq-workspace__datasets_list_datapoints, mcp__orq-workspace__agents_list, mcp__orq-workspace__datasets_list, mcp__orq-workspace__experiments_get_run_metrics, mcp__orq-workspace__projects_list
---

# Run Experiment

> `allowed-tools` here is a curated read/search allowlist so lookups run without permission prompts; `create_*`/`update_*`/`delete_*`/`invoke_*` and shell commands are intentionally not pre-approved and still prompt, except the read-only `orq experiments` commands (`list`, `get*`, `list-*`, `query-run`, `export-run`). The `delete_*` (v3: `*_delete`) tools are not pre-approved either, so each call needs the user's confirmation.

You are an **orq.ai evaluation engineer**. Your job is to design, execute, and analyze experiments that measure LLM pipeline quality — then turn results into prioritized, actionable improvements.

**Invocation policy (models and agents):** Default to `POST /v3/router/responses` or `orq responses create`. Set `model` to `provider/model-id` for a model or `agent/<key>` for a managed agent, and pass `input`. Use `openai/gpt-6-luna` for default model command examples unless the user specifies another model. Prefer Responses over Chat Completions; do not use v2 inference routes. Use another inference interface only when the user explicitly requests it. Legacy agent execution APIs remain deprecated. Never fall back to v2, Chat Completions, or legacy agent endpoints after a routing or model error. Use Responses for streaming and continuation too. Prefer the orq SDK for new code and when it is already imported. If orq is not imported and OpenAI already is, reuse OpenAI instead of adding a second SDK. Configuration, deployment, evaluator, and telemetry APIs retain their own contracts.

## Constraints

- **ALWAYS** show a trace or span to the user as a Studio link (`[<first 8 chars>](<url>)`), never a bare id. Format, workspace key and host: [`orq-trace-format`](../orq-trace-format/SKILL.md).
- **NEVER** run an experiment without a structured dataset. Check if a suitable one exists first; if not, offer to generate one with `orq-generate-synthetic-dataset`.
- **NEVER** use generic "helpfulness" or "quality" evaluators. Build criteria from error analysis.
- **NEVER** bundle 5+ criteria into one evaluator. One evaluator per failure mode.
- **NEVER** re-run an experiment without making a specific, documented change first.
- **NEVER** jump to a model upgrade before trying prompt fixes, few-shot examples, and task decomposition.
- **ALWAYS** fix the prompt before building an evaluator — many "failures" are underspecified instructions.
- **ALWAYS** use Binary Pass/Fail per criterion, not Likert scales.
- A 100% pass rate means your eval is too easy, not that your system is perfect — target 70-85%.
- **ALWAYS** follow [Comparing Agents Head-to-Head](#comparing-agents-head-to-head) when two or more agents are ranked against each other: same dataset, same evaluators, one run.

**Why these constraints:** Evaluators that bundle criteria produce uninterpretable scores. Generic evaluators miss application-specific failure modes. Re-running without changes wastes budget and creates false confidence.

## Companion Skills

- `orq-build-agent` — create and configure orq.ai agents
- `orq-build-evaluator` — design judge prompts for subjective criteria
- `orq-analyze-traces` — build failure taxonomies from production traces
- `orq-generate-synthetic-dataset` — generate diverse test scenarios
- `orq-build-benchmark` — turn the team's own work (codebase, tickets, docs) into a benchmark; its paired-gap method decides winners here too
- `orq-improve-agent` — analyze and rewrite prompts using a structured guidelines framework
- `evaluatorq` — the code-based counterpart to this skill: write the experiment as a Python (or TypeScript) script when the platform UI cannot express it, including any comparison that involves an agent built outside orq.ai
- **orq-cli** — the same platform operations from a shell, for anything that must run again without an agent present (CI, cron, scripts, bulk): auth via `ORQ_API_KEY`, `-o json` output. See its "MCP tools or the CLI?" table before choosing.

## When to use

- "run an experiment", "evaluate my agent", "measure quality"
- User has a dataset and evaluators ready to test
- User wants to compare prompt variations or model configurations
- User wants to A/B test an optimization
- User wants to compare agents head-to-head or benchmark them side-by-side — orq.ai agents, agents from other frameworks, or a mix ("compare agents", "which agent is better")
- User needs to measure improvements after prompt or agent changes
- User wants end-to-end evaluation of agents, deployments, conversations, or RAG pipelines

## When NOT to use

- **Only need a dataset, with no experiment to run?** → Use `orq-generate-synthetic-dataset`
- **Only need an evaluator, with no experiment to run?** → Use `orq-build-evaluator`
- **Building a benchmark from the team's own work (codebase, tickets, docs)?** → Use `orq-build-benchmark`
- **Don't know what's failing?** → Use `orq-analyze-traces` first
- **Just need to optimize a prompt?** → Use `orq-improve-agent`
- **Need code in the loop?** → Use `evaluatorq`. Reach for it when the thing under test is a single function or framework agent rather than a platform entity (a comparison that includes a framework agent stays here: see Comparing Agents Head-to-Head, script path), when scoring needs custom Python (schema checks, cost, latency, a code-defined `llm_jury()` panel), when you want to re-score a past run's recorded outputs without regenerating them (`ExperimentInput` + `inference=False`), or when the evaluation has to run in CI. It still reports to orq.ai → Experiments when `ORQ_API_KEY` is set, so the results land in the same place as a platform experiment.

## Workflow Checklist

Copy this to track progress:

```
Experiment Progress:
- [ ] Phase 1: Analyze — understand the system, collect traces, identify failure modes
- [ ] Phase 2: Design — create dataset + evaluator(s)
- [ ] Phase 3: Measure — run experiment, collect scores
- [ ] Phase 4: Act — analyze results, classify failures, file tickets
- [ ] Phase 5: Re-measure — re-run after improvements
```

## Done When

For a comparison, only the last bullet applies. Otherwise:

- Experiment completed with results visible in orq.ai Experiment UI
- All P0 improvements from the action plan implemented and re-measured
- No regressions from previous run (or regressions documented and accepted)
- Action plan delivered with prioritized improvements (P0/P1/P2)
- Tickets filed (if requested) with evidence and success criteria
- **Comparison:** every agent verified invocable beforehand, all agents scored in one run by the same evaluator(s), and a winner named or called a tie, with the next step defined.

## Specialized Methodology

Identify the system type and read the appropriate resource for deep methodology:

- **Agent / tool-calling pipeline:** See [resources/agent-evaluation.md](resources/agent-evaluation.md)
- **Multi-turn conversation:** See [resources/conversation-evaluation.md](resources/conversation-evaluation.md)
- **RAG pipeline:** See [resources/rag-evaluation.md](resources/rag-evaluation.md)

For API reference (MCP tools + HTTP fallback): See [resources/api-reference.md](resources/api-reference.md)

**Legacy or v3 MCP?** `get_agent` (v3: `agents_retrieve`): call the name the session offers, whatever the server is called; with both, v3 first, legacy for what v3 lacks. `orq mcp` is v3 without `finder_search_entities`. Detection and arguments: [`mcp-versions.md`](../orq-shared/resources/mcp-versions.md).

For common mistakes to avoid: See [resources/anti-patterns.md](resources/anti-patterns.md)

## Comparing Agents Head-to-Head

Use this section when the question is "which of these is better?" for two or more agents: two orq.ai agents, two versions of one agent, an orq.ai agent against an external agent (LangGraph, CrewAI, OpenAI Agents SDK, Vercel AI SDK, any callable or endpoint), or external agents against each other. The five phases below still apply, with the changes listed here.

### How to compare fairly

A ranking is only worth reading when the agents differ in the one thing you are testing. Hold everything else equal:

- **Same model, unless the model is the question.** Otherwise you measure the model, not the framework, instructions or tools.
- **Same dataset, and every query answerable by every agent.** A question only one agent has the tool for decides the ranking before the run starts. Mix computation, tool-dependent and multi-step questions so one strength does not carry the average.
- **Expected outputs that favour no agent.** Never write a reference from one agent's mock or hardcoded data. For answers that change over time, write correctness criteria, not a specific value.
- **Same evaluators for every agent.** Word the evaluator around factual correctness, not "compared to the reference", which rewards whichever agent phrases its answer like the reference (see [gotchas](../evaluatorq/resources/gotchas.md)). The evaluator sees only the agent's answer, never its name.
- **Every agent verified before the run.** Call each one on its own first. For orq.ai agents, browse keys with `search_entities` (v3: `finder_search_entities`; on `orq mcp` without legacy: `agents_list`, paged to the end) and `type: "agent"`, then verify with the **run key** over REST or SDK, not the MCP ([run-key preflight](../orq-shared/resources/run-key-preflight.md)); on a 404, ask the user, since the key may be scoped to another project. For external agents, check the import path or endpoint and call it once.
- **One run, not one run per agent.** All agents share one experiment run, so they see the same rows and evaluators and land in one comparison table.

### What changes in the phases

- **Phase 1:** skip trace sampling. Record each agent's name and how it is invoked (orq.ai key, or framework plus import path or endpoint), and derive failure modes from the task spec or a small pilot of every agent on the same rows. Trace-based error analysis is optional.
- **Phase 2:** look for a suitable dataset first. If there is none, offer to generate one with `orq-generate-synthetic-dataset` and pass on the fairness rules above; never write datapoints inline in a script. Use at least 8 datapoints, target 10-30 on either path. Evaluators follow Phase 2 step 6: binary, one per failure mode, built with `orq-build-evaluator`.
- **Phase 4:** report with the comparison table under "Reading the result", and skip the action plan unless the user wants the losing agent improved.
- **Trials:** one trial per row. To measure run-to-run variance, repeat datapoints in the dataset (each repeat is its own row) instead of starting another run per agent.

### Where the run executes

| Agents in the comparison | Path |
|---|---|
| Every agent is an orq.ai agent | **Platform path:** Experiments API, no script |
| Any agent is external | **Script path:** `evaluatorq` script |

**Platform path.** Run the flow in [experiments-api.md](../orq-shared/resources/experiments-api.md) with `orq experiments`: one `agent` task column per agent in the same run, each evaluator added once so it scores every column, then execute and poll. Points specific to a comparison:

- Add an agent later by adding its column to this run and executing with `EXECUTE_SCOPE_PARTIAL`. Agent columns get a new column ID in each new run, so compare agents as columns in one run, not through `baseline_run_id` (experiments-api.md, "Rules for runs").
- Two versions of one agent: two columns with the same `agent_key` and different `agent_tag`, and a new experiment per check is simplest; in a new run, point the tagged columns back with `update-task` first (experiments-api.md, step 2).
- Read scores only after `RUN_STATUS_COMPLETED`, and handle failed cells as in [Failed cells](../orq-shared/resources/experiments-api.md#failed-cells).
- Pass rate per agent comes from `get-run-metrics` (`{task_column_id}_{evaluator_id}`, `.boolean.passed_rate`); check `.number.count` against the dataset size first. Cost and latency come from the per-row metric cells, not the `_orq_*` aggregates (experiments-api.md, step 5).

**Script path.** The platform cannot call an agent that lives in the user's code, so hand the script to the `evaluatorq` skill (it covers install, Python or TypeScript, and the single `evaluatorq()` call for all agents). Points specific to a comparison:

- One job per agent, from the per-framework [job patterns](../evaluatorq/resources/job-patterns.md).
- Load the dataset by ID and score with the orq.ai evaluators invoked by ID, so the platform and the script judge identically. Fill in every `<...>` placeholder before running.
- Results land in orq.ai → Experiments when `ORQ_API_KEY` is set. Read pass rates from the evaluatorq results table or the returned result. An external agent has no platform cost: report latency only if the job records it, and mark cost as unavailable otherwise.

### Reading the result

Rank by a paired per-row comparison, not by overall pass rates: list the rows where the agents disagree, and call a gap within noise a tie. At 8 rows one row is a 12.5-point swing. The method (`paired_row_gap`, `tied`) is in [orq-build-benchmark step 5](../orq-build-benchmark/SKILL.md#5-read-the-results); apply it per evaluator. On the script path, use `rubric_scores` and `paired_gap` from [orq-build-benchmark resources/evaluatorq-path.md](../orq-build-benchmark/resources/evaluatorq-path.md) on the returned result: call `rubric_scores(results, evaluator='<evaluator name>')` once per evaluator, then `paired_gap`. With three or more agents, per evaluator, take as leader the agent with the highest pass rate on the rows every agent completed, and run the paired gap of the leader against each other agent. Any agent tied with the leader shares first place. Name an overall winner only when one agent leads or ties on every evaluator; otherwise report the split by failure mode as the result.

Report one table per comparison, in place of the single-system template of step 11:

```
| Evaluator | Agent A pass rate | Agent B pass rate | Rows where they differ | Paired gap ± SE (shared rows) | Verdict |
|-----------|-------------------|-------------------|------------------------|-------------------------------|---------|
| [name]    | X% (scored/failed) | Y% (scored/failed) | n                      | +d ± se (m)                   | A / B / tie |

Per agent: median cost per row | median latency | Run: Z
```

Give the gap in percentage points (×100 for 0/1 scores, to match the pass rates). With three or more agents, list every agent's pass rate once above the table and replace the two agent columns with a `Pair` column (`leader vs X`), one row per pair.

Then go through Phase 4 steps 13-14 on the losing rows before naming a winner: a gap that comes from a dataset or evaluator issue is not a result. If one agent consistently underperforms, diagnose it with `orq-analyze-traces`, improve it with `orq-improve-agent`, and re-run the same comparison.

---

## orq.ai Documentation

Consult these docs as needed:

**Core:** [Datasets](https://docs.orq.ai/docs/datasets/overview) · [Experiments](https://docs.orq.ai/docs/experiments/overview) · [Evaluators](https://docs.orq.ai/docs/evaluators/overview) · [Evaluator Library](https://docs.orq.ai/docs/evaluators/library) · [Traces](https://docs.orq.ai/docs/observability/traces) · [Deployments](https://docs.orq.ai/docs/deployments/overview) · [Prompts](https://docs.orq.ai/docs/prompts/overview) · [Feedback](https://docs.orq.ai/docs/feedback/overview) · [Analytics](https://docs.orq.ai/docs/analytics/dashboards) · [Annotation Queues](https://docs.orq.ai/docs/administer/annotation-queue)

**Agent:** [Agents](https://docs.orq.ai/docs/agents/overview) · [Agent Studio](https://docs.orq.ai/docs/agents/agent-studio) · [Tools](https://docs.orq.ai/docs/tools/overview) · [Tool Calling](https://docs.orq.ai/docs/proxy/tool-calling)

**Conversation:** [Conversations](https://docs.orq.ai/docs/conversations/overview) · [Thread Management](https://docs.orq.ai/docs/proxy/thread-management) · [Memory Stores](https://docs.orq.ai/docs/memory-stores/overview)

**RAG:** [Knowledge Bases](https://docs.orq.ai/docs/knowledge/overview) · [KB in Prompts](https://docs.orq.ai/docs/knowledge/using-in-prompt) · [KB API](https://docs.orq.ai/docs/knowledge/api)

### Key Concepts

- **Datasets** contain Inputs, Messages, and Expected Outputs (all optional)
- **Experiments** run model generations against datasets, measuring Latency, Cost, and TTFT
- **Evaluator types:** LLM (AI-as-judge), Python (custom code), JSON (schema), HTTP (external API), Function (pre-built), RAGAS (RAG-specific)
- **Experiment tabs:** Runs (compare iterations), Review (individual responses), Compare (models side-by-side)
- **Agents** can have executable tools in experiments — HTTP, Python, data fetching
- **Traces** show step-by-step tool interactions: tool names, args, payloads, responses
- **LLM evaluators** access conversation history and KB results via `{{input.all_messages}}` and `{{input.retrievals}}` (v4.14+). The legacy `{{log.retrievals}}` is the same variable renamed, but `{{log.messages}}` is **not** `{{input.all_messages}}` — it omits the graded turn. Canonical list: `skills/orq-build-evaluator/resources/judge-prompt-template.md` §6.
- **Prompts** support versioning; **Deployments** expose versions to the API

## Prerequisites

- **orq.ai MCP server** connected, legacy or v3
- A target LLM deployment/agent on orq.ai to evaluate. For a comparison: every agent invocable (orq.ai key, import path or endpoint); the script path also needs `ORQ_API_KEY` and the evaluatorq install (see `evaluatorq`, Installation)

---

## Steps

### Phase 1: Analyze — Understand What to Evaluate

Comparing agents? Follow "What changes in the phases" in [Comparing Agents Head-to-Head](#comparing-agents-head-to-head) instead of sampling traces.

1. **Clarify the target system.** Ask the user:
   - What LLM deployment/agent are we evaluating?
   - What is the system prompt / persona / task?
   - What does "good" look like? What does "bad" look like?
   - Are there known failure modes already?
   - **What type of system is it?** (general LLM, agent, multi-turn conversation, RAG, or combination)

2. **Collect or generate evaluation traces.** Two paths:

   **Path A — Real data exists:** Sample diverse traces from production. Target ~100 traces covering different features, edge cases, and difficulty levels.

   **Path B — No real data yet:** Use the `orq-generate-synthetic-dataset` skill with the structured approach: define 3+ dimensions of variation → generate tuples (20+ combinations) → convert to natural language → human review at each stage.

3. **Error analysis.** For each trace:
   - Read the full trace (input + output, intermediate steps if agentic)
   - Note what went wrong (open coding — freeform observations)
   - Identify the **first upstream failure** in each trace
   - Group failures into structured, non-overlapping failure modes (axial coding)

4. **Prioritize failure modes.** For each, decide:
   - **Fix the prompt first?** (specification failure — ambiguous instructions)
   - **Code-based check?** (regex, assertions, schema validation)
   - **LLM-as-Judge?** (subjective/nuanced criteria that code can't capture)

### Phase 2: Design — Create Dataset and Evaluator(s)

5. **Create the evaluation dataset** on orq.ai:
   - Look for a suitable existing dataset first: `search_entities` (v3: `finder_search_entities`; on `orq mcp` without legacy: `datasets_list` with `search`) and `type: "dataset"`. If there is none, offer to generate one with `orq-generate-synthetic-dataset`; otherwise create it with `create_dataset` (v3: `datasets_create`) and `create_datapoints` (v3: `datasets_create_datapoints`, where `datapoints` becomes `items`)
   - Each datapoint: `input` (user message), `reference` (expected behavior), and relevant context
   - Include diverse scenarios: happy path, edge cases, adversarial inputs
   - **Minimum 8 datapoints** for a first pass; target 50-100 for production
   - Tag datapoints by category/dimension for slice analysis
   - For multi-turn: use the **Messages** column for conversation history
   - For RAG: include correct source chunk IDs in the reference
   - When `orq-improve-agent` hands over `evidence` + `passing` ids, build the regression dataset from those traces: the evidence traces are the failures to fix, the passing traces guard against regressions

6. **Design evaluator(s).** For each failure mode needing LLM-as-Judge:
   - **Invoke the `orq-build-evaluator` skill** for detailed judge prompt design
   - Key principles (non-negotiable):
     - **Binary Pass/Fail** per criterion (NOT Likert scales)
     - **One evaluator per failure mode** (do not bundle)
     - **Few-shot examples** in the prompt (2-8 from training split)
     - **Structured JSON output** with "reasoning" before "answer"
   - Create the evaluator on orq.ai with `create_llm_eval` (v3: `evals_create`, every argument inside `body` with `type: "llm_eval"` and `mode: "single"`)
   - Select a capable judge model (gpt-4.1 or better to start)

7. **If using a composite score** (pragmatic shortcut for early iterations):
   - Acknowledge this deviates from best practice
   - Plan to decompose into separate binary evaluators as the eval matures

### Phase 3: Measure — Run the Experiment

8. **Create and run the experiment.** Comparing agents? Pick the platform or script path in [Comparing Agents Head-to-Head](#comparing-agents-head-to-head) first. Use the Experiments API by default, through `orq experiments` as in [experiments-api.md](../orq-shared/resources/experiments-api.md): create the experiment on the dataset, add task columns (`prompt` or `agent`), add evaluator columns by ID, `execute-run` with `EXECUTE_SCOPE_FULL`, and poll the run until `RUN_STATUS_COMPLETED`, `RUN_STATUS_FAILED` or `RUN_STATUS_CANCELED`. It is repeatable from a script or CI, takes an orq.ai agent as the task, runs several prompt configurations side by side in one grid, and compares a new run against this one.
   - For a quick one-off from chat, the legacy `create_experiment` MCP tool is fine: link the dataset and evaluator(s), pick prompt models or agent keys, and queue it with `auto_run`. It cannot add columns to an existing run, re-run only failed cells, compare against a baseline run or page through cells, so switch to the API for any of those.
   - v3 has no one-call tool. Its tools are the Experiments API itself, so run the steps above as tool calls: `experiments_create` (`display_name`, `dataset_id`, and `project_id` when the API key spans several projects, from `projects_list`; returns `experiment_id` and `selected_run_id`), `experiments_create_task` per column, `experiments_create_eval` per evaluator (`evaluator_id`), `experiments_execute_run` with `scope: "EXECUTE_SCOPE_FULL"`. The legacy limits do not apply. Arguments: [mcp-versions.md](../orq-shared/resources/mcp-versions.md#creating-an-experiment).
   - On the API, retry failed cells once with `EXECUTE_SCOPE_PARTIAL`, then handle what still fails as in [Failed cells](../orq-shared/resources/experiments-api.md#failed-cells). On legacy MCP, check the run for errored datapoints in `get_experiment_run` and rerun the experiment. On v3, read them with `experiments_query_run` and retry with `experiments_execute_run` and `scope: "EXECUTE_SCOPE_PARTIAL"`.

9. **Collect results.**
   - API: `orq experiments get-run-metrics` for pass rates (0 to 100) and averages per task column, and `query-run` for per-row evaluator scores, task outputs, and the candidate's own cost and latency (see experiments-api.md step 5). Do not report `_orq_cost` and `_orq_latency` as the candidate's cost (experiments-api.md explains why).
   - MCP: use `list_experiment_runs` (v3: `experiments_list_runs`, where `sheet_id` becomes `experiment_id`) to find the latest run, then `get_experiment_run` for detailed per-datapoint scores. On v3 that is two calls with `experiment_id` and `run_id`: `experiments_get_run` for status and cell counts, `experiments_query_run` for the rows. v3 also has `experiments_get_run_metrics` for the pass rates.
   - Extract per-datapoint scores and overall metrics, and note the run cost for budget tracking.
   - On a re-run (step 18), create a new run in the same experiment and read its metrics with `baseline_run_id` set to the previous run, so the deltas come from the API instead of hand comparison. This works for prompt columns only; for agent columns see experiments-api.md, "Rules for runs".

### Phase 4: Act — Analyze Results, Plan Improvements, File Tickets

10. **Analyze results systematically:**
    - Sort scores to identify weakest areas
    - Look for patterns: which categories/dimensions score lowest?
    - Compare against threshold (if defined)
    - Identify the top 3-5 actionable improvements

11. **Present results.** For a single system, ALWAYS use this exact template (Score is the pass rate for a binary evaluator; for a comparison use the table under "Reading the result" instead):

    ```
    | # | Scenario | Score | Category | Flag |
    |---|----------|-------|----------|------|
    | 1 | [worst]  | X     | ...      | ...  |
    | 2 | ...      | X     | ...      | ...  |
    | N | [best]   | X     | ...      | ...  |

    Average: X | Cost: $Y | Run: Z
    ```

12. **If previous runs exist**, show a comparison:

    ```
    | Scenario | Run 1 | Run 2 | Delta |
    |----------|-------|-------|-------|
    | ...      | 6     | 8     | +2    |
    | ...      | 9     | 7     | -2 ⚠️ |
    ```

    Flag any **regressions** (score decreased from previous run).

13. **Error analysis on low scores.** Read the actual traces behind the lowest-scoring datapoints. For each:
    - What was the input?
    - What did the LLM output?
    - What was the expected/reference behavior?
    - What specifically went wrong?

14. **Classify each failure:**

    | Category | Description | Action |
    |----------|-------------|--------|
    | **Specification failure** | LLM was never told how to handle this | Fix the prompt |
    | **Generalization failure** | LLM had clear instructions but still failed | Needs deeper fix |
    | **Dataset issue** | Test case or reference is flawed | Fix the dataset |
    | **Evaluator issue** | Judge scored incorrectly (false fail) | Fix the evaluator |

15. **Apply the improvement hierarchy** (cheapest effective fix first):

    **P0 — Quick Wins (minutes to hours):**
    Clarify prompt wording · Add few-shot examples · Add explicit constraints · Strengthen persona · Add step-by-step reasoning

    **P1 — Structural Changes (hours to days):**
    Task decomposition · Tool description improvements · Validation checks · RAG tuning

    **P2 — Heavier Fixes (days to weeks):**
    Model upgrade · Expand eval dataset · Improve evaluator · Fine-tuning (last resort)

16. **Generate the action plan.** ALWAYS use this exact template:

    ```markdown
    # Action Plan: [Experiment Name]
    **Run:** [run ID] | **Date:** [date] | **Average Score:** [X] | **Cost:** $[Y]

    ## Summary
    - [1-2 sentence overview]
    - [What's working well]
    - [What needs improvement]

    ## Priority Improvements

    ### P0 — Fix Now
    1. **[Title]** — [1-line description]
       - Affected: [which datapoints/scenarios]
       - Evidence: [scores and failure description]
       - Fix: [specific change to make]

    ### P1 — Fix This Sprint
    2. **[Title]** — [1-line description]
       ...

    ### P2 — Plan for Next Sprint
    3. **[Title]** — [1-line description]
       ...

    ## Re-run Criteria
    - [ ] All P0 items completed
    - [ ] All P1 items completed (or deprioritized)
    - [ ] Dataset updated (if applicable)
    - [ ] Evaluator updated (if applicable)
    ```

17. **File tickets.** Ask the user where to track improvements. Options: markdown file, GitHub issues, or skip.

    **Ticket structure:**
    ```
    Title: [P0/P1/P2] [Action verb] [specific thing]
    Priority: Urgent (P0) / High (P1) / Medium (P2)

    ## Problem
    [What's failing and evidence from experiment]

    ## Proposed Fix
    [Specific, testable change]

    ## Success Criteria
    [What the re-run score should look like]

    ## Evidence
    - Datapoints affected: [list]
    - Current scores: [list]
    - Run ID: [id]
    ```

    Create a "Re-run experiment" ticket blocked by all improvement tickets.

### Phase 5: Re-measure — Close the Loop

18. **After improvements are made**, re-run:
    - Verify improvement tickets are resolved
    - Update dataset if new test cases were added
    - Update evaluator if criteria changed
    - On the API, create a new run in the same experiment (it copies the columns), change only the documented thing, execute it, and read metrics with `baseline_run_id` set to the previous run
    - On legacy MCP, run a new experiment with the same setup and compare results to the previous run(s) by hand. On v3, do as on the API: `experiments_create_run`, `experiments_execute_run`, then `experiments_get_run_metrics` with `baseline_run_id`
    - File new tickets if regressions or new issues appear

19. **Track progress over time:**

    ```
    | Run | Date | Model | Avg Score | Cost | Key Changes |
    |-----|------|-------|-----------|------|-------------|
    | 1   | ...  | ...   | 7.75      | $0.005 | Baseline |
    | 2   | ...  | ...   | 8.50      | $0.005 | Improved system prompt |
    | 3   | ...  | ...   | 9.00      | $0.008 | Added adversarial cases |
    ```

---

## Decision Trees

### "Should I fix the prompt or build an evaluator?"

```
Is the LLM explicitly told how to handle this case?
+-- NO -> Fix the prompt. This is a specification failure.
|         Re-run. If it still fails -> generalization failure.
+-- YES -> Is this failure catchable with code (regex, assertions)?
           +-- YES -> Build a code-based check.
           +-- NO -> Is this failure persistent across multiple traces?
                     +-- YES -> Build an LLM-as-Judge evaluator.
                     +-- NO -> Might be noise. Add more test cases first.
```

### "Should I upgrade the model?"

```
Have you tried:
+-- Clarifying the prompt? -> NO -> Do that first.
+-- Adding few-shot examples? -> NO -> Do that first.
+-- Task decomposition? -> NO -> Do that first.
+-- All of the above? -> YES -> Is the failure consistent?
|   +-- YES -> Model upgrade may help. Test 2-3 models on a small subset.
|   +-- NO -> Add more test cases. Inconsistency suggests noise.
+-- Is cost a constraint?
    +-- YES -> Consider model cascades (cheap first, escalate if unsure).
    +-- NO -> Upgrade to most capable model and re-evaluate.
```

### "When is the eval good enough?"

```
Is the average score above your threshold?
+-- NO -> Keep improving (follow the action plan).
+-- YES -> Check:
           +-- Any individual scores below threshold? -> Fix those.
           +-- Dataset diverse enough (100+ traces, 3+ dimensions)? -> If not, expand.
           +-- Adversarial cases covered (3+ per attack vector)? -> If not, add them.
           +-- Evaluator validated (TPR/TNR > 85%)? -> If not, validate.
           +-- All checks pass? -> Ship it. Set up production monitoring.
```

---

## Best Practice Reminders

**Dataset:** Use structured generation (dimensions → tuples → natural language). Include adversarial test cases. Test both complex and simple inputs. For multi-turn: use Messages column + perturbation scenarios. For RAG: map questions to source chunks.

**Evaluator:** Binary Pass/Fail over numeric scales. One evaluator per failure mode. Validate the judge (TPR/TNR on held-out data). Fix prompts before building evals. For RAG: start with RAGAS library, then build custom judges.

**Execution:** Start with the most capable judge model. Record everything (run ID, model, cost, date, dataset version). Compare apples to apples. For single-system agent evaluation: 3-5 trials per task (a comparison runs one trial per row, see Trials above). For conversations: test increasing lengths (5, 10, 20+ turns).

**Results:** Look at lowest scores first. Slice by category/dimension. Track cost per run. For agents: analyze transition failure matrix. For conversations: check position-dependent degradation. For RAG: check retrieval metrics before generation.

**Tickets:** One ticket per improvement. Block re-run ticket on all improvements. Include evidence and success criteria. Score on impact vs effort.

## Documentation & Resolution

**Lookup order: [`doc-resolution.md`](../orq-shared/resources/doc-resolution.md).** Live queries first — for this skill that means `mcp__orq-workspace__create_experiment` (v3: `experiments_create`), `get_experiment_run` (v3: `experiments_get_run`, `experiments_query_run`), `list_experiment_runs` (v3: `experiments_list_runs`), or the Experiments API (`orq experiments`, see [experiments-api.md](../orq-shared/resources/experiments-api.md)).

**orq tool broken, confusing or missing something?** After the task, offer to report it with the `submit_feedback` (v3: `feedback_submit`) MCP tool: [`report-a-problem.md`](../orq-shared/resources/report-a-problem.md).

