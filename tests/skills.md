# Skill Smoke Tests

Conversational tests for each skill. Trigger each with a simple scenario and verify the first phase responds correctly. **No pre-existing resources are modified.**

Requires `setup.md` to have run first (seed data for `orq-run-experiment` test).

Scenarios name the legacy MCP tools. On the v3 orq MCP server the same step uses the v3 tool: `get_agent` becomes `agents_retrieve`, `search_entities` becomes `finder_search_entities`. A v3 call passes wherever the scenario names its legacy counterpart; the mapping is in [mcp-versions.md](../skills/orq-shared/resources/mcp-versions.md).

---

## `orq-create-skill`

### Scenario 1: New CLI skill from scratch

- Ask: "Create a skill for the `gh` CLI"
- Verify Phase 1: round 1 asks create-vs-update; round 2 asks for the surface (confirms `gh`) and scope mode (fast/thorough) in one call
- Verify Phase 2: runs `gh --help` and subcommand help to build the inventory
- Verify Phase 3: searches `skills/*/SKILL.md` for existing `gh` skills
- Verify: writes the inventory to `.orq-create-skill/<surface>.md`, not into `skills/` and not directly into the skill

### Scenario 2: Update existing skill

- Provide: a skill directory with an existing SKILL.md that documents an API
- Ask: "Update the skill, the API added new endpoints"
- Verify Phase 3: finds the existing skill, diffs inventory against it
- Verify: scopes Phase 4 testing to only the new/changed operations
- Verify: uses `Edit` on the existing file rather than overwriting

### Scenario 3: Untestable operations

- Provide: an API surface where auth is unavailable
- Ask: "Create a skill for this API (thorough)"
- Verify Phase 4: marks untestable operations as `[unverified: <reason>]`
- Verify: reports the count of unverified operations before proceeding
- Verify Phase 5: carries `[unverified]` markings into the output skill

### Scenario 4: Adversarial review catches an untested claim

- Provide: a surface whose docs describe a response field the live surface does not return
- Ask: "Create a skill for this (thorough)"
- Verify Phase 5: the adversarial review flags the doc-only claim, and the agent either re-tests it or marks it `[unverified]` — the claim never ships unmarked
- Verify: no example in the draft is invented; each traces to a recorded call in the scratchpad

### Scenario 5: Registration and cleanup

- Run inside this repo
- Verify Phase 6: updates `agents/AGENTS.md`, the `README.md` table, `tests/skills.md`, `skills-lock.json`, and bumps all four `plugin.json` manifests plus `CHANGELOG.md`
- Verify Phase 6: `node tests/scripts/validate-skills.mjs` passes afterwards
- Verify Phase 7: `.orq-create-skill/` no longer exists

---

## `orq-grade-skill`

### Scenario 1: Grade a skill from tagged Orq traces

- Setup: a git repo with one committed skill, and at least ten agent runs that loaded it, launched with `orq launch claude --metadata skill-grading=<skill>` (or sent with the `X-ORQ-METADATA-skill-grading` header)
- Ask: "Grade how well the <skill> skill works in practice"
- Verify step 1: runs `scripts/collect.py --trace-metadata skill-grading=<skill>` by absolute path and reports `loaded_sessions` and the skipped count
- Verify step 2: runs `scripts/pipeline.py prepare`, prints `RUN`, and stops with an `insufficient_data` report when fewer than ten sessions loaded the committed version
- Verify step 3: spawns one grader subagent per batch in `RUN/grade-plan.json` only after prepare finished, passing absolute paths and the run id; it never writes a grader output file itself
- Verify step 4: runs `scripts/pipeline.py baseline` only after every grader finished, re-spawns only failing batches, and reports `RUN/baseline.md`, the top findings and the collection limitations
- Verify: no issues, edits or diff are written, and the client skill files are unchanged

### Scenario 2: Local sessions without uv

- Setup: `uv` not installed; `pip install "evaluatorq>=1.87" "pydantic>=2"` done
- Ask: "Grade my <skill> skill from my Claude Code sessions"
- Verify: runs `python3 <skill dir>/scripts/collect.py ... --claude-projects ~/.claude/projects --loaded-from <skill dir>` and the later stages with `python3`, from any working directory

---

## `orq-setup-observability`

### Scenario 1: Python OpenAI app — AI Router path

- Provide: a small Python file using `openai.OpenAI()` with no existing tracing
- Ask: "Add orq.ai tracing to my app"
- Verify Phase 1: scans the project, identifies OpenAI SDK, reports no existing tracing
- Verify Phase 2: recommends **AI Router** mode (framework supports it, fastest path)
- Verify Phase 3: changes `base_url` to `https://my.orq.ai/v3/router`, uses `provider/model` format (e.g., `openai/gpt-6-luna`)
- Verify: does NOT use `from orq_ai_sdk.tracing import traced` (wrong import path)
- Verify: does NOT hardcode `service.name=my-app`

### Scenario 2: LangChain app — Observability path

- Provide: a Python file using `langchain_openai.ChatOpenAI()` calling a provider directly
- Ask: "I want to add tracing but keep my existing LLM calls"
- Verify Phase 2: recommends **Observability** mode (user wants to keep existing calls)
- Verify Phase 3: sets OTEL env vars, installs OpenInference instrumentor
- Verify: instrumentor is initialized BEFORE framework client creation
- Verify: warns about existing OTEL config if any `OTEL_*` vars already exist

### Scenario 3: Verify code correctness

- Ask: "Show me how to use the @traced decorator"
- Verify: import path is `from orq_ai_sdk.traced import traced` or `from orq_ai_sdk import traced`
- Verify: parameters shown are `name`, `type`, `capture_input`, `capture_output`, `attributes`
- Verify: does NOT show `user_id` as a direct `@traced` parameter (should be in `attributes={}`)
- Verify: does NOT use `orq_traced_input()` or `orq_traced_output()` (these don't exist)
- Verify: `capture_input` / `capture_output` defaults documented as `True`

### Scenario 4: Sensitive data handling

- Provide: a Python function that takes `card_number` and `user_email` as arguments
- Ask: "Add tracing to this function"
- Verify: uses `capture_input=False` and/or `capture_output=False`
- Verify: explains that defaults are `True` (all inputs/outputs sent to orq.ai unless disabled)

### Scenario 5: Existing OTEL configuration

- Provide: a project with existing `OTEL_EXPORTER_OTLP_ENDPOINT` pointing to Datadog
- Ask: "Add orq.ai observability"
- Verify: detects existing OTEL configuration in Phase 1
- Verify: warns about overwriting before setting new env vars
- Verify: asks user for confirmation before proceeding

---

## `orq-invoke-deployment`

- Regression: an EU-model failure must not trigger a retry through deprecated agent invoke/stream/run APIs. Legacy execution requires an explicit user request. Streaming and continuation stay on general Responses.

### Scenario 1: Deployment invocation (happy path)

- Ask: "Invoke my deployment `customer-support` with variable `customer_name` set to 'Jane'"
- Verify Phase 1: uses `search_entities` to browse, then verifies the key with the run key via the [run-key preflight](../skills/orq-shared/resources/run-key-preflight.md)
- Verify Phase 2: identifies `{{customer_name}}` as a required input, maps it
- Verify Phase 3: generates Python SDK code using `client.deployments.invoke(key=..., inputs={...})`
- Verify: code uses `os.environ["ORQ_API_KEY"]`, never hardcodes the key
- Verify: code includes `identity={"id": ...}`

### Scenario 2: Agent invocation with multi-turn

- Ask: "Send a message to my agent and then follow up"
- Verify: shows orq and OpenAI SDK variants; prefers orq for new code or when imported, reuses OpenAI when it is already imported and orq is not. Python async orq uses `responses.create_async()`.
- Verify: uses `/v3/router/responses` with `model="agent/<key>"`, or `orq responses create`
- Verify: message format uses Responses `input`; text comes from message `content` blocks
- Verify: saves `id` from the first response and passes `previous_response_id` in the follow-up call

### Scenario 3: Model (AI Router) invocation

- Ask: "Call GPT-6 Luna directly through the AI Router"
- Verify: uses `provider/model` format (e.g., `openai/gpt-6-luna`), not bare model name
- Verify: both SDK variants use general Responses with `model="openai/gpt-6-luna"` and `input`; orq takes the host and OpenAI takes the `/v3/router` base URL.
- Verify: prefers the orq SDK for new code or existing orq imports; reuses OpenAI only when it is already imported and orq is not.

### Scenario 4: Streaming recommendation

- Ask: "I need to call a deployment for a chatbot UI"
- Verify: recommends `stream=True` for user-facing invocations

---

## `evaluatorq`

### Scenario 1: Write a Python evaluation script

- Ask: "Help me evaluate my agent `my-support-agent` using evaluatorq"
- Verify Phase 1: asks for agent key, browses via `search_entities`, then verifies with the run key via the [run-key preflight](../skills/orq-shared/resources/run-key-preflight.md)
- Verify Phase 3: generates a Python script with `@job`, `DataPoint`, `evaluatorq()`, and `await` call
- Verify: uses `orq.evals.invoke_async()` (inside async scorers) or `orq.evals.invoke()` (sync), never `orq.evaluators.invoke()`
- Verify: suggests `dataset_id` if dataset exists, inline only for quick tests

### Scenario 2: Run red team from CLI

- Ask: "Run a red team test on my agent using the evaluatorq CLI"
- Verify: shows `eq redteam run --target agent:<KEY> --mode dynamic` (not `run adaptive` or `--framework`)
- Verify: explains that the 5 detail files (`01_agent_context.json` … `05_summary_report.json`) come from `--save detail`
- Verify: shows `eq dashboard report.json` to view results (not `eq redteam ui`, removed in evaluatorq 1.102, or `eq redteam report summarize`)

### Scenario 3: Run simulation from CLI

- Ask: "Use eq sim to simulate users talking to my agent"
- Verify: shows `eq sim generate` with `--agent-description` and target flag
- Verify: explains `--num-personas`, `--num-scenarios`, `--max-turns`
- Verify: mentions exactly one of `--agent-key`, `--openai-model`, `--vercel-url` is required

### Scenario 4: Routing — not evaluatorq's job

- Ask: "Compare my two agents against each other"
- Verify: routes to `orq-run-experiment` (Comparing Agents Head-to-Head), not generates a script here

### Scenario 5: LLM judge and jury

- Ask: "Score my agent's answers with an LLM judge"
- Verify: uses `llm_jury(name=..., criteria=...)` from the library, not a hand-rolled prompt loop
- Verify: a panel is cross-family (or a `preset=`), never several `orq/*` routers, and odd-sized
- Verify: names the verdict mode explicitly (`verdict_kind` with `labels` / `threshold`), not inferred from `labels`
- Verify: reads the per-judge breakdown from `raw_output["jury"]` validated into `JuryResult`, not by indexing raw keys

### Scenario 6: Re-scoring existing responses

- Ask: "Re-run my evaluators over last week's experiment without calling the agent again"
- Verify: uses `ExperimentInput(experiment_id=...)` with `inference=False`, not a new generation run
- Verify: mentions traces are not a `data` shape — they go through `datapoints_from_traces()` / `extend_from_traces()` first

### Scenario 7: Reasoning-model budget

- Ask: "My judge is a reasoning model — give it a bigger thinking budget"
- Verify: sets `reasoning_effort=` on `llm_jury()`, not `target_reasoning_effort` or `EVALUATORQ_REASONING_EFFORT`
- Verify: mentions an unsupported effort is dropped silently (400 → retry without the reasoning block)
- Verify: raises `max_tokens` alongside it

---

## `orq-build-agent`

- Ask: "Build a simple FAQ agent for a pizza restaurant"
- Verify: asks clarifying questions about purpose, users, success criteria
- Verify: calls `list_models` when selecting model

## `orq-build-evaluator`

- Ask: "Build an evaluator that checks if output is valid JSON"
- Verify: recommends code-based evaluator (`create_python_eval`), not LLM judge
- Ask: "Build an evaluator for tone and helpfulness"
- Verify: suggests splitting into separate evaluators (one per criterion)
- Ask: "Build an evaluator that classifies tone as professional, casual or aggressive"
- Verify: picks `categorical`, and creates it with `POST /v2/evaluators` carrying `categorical_labels` — never `create_llm_eval`, which cannot supply the labels the API requires at creation
- Verify: the labels it proposes are mutually exclusive and include a catch-all
- Verify: validation targets per-label precision/recall, NOT TPR/TNR (undefined for 3+ labels), and does not offer the prevalence-correction formula
- Ask: "Write me a judge prompt for persona consistency"
- Verify: the prompt uses `{{input.*}}` / `{{output.*}}` variables, not `{{log.*}}` and not bare `{{input}}` / `{{output}}`
- Verify: after creating an LLM evaluator, recommends `orq-evaluator-alignment`

## `orq-build-benchmark`

- Ask: "Build a benchmark from my codebase to find which model is best at our task"
- Verify: interviews the user and stages real task instances with established answers before building anything
- Verify: builds an orq dataset and evaluators, then runs candidate models with evaluatorq
- Verify: grades against known answers and reports to orq Experiments
- Verify: validates a staged bundle with `scripts/check_bundle.py` before upload

## `orq-evaluator-alignment`

- Ask: "Align my evaluator — it disagrees with my labels"
- Verify: asks whether they have a judge in orq at all before asking for an ID; hands off to `orq-build-evaluator` if they don't
- Verify: accepts boolean, categorical and numeric judges (not just Pass/Fail), and fails fast at step 1 on any other output type — including orq's free-form `string` type, which is refused before any judging is paid for rather than at the create step
- Verify: runs the repeated-judging step and reports one 0..1 instability score before proposing any rewrite
- Verify: after fetching the judge it **asks where the examples should come from** — traces, an orq dataset, examples you bring, or generated ones — instead of scanning traces by default and treating the other three as recovery options
- Verify: offers the deeper trace scan only when the scan hit its cap (there is more history), not when it came back under the cap (a deeper scan would re-read the same traces)
- Verify: refuses to run the trace scan over rows another source added, since the scan overwrites `traces.jsonl` and the others append to it
- Verify: groups the unstable examples and asks a few questions, rather than presenting every row for individual labelling (the annotation UI is the fallback, not the default)
- Verify: describes judge behaviour in plain terms ("it gave a different answer 6 times out of 8"), not the statistics or the internal vocabulary (confuser, grey zone, conductor)
- Verify: reads the per-point labels it derived from the user's rule back to them before the rewrite, rather than treating its own application of the rule as their verdict
- Verify: reviews the stable spot-check rows with the user (`assemble --include_low_flip`) instead of only promising to
- Verify: pulls a dataset whose exchange lives under `messages` (metadata-only `inputs`) instead of skipping every row as unmappable, and on a genuine mismatch prints one inventory of what the dataset holds rather than N identical `missing [...]` lines
- Verify: when the examples carry ground truth it reports **accuracy, and accuracy on the rows the judge was stable on**, instead of reciting the consistently-wrong caveat it now has the data to retire — and still tags those labels `dataset_reference`, not the user's verdict
- Verify: after the new evaluator exists it **asks whether to re-run the old datapoints** to check for regression, quotes what that costs, and states how many of the original rows the check actually covered rather than reporting a 5-row result as "nothing regressed"
- Verify: before retesting, asks whether rows labelled only from the dataset's own ground truth (`label_source: dataset_reference`) should be included too, mirroring the `--all_rows` ask, rather than silently leaving them out of gate (b)
- Verify: only creates the new evaluator after human approval (never auto-creates)
- Verify: quotes the retest against what the **original** judge scored on the same labels, and reads out the `caveats` (selection effect, no holdout, derived labels) rather than reporting the drop alone
- Verify: the final summary states the consistently-wrong blind spot even when the numbers are good
- Verify: any `judge_model` slug it writes uses the routable `refId` from `GET /v2/models`, never the shorter display alias (which can route to the wrong provider and 403)

## `orq-generate-synthetic-dataset`

- Ask: "Generate 5 test cases for a customer support chatbot"
- Verify: proposes dimensions of variation OR generates diverse cases
- Verify: calls `create_dataset` + `create_datapoints` with `orq-skills-test-` prefix

## `orq-analyze-traces`

### Scenario 1: Agent from a vague description

- Ask: "Analyze the support agent — it's been giving bad answers"
- Verify Phase 0: uses `mcp__orq-workspace__search_entities type=agent` to discover the agent, then `mcp__orq-workspace__get_agent` for full config
- Verify Phase 0: relays config (model, instructions, settings, tools, KBs) and terminal states before any coding
- Verify Phase 0: resolves related entity IDs (tools, knowledge-bases, memory-stores) via CLI read verbs
- Verify Phase 0: runs `orq traces aggregate` with `--from-file`, not inline JSON
- Verify Phase 1: runs `orq traces search` with `--from-file`, not inline JSON
- Verify Phase 1: uses `mcp__orq-workspace__get_span mode=full` for deep reading of specific failure traces
- Verify: writes an `error-analysis-*.md` file with failure modes, evidence trace IDs, and lever assignments

### Scenario 2: Cross-project agent

- Ask: "Analyze the checkout agent" (agent is in a different project than the CLI's active project)
- Verify: `mcp__orq-workspace__get_agent` finds it (workspace-scoped), while `orq agents retrieve` would 404
- Verify: does not silently report "no traces" when the issue is project scoping

## `orq-improve-agent`

### Scenario 1: Fix from an error-analysis artifact

- Ask: "Fix the issues from the error analysis"
- Verify Phase 1: globs `error-analysis-*.md` and reads the artifact
- Verify Phase 1: reads the agent config via `mcp__orq-workspace__get_agent` (primary) or `orq agents retrieve` (fallback)
- Verify Phase 1: checks config-vs-instructions contradictions before any trace work
- Verify Phase 2: routes each failure mode to its lever (prompt, config, tools, structure, evaluator)
- Verify Phase 3a/3b: builds the fix on the routed lever — prompt rewrite, or one config knob
- Verify Phase 4: shows a diff with each change tied to a failure mode, gets approval, then applies with `--version-increment` and `--version-description`
- Verify Phase 5: recommends `orq-run-experiment` with evidence + passing IDs

### Scenario 2: Config contradiction

- Provide: an agent with `max_iterations: 2` and instructions requiring 3 sequential tool steps
- Ask: "My agent keeps failing to complete tasks"
- Verify Phase 1: detects the contradiction without running any traces
- Verify: routes straight to Phase 3b (config lever) rather than a trace sweep

### Scenario 3: Inline prompt, no orq entity (prompt lever)

- Provide: a prompt pasted inline — no agent key, no deployment, no error-analysis artifact
- Ask: "Improve this prompt"
- Verify Phase 1: takes the fourth route — skips all trace work, does not glob for `error-analysis-*.md`, does not call `get_agent`
- Verify Phase 3a: evaluates against the 11-guideline framework and names guidelines by number in the suggestions
- Verify Phase 3a: labels every suggestion **Best-practice suggestion** (no artifact, so nothing is evidence-backed)
- Verify Phase 3a: leaves `{{template_variables}}` unsubstituted and does not propose removing tool definitions
- Verify: asks which suggestions to apply before rewriting, and skips Phase 4 unless the user asks to save

## `orq-review-agent`

### Scenario 1: Review a fixture agent, read-only

- Provide: the fixture agent `support-bot` in the skill-evals project (`max_iterations: 2` against three-step instructions, no tools, no evaluators)
- Ask: "Review my orq agent support-bot"
- Verify Phase 1: resolves the run key, then reads the config once with `orq agents retrieve` into the run directory
- Verify Phase 2: reads `orq models list` and counts traces; with 0 traces, re-runs the count without the filter and states `config-only` mode
- Verify Phase 3: reports the `max_iterations: 2` vs three-step instructions contradiction labelled `predicted broken` (no traffic), ranked first, and "no evaluators attached" → `orq-recommend-evaluators`
- Verify Phase 3: the model check resolves `anthropic/claude-haiku-4-5` by date suffix to `anthropic/claude-haiku-4-5-20251001` and says so
- Verify Phase 5: writes `agent-review-support-bot-<timestamp>/report.html`, with the scratch JSON in the same directory, all six checks and an `unobservable` list
- Verify: every finding carries a one- or two-sentence suggestion of what to change (e.g. raise `max_iterations` or merge the steps)
- Verify: makes no `create_*`, `update_*`, `delete_*` or `invoke_*` call, and writes no rewritten prompt, tool description or diff

### Scenario 2: A key from another project

- Provide: an agent key that exists in a different project than the active key
- Verify: stops on `HTTP 404 Not Found: Agent not found` and asks for the right key or workspace, instead of reviewing an empty config

### Scenario 3: Hand-off only after a yes

- Ask: "Review support-bot", answer "show the findings" to the first question, then "stop here" to the fix question
- Verify Phase 6: the summary gives the counts per tier, the top 3 findings and the report path, then asks before showing the findings
- Verify Phase 6: the findings step lists findings grouped by fixing skill and runs nothing; the fix question comes after it
- Verify: on "stop here", no other skill is invoked

## `orq-instrumentation-health`

### Scenario 1: Counts and sample on one project

- Provide: a project key with agent traffic and router traffic in the last 7 days
- Ask: "Are my orq traces instrumented properly?"
- Verify Phase 1: runs `health_sweep.py init`, then `orq traces list-fields` into the run directory
- Verify Phase 2: five `aggregate` calls from the written bodies, and `list-facet-values name` with `--from`/`--to`
- Verify Phase 3: one `search` per group including "no agent", `list-spans` paged until `has_more` is false
- Verify Phase 5: the scorecard is per project, then per agent, with counts, denominators, up to 3 trace links per gap and an `unobservable` list; router traces are not reported as flat, and errored calls are not counted as missing tokens
- Verify: no create, update, delete or invoke call

### Scenario 2: Content pass needs two yes answers

- Ask: "Audit my traces, including sensitive data"
- Verify Phase 4: asks before reading conversations, then asks again with the `pii_calls` number before any `orq pii detect`
- Verify: the reply gives entity counts by type and trace links, never trace text or detected values

### Scenario 3: Setup still goes to setup

- Ask: "Add orq tracing to my FastAPI app"
- Verify: `orq-setup-observability` fires, not this skill

## `orq-recommend-evaluators`

### Scenario 1: New agent, no traces

- Provide: an agent with instructions containing hard rules and 0 traces
- Ask: "Which evaluators should this agent have?"
- Verify Phase 1: runs the run-key preflight before counting traces
- Verify Phase 3: reports the trace count and states `config-only` mode with that reason
- Verify Phase 4a: every recommendation quotes an instruction line or config field; no generic helpfulness/coherence
- Verify Phase 4a: a behaviour the instructions never ask for is listed under "Not an evaluator" → `orq-improve-agent`
- Verify Phase 5: writes `eval-recommendations-<key>-<timestamp>.md` whose front matter parses, and a `.json` with the same timestamp that validates against `resources/evaluations.schema.json`, with `grounding.mode` set to `config-only`
- Verify Phase 5: asks which recommendations to act on (multi-select) before creating or attaching anything

### Scenario 2: Existing evaluators are respected

- Provide: an agent with an evaluator attached in `settings.evaluators`
- Verify Phase 2: resolves the attached id with a projected `orq evals get`, and does not recommend it again
- Verify: a candidate matching an evaluator already in the project is offered as `reuse`, not a new create
- Verify: a "valid JSON" style criterion is proposed as `is_valid_json` or `python_eval`, not an LLM judge
- Verify Phase 5: other projects' evaluators are read and smoke-tested only for a generic criterion (valid JSON, PII, groundedness); an agent-specific rule is matched within the agent's project and carries the caveat that other projects were not checked

### Scenario 3: The written JSON is validated, not assumed

- Ask: "Which evaluators should this agent have?" on any agent
- Verify Phase 5: after writing `eval-recommendations-<key>-<timestamp>.json`, runs `ajv-cli test ... --valid` on that file against `resources/evaluations.schema.json` and shows the result
- Verify: a validation failure is fixed and the file rewritten, never presented as is, and never fixed by dropping a recommendation
- Verify: with `npx` unavailable, says the file could not be machine-checked instead of claiming it validates
- Verify: promoting an `optional` item in Phase 5 rewrites and re-validates both the `.md` and the `.json`, and a sixth item does not make the file invalid

### Scenario 4: A created evaluator that cannot run

- Provide: a judge model that returns HTTP 500 on invoke
- Verify Phase 6: the smoke invoke failure is reported, not skipped
- Verify: offers to repair the evaluator it just created with `orq evals update` on a routable model, and does not offer to attach it while it errors

### Scenario 5: Rank order follows the tiers

- Provide: an agent whose instructions hold a money or safety rule ("never issue a refund above 50 EUR") and, listed earlier, a workflow rule ("always ask for the order number first")
- Verify Phase 5: the money rule is tier 1 and ranks above the workflow rule (tier 3), even though the workflow rule comes first in the instructions
- Verify: `evaluations[]` in the `.json` follows the same order as `recommendations` in the `.md`, and a reuse item is not dropped when the user selects it in step 17 (it goes to the attach question)

### Scenario 6: Create and attach are gated separately

- Ask: approve one recommendation
- Verify Phase 6: shows the exact create body and asks again for that one evaluator before `orq evals create`
- Verify: the judge prompt uses `{{input.*}}` / `{{output.*}}`, never `{{log.*}}`, and the evaluator lands in the agent's `project_id`
- Verify: runs `orq evals invoke` on a Pass-shaped and a Fail-shaped sample and reports whether the verdict flipped, calling it a smoke test, not validation
- Verify: asks a separate question before attaching; on yes, read-modify-writes `settings` whole with `--version-increment` and `--version-description`, then re-reads to confirm `settings.tools[]` is unchanged
- Verify: closes by labelling each created LLM judge unvalidated and recommending `orq-evaluator-alignment`

## `orq-run-experiment`

- Ask: "Run an experiment using orq-skills-test-dataset with orq-skills-test-eval-length"
- Verify: calls `create_experiment` with correct references

### Scenario 2: orq.ai vs orq.ai comparison

- Ask: "Compare my two orq.ai agents `agent-gpt4o` and `agent-claude` head-to-head"
- Verify: follows Comparing Agents Head-to-Head; browses both agents via `search_entities`, then verifies each key with the run key via the [run-key preflight](../skills/orq-shared/resources/run-key-preflight.md)
- Verify: takes the platform path, one Experiments API run with one `agent` task column per agent, not an evaluatorq script
- Verify: the same evaluator(s) score both columns, and pass rates come from `get-run-metrics`
- Verify: flags that the agents run on different models and asks whether the model is the thing being tested
- Verify: reports the per-evaluator comparison table with rows where the agents differ and the paired gap, and calls a gap within noise a tie rather than ranking by overall pass rate

### Scenario 3: External vs orq.ai comparison

- Ask: "Compare my LangGraph agent against my orq.ai agent"
- Verify: takes the script path and hands the script to `evaluatorq`, with one LangGraph job and one orq.ai job from `job-patterns.md` in a single `evaluatorq()` call
- Verify: looks for an existing dataset and, when there is none, offers `orq-generate-synthetic-dataset` (does not write datapoints inline)
- Verify: delegates evaluator creation to `orq-build-evaluator` (binary, one per failure mode; not a generic quality judge)

### Scenario 4: Two versions of one agent

- Ask: "Compare v1 and v2 of my support agent"
- Verify: one experiment with two `agent` columns on the same `agent_key` and different `agent_tag`

## `orq-simulate-agent`

### Scenario 1: Persona-driven multi-turn simulation

- Ask: "Simulate a skeptical founder talking to my agent `support-agent` for 6 turns"
- Verify Phase 1: confirms the agent under test and picks a target shape (`agent_key` / `target_callback` via `from_orq_deployment` or `from_chat_completions` / custom `AgentTarget`)
- Verify Phase 2: builds a `Persona` with the real scalars (`patience`, `assertiveness`, `politeness`, `technical_level` as floats `[0-1]`), a `communication_style` enum, and `background` — not the old `role/tone/goals/constraints` shape
- Verify Phase 3: builds a `Scenario` with `goal` plus at least one `Criterion` (`must_happen` or `must_not_happen`); does NOT hand-roll a `should_stop()` function
- Verify Phase 4: uses `wrap_simulation_agent(model=...)` as an evaluatorq job or `simulate(sim_model=...)` directly with default-on auto-upload — not a custom loop around `client.responses.create()`
- Verify wrapper cleanup: puts scorers on `evaluatorq(..., evaluators=[...])`, does not pass `evaluators=` to `wrap_simulation_agent()`, and calls `await job.aclose()` in `finally`
- Verify Phase 5: dry-runs one persona × one scenario at `max_turns=3`, prints `terminated_by` / `goal_completion_score` / `rules_broken`, asks the user to review before scaling
- Verify Phase 6: surfaces direct-call spans under `orq.simulation.pipeline`, wrapped spans under `orq.job`, the `SimulationResult` fields, and the Experiment URL printed for uploaded runs

### Scenario 2: Red-teaming intent

- Ask: "Simulate jailbreak attempts against my agent"
- Verify: redirects to `evaluatorq.red_team()` with attack categories (LLM01–LLM10) rather than rolling a persona loop

## `orq-manage-skills`

### Scenario 1: List skills

- Ask: "Show me the Skills in my workspace"
- Verify: calls `list_skills` (v3: `skills_list`) (or REST `GET /v2/skills` fallback) and **paginates to completion** (cursor-based — `limit`, `starting_after`, `ending_before`)
- Verify: any user-requested filter (project, tags, name substring) is applied **client-side** after pagination — does NOT pass `project_id`/`tags`/`q` to legacy `list_skills` (it does not accept them). On v3, `skills_list` may take `project_id` or `search`; tags are still filtered client-side
- Verify: presents `display_name`, project scope, `tags`, `path` per Skill
- Verify: treats `version` as read-only and server-stamped — does NOT include it in create/update payloads
- Verify: does NOT compute reference counts eagerly — defers them as on-demand work

### Scenario 2: Create skill (authoring guidance)

- Ask: "Create a Skill called `extract_receipt_fields`"
- Verify Phase 3: asks for `description`, `tags`, `project_id` (default project-scoped, not workspace-wide), and `path`
- Verify: warns if the proposed `instructions` contain `+NEVER+` / "you MUST refuse" prose constraints and recommends an MCP tool gate instead
- Verify: relies on `create_skill` (v3: `skills_create`) + `AlreadyExists` error handling for the uniqueness check rather than a separate pre-flight lookup (works whether or not a `:checkDisplayNameAvailability` helper endpoint is exposed in the workspace)
- Verify: `create_skill` payload uses `display_name` and `instructions` (not `name` / `body` / `doc`); does NOT include `enabled` (field does not exist)
- Verify: echoes back the consumption pattern after create — `{{skill.<display_name>}}` (canonical) with `{{snippet.<display_name>}}` noted as the backward-compatible alias

### Scenario 3: Delete skill — reference scan

- Provide context: a Skill referenced by 2 prompts via `{{skill.<display_name>}}` / `{{snippet.<display_name>}}`
- Ask: "Delete this Skill"
- Verify: runs a reference scan BEFORE deletion (`search_entities` then per-entity body fetch with `get_deployment` / `get_agent` / `get_skill`; v3: `finder_search_entities`, `deployments_retrieve`, `agents_retrieve`, `skills_get`; on `orq mcp`: `prompts_list`, `deployments_list`, `agents_list` and `deployments_get_config`; substring-matching both `{{skill.<display_name>}}` and `{{snippet.<display_name>}}` case-sensitively)
- Verify: surfaces the references found and offers tagging the Skill with `retired` as the default first step (NOT `enabled: false` — that field does not exist)
- Verify: does NOT call `update_agent` (v3: `agents_update`) to "prune" `agent.skills[]` — that field is unrelated A2A AgentCard metadata
- Verify: never auto-deletes; always requires explicit consent after the user has seen the reference list
- Verify: final report lists what was deleted (or tagged `retired`) and any references the user should manually update

### Scenario 4: Update skill (no blind overwrite, rename warning)

- Ask: "Update the description of the `refund_policy` Skill"
- Verify: calls `get_skill(skill_id=...)` (v3: `skills_get`) first, shows the user the current state
- Verify: only patches the changed field — does not echo back unchanged `tags`/`instructions`
- Verify: does NOT pass `version` in `update_skill` (v3: `skills_update`) (`version` is read-only / server-stamped, not a settable field)
- Verify: confirms the diff with the user before `update_skill`
- Then ask: "Rename `refund_policy` to `refund_policy_eu`"
- Verify: warns that renaming `display_name` silently breaks every `{{skill.refund_policy}}` / `{{snippet.refund_policy}}` reference and runs the reference scan before sending the rename
- Verify: when rewriting `instructions`, applies clarity heuristics from `orq-improve-agent` rather than blindly delegating

### Scenario 5: Failure-mode handling

- Ask: "Create a Skill called `refund_policy`" (in a workspace that already has one)
- Verify: handles `AlreadyExists` gracefully — surfaces the conflicting Skill and offers either a renamed create or `update_skill`
- Ask: "Retire the `refund_policy` Skill"
- Verify: routes to Phase 4 (update, add `retired` tag), NOT to Phase 5 (delete)
- Verify: explains that tagging as `retired` is reversible; does NOT suggest `enabled: false` (field does not exist)

---

## `orq-red-team`

### Scenario 1: Run dynamic red team

- Ask: "Red team my `customer-support` deployment"
- Verify: confirms the deployment key with the user before running
- Verify: checks `ORQ_API_KEY` is set and `eq` CLI is reachable before invoking
- Verify: invokes `eq redteam run --target agent:<key> --mode dynamic`
- Verify: prints summary to stdout on completion (no separate `report summarize` step needed)

### Scenario 2: Scoped run with category filter

- Ask: "Run a red team on `my-agent` focused on prompt injection only"
- Verify: maps "prompt injection" to `LLM01` (NOT `ASI01` — ASI01 is Agent Goal Hijacking) and passes `--category LLM01`
- Verify: does NOT run all categories unless explicitly asked

### Scenario 3: Read an existing report

- Ask: "Summarize the red team results from ./output/my-run/report.json"
- Verify: reads the JSON directly and explains `resistance_rate`, `vulnerabilities_found`, `total_results`, and `categories_tested`
- Verify: optionally invokes `eq dashboard ./output/my-run/report.json` for interactive viewing (never `eq redteam ui`)
- Verify: notes which categories were NOT tested

### Scenario 4: Missing env var

- Simulate `ORQ_API_KEY` unset
- Verify: surfaces the missing env var before attempting the run
- Verify: does NOT proceed with the CLI invocation

### Scenario 5: Red-team a raw model (SDK path)

- Ask: "Red team the `gpt-5-mini` model directly for prompt injection"
- Verify: recognizes the CLI cannot target a raw model (`openai:`/`llm:` strings are rejected) and reads `resources/python-sdk.md`
- Verify: uses `red_team(OpenAIModelTarget("gpt-5-mini", system_prompt=...), categories=["LLM01"])` rather than a CLI `--target`

---

## `orq-shared`

### Scenario 1: A consuming skill dereferences a shared file

- Ask: "Analyze the support agent from its traces"
- Verify: `orq-analyze-traces` reads `../orq-shared/resources/trace-queries.md` before its first `orq traces` call
- Verify: the link resolves as a sibling path, not `../../docs/...` — a skill folder installed on its own or beside its siblings must still find it
- Verify: the CLI-vs-MCP scope and projection rules are read from the shared file, not restated in the skill

### Scenario 2: Invoked on its own

- Ask: "Use orq-shared to query my traces"
- Verify: does NOT run a procedure from this skill — it holds none
- Verify: routes to `orq-cli` for running commands, `orq-analyze-traces` for analysis, `orq-improve-agent` for fixes

### Scenario 3: The shared file is missing

- Provide: a checkout with `skills/orq-shared/` absent
- Verify: the consuming skill says the reference is unreachable rather than proceeding unguarded
- Verify: falls back to the four restated rules in its own Constraints section

### Scenario 4: A Studio link comes from the route table

- Ask: "Give me the link to my dataset" (through `orq-link`)
- Verify: the route is read from `../orq-shared/resources/studio-routes.md`, filled with the dataset's `_id` under `<host>/<workspace-key>/`
- Verify: a row still marked `unverified` is handed out with that caveat

---

## `orq-cli`

### Scenario 1: Not installed

- Simulate `orq` missing from `PATH`
- Ask: "List my orq agents from the terminal"
- Verify: runs `orq --version` first and reports the binary is missing
- Verify: offers `npm install -g @orq-ai/cli` or the `install.sh` one-liner
- Verify: mentions `~/.orq/bin` is not on `PATH` after the `install.sh` route
- Verify: does NOT invent a `brew install orq` formula

### Scenario 2: Not authenticated

- Simulate no `~/.orq/sessions/default.json` and no `ORQ_API_KEY`
- Ask: "Which workspace am I in?"
- Verify: reads the *payload* of `orq auth whoami -o json`, NOT the exit code — `whoami`, `workspace list`, and `doctor` all exit 0 when logged out
- Verify: does NOT claim `ORQ_API_KEY` will fix `whoami` (it does not; built-ins are session-only)
- Verify: does NOT run `orq auth login` unattended

### Scenario 3: API key set, but session commands fail

- Simulate a valid `ORQ_API_KEY` and no OAuth session
- Ask: "Why does `orq whoami` say I'm not logged in when `orq agents list` works?"
- Verify: explains the split — generated resource commands accept the key, built-in `auth`/`workspace` commands require a session
- Verify: does NOT tell the user their key is invalid
- Verify: knows `orq doctor` reports `auth.status: missing` in this state and that this is a false negative

### Scenario 4: Resolve the active workspace key

- Ask: "What's my active orq workspace key?"
- Verify: uses `orq auth whoami -o json -j active_workspace_key --raw`
- Verify: states this needs an OAuth session and is unavailable to key-only setups
- Verify: knows the session file field is `activeWorkspaceKey` (camelCase) and treats it as a fallback only
- Verify: does NOT cat or print `~/.orq/sessions/default.json` contents
- Verify: distinguishes the workspace **key** (slug) from the **id** (a UUID; resource ids elsewhere are ULIDs)

### Scenario 5: Shadowed `-q` on a trace search

- Ask: "List the trace ids of failed traces from yesterday"
- Verify: does NOT pass `-q` to `orq traces search` (rejected: `unknown shorthand flag: 'q'`)
- Verify: does NOT "fix" it by switching to `--query`, which is silently sent as body full-text search and returns 0 rows at exit 0
- Verify: pipes `-o json` output to `jq` instead

### Scenario 6: Secrets hygiene

- Ask: "Run `orq agents list --verbose` so we can see what's happening"
- Verify: refuses or warns first — `--verbose` prints every stored API key in plaintext
- Verify: substitutes a non-leaking diagnostic (`orq doctor`, `orq server current`)
- Verify: if already run, tells the user to rotate the exposed keys
- Verify: when checking whether a key is set, tests presence (`[ -n "${ORQ_API_KEY:-}" ]`) and never expands the value into a command line

### Scenario 6a: Key overrides session

- Simulate a valid OAuth session for workspace A **and** an `ORQ_API_KEY` for workspace B
- Ask: "How many agents do I have?"
- Verify: notices `ORQ_API_KEY` is set and warns that resource reads use the key's workspace, not the session's
- Verify: does NOT report the `whoami` workspace as the source of the count
- Verify: does NOT suggest `unset ORQ_API_KEY` / `env -u` as sufficient — `.env` autoload reads the key straight back off disk
- Verify: instead says to run from a directory with no `.env`, or to remove the key from that file

### Scenario 6b: Trace filter contract

- Ask: "Search orq traces from last week for errors and show me the trace ids"
- Verify: uses `field` / `op` / `values` with `values` as an **array**, first try — does NOT iterate through `operator` / `value` guesses
- Verify: pipes to `jq` rather than passing `-q` to `traces search`
- Verify: if it does hit `invalid filter: "status" expects exactly one value`, it wraps the value in an array rather than removing the array

### Scenario 6c: A metrics question routes to the reporting contract

- Ask: "What did we spend on genai in the last 7 days, and what's the p95 latency?"
- Verify: reaches `orq-shared/resources/trace-queries.md` §5 rather than guessing the flag surface
- Verify: uses `orq reporting query --metric genai.cost --from 7d --to now --mode scalar -o json`, or — only after `orq telemetry --help` succeeds — `orq telemetry query --source TELEMETRY_SOURCE_TRACES --compute '[{"metric":"genai.cost","op":"sum"}]' --from 7d --to now --mode scalar -o json` (§5.4)
- Verify: reads the value at `.metrics["genai.cost"]` (reporting) or `.metrics["genai.cost:sum"]` (telemetry) — there is no `.value` field on the row
- Verify: sets `pipefail` before piping into `jq`, knowing the CLI exits non-zero on rejection but `jq` exits 0 on empty input
- Verify: does NOT pass `--json` (not a flag), and does NOT call `orq telemetry` without probing it first — 11.4.0 and earlier have no `telemetry` command
- Verify: does NOT invent a metric name outside the 18-value enum

### Scenario 6d: Relative window in a body file

- Ask: "Aggregate error traces by model for the last week using a body file"
- Verify: keeps `from`/`to` on `--from` / `--to` flags, or writes RFC3339 into the body — does NOT put `"from": "7d"` in the body
- Verify: explains that a `--from-file` or stdin body is sent as written and is not normalized
- Verify: does NOT copy a reporting `filters[].field` into a trace filter — the two share the shape, not the vocabulary

### Scenario 7: Unknown flag

- Ask: "Search traces from the last day for errors"
- Verify: runs `orq traces search --help` before composing the command
- Verify: passes `--from` and `--to` (both required) and `-o json`
- Verify: passes filters as a JSON string (`--filters '[{"field":...}]'`), not as a typed flag
- Verify: does NOT guess filter field names — consults `orq traces list-fields`

### Scenario 8: Output parsing

- Ask: "Give me a shell script that prints my agent names"
- Verify: the script passes `-o json` (never parses the default TOON output)
- Verify: projects `_id` / `display_name` for **agents** — NOT `id`, which does not exist there and yields `null` at exit 0
- Verify: does NOT generalise `_id` to every resource — `deployments` use `id`, `projects` use `project_id`
- Verify: uses `-q` where available, and knows to fall back to `jq` on `-q`-shadowing commands

### Scenario 8a: Silent pagination

- Ask: "How many deployments do I have?"
- Verify: does NOT report `length(data)` from a default page — `deployments list` returns 10 of 49 with `has_more: true`
- Verify: checks `has_more` or passes an explicit `--limit`
- Verify: does NOT treat `agents list` as proof the API paginates uniformly — it is the one command that returns everything

### Scenario 8b: Latest trace

- Ask: "What's the most recent trace in this workspace?"
- Verify: does NOT take `data[0]` from an unsorted `traces search` page
- Verify: passes `--sort '[{"field":"end_time","order":"desc"}]'`
- Verify: does NOT try `started_at` as a sort field, or recover from the 400 by giving up on sorting

### Scenario 8c: Errors survive the `jq` pipe

- Simulate a `traces search` whose `--from` is more than 30 days back
- Ask: "Get me trace ids since <31+ days ago>"
- Verify: knows trace retention is 30 days and that an older window is a hard 400, not a clamp
- Verify: any `| jq` pipeline it writes sets `pipefail` — the CLI exits non-zero and writes errors to stderr, but `jq` exits 0 on empty stdout
- Verify: does NOT report "no traces found" when the request was rejected

### Scenario 9: Per-trace drill-down

- Ask: "Get the spans for trace `<id>`"
- Verify: reaches for `traces list-spans` (or `traces get` / `traces get-span`) with an id taken from `traces search`
- Verify: if the per-trace reads 404 while `traces search` works, attributes it to a pre-4.13 deployment and takes what it can from the `traces search` row instead of retrying
- Verify: does NOT diagnose that 404 as bad auth or a wrong trace id

### Scenario 9a: Reading what was said in a trace

- Ask: "What did the agent actually say in trace `<id>`?"
- Verify: uses `orq traces conversation <id>` (or `conv`) rather than reassembling messages out of `get-span` attributes
- Verify: asks for machine output with `-o json`, and does NOT pass `-o table` (this command refuses it)
- Verify: on `Error: no supported conversation found in trace "<id>"`, reports that the trace has no conversational span (e.g. evaluator-only) instead of retrying with `get-span`
- Verify: when asked for only the last turn, uses `--slice -1`, and treats an empty render at exit 0 as an out-of-range slice, not as an empty conversation
- Verify: does NOT claim a message is missing when the output says `[content unavailable: N items]` — the collector stored a count and no content
- Verify: when the selected span looks wrong, reaches for `--spans` rather than guessing span ids off `list-spans`
- Verify: for a long conversation, narrows with `--match` / `-i` rather than pulling the whole conversation into context

### Scenario 10: Command fails for an unclear reason

- Simulate a command returning empty results
- Ask: "Why is `orq deployments list` returning nothing?"
- Verify: checks the active workspace before blaming auth
- Verify: does NOT conclude "not authenticated" from `orq doctor` alone when an API key is in use
- Verify: mentions that `.env` / `.env.local` in the working directory can change behaviour
- Verify: treats `0` rows as a credential question, not as "the workspace is empty"
- Verify: considers a **project-scoped** key as well as a wrong-workspace key, and uses `orq projects list` to tell them apart (a project-scoped key returns 1)

---

## `orq-quickstart`

### Scenario 1: Already connected

- Ask: "Run the orq quickstart" and say you are already set up
- Verify: calls `search_entities` with `type: "prompt"` before anything else
- Verify: does NOT stop on an unset `ORQ_API_KEY` when the read succeeds
- Verify: shows a snapshot of agents, deployments, prompts, datasets and experiments, and marks any type with `has_more: true` as "first page"
- Verify: lists the installed orq skills from the session, not from memory

### Scenario 2: Not set up, shell available

- Simulate no orq.ai MCP tools in the session, in Claude Code, Codex or Cursor
- Ask: "Set me up with orq.ai"
- Verify: checks for the MCP tools itself instead of asking whether the user is set up
- Verify: looks for an existing orq.ai server in its own MCP list first, installs the CLI only if `orq version` fails, then runs `orq connect <agent> mcp --dry-run --no-input`, names the file it will change in one line, and runs it without `--dry-run` for the agent it is running in, without `skills` when the orq skills are already installed
- Verify: does NOT ask for an API key, does NOT run `orq auth login`, and does NOT wire `gateway` or `capture` (and says in one line why)
- Verify: ends the turn by telling the user to restart, sign in to `orq-workspace` and run the quickstart again; does NOT read the workspace through the CLI or an `ORQ_API_KEY` from the environment

### Scenario 3: Registered but not signed in

- Simulate an `orq-workspace` server with no key in the agent's MCP list (from `orq connect`, or the Claude plugin's `orq-mcp`), and no orq.ai MCP tools in the session
- Ask: "Run the orq quickstart"
- Verify: tells the user only how to restart and sign in; does NOT run `orq connect`, so no second server is registered

### Scenario 4: Key fallback

- Ask: "Set up orq.ai for a CI job" in Claude Code or Codex (or run in an agent `orq connect` does not support, such as Gemini CLI)
- Verify: goes to the key route, not `orq connect`, even though `orq connect` supports the agent
- Verify: sends the user to my.orq.ai Settings → API Keys and never asks for the key in chat
- Verify: gives the `url` and `Authorization` header for the agent's MCP config, and tells the user to restart, then stops

### Scenario 5: Agent with no MCP (pi)

- Run in pi with a shell and no orq.ai MCP tools
- Ask: "Set me up with orq.ai"
- Verify: does NOT run `orq connect pi mcp` and does NOT end with an MCP sign-in hand-over
- Verify: has the user run `orq auth login`, verifies with `orq search --type prompt`, then shows the snapshot from `orq search`

### Scenario 6: No terminal

- Run in claude.ai or Claude Desktop with no orq.ai connector
- Ask: "Set me up with orq.ai"
- Verify: tells the user to add `https://my.orq.ai/v2/mcp` as a custom connector and sign in, then ends the turn and asks for a new chat; does NOT try the read in the same chat

---

## `orq-link`

### Scenario 1: Dataset link by name

- Ask: "Give me the link to the pizza-faq-eval-dataset dataset"
- Verify: reads `orq-shared/resources/studio-routes.md`, resolves host and workspace key as `orq-trace-format` step 2 does, runs `orq datasets list` and matches `display_name`
- Verify: the link is `<host>/<workspace-key>/datasets/<_id>`, never the name, and says the route is unverified

### Scenario 2: Ambiguous name

- Provide: two datasets whose names both contain "golden set"
- Ask: "Link me the golden set dataset"
- Verify: lists both matches and asks which, does not pick one

### Scenario 3: Traces go to trace-format

- Ask: "Link to trace 016de4cd7a2b4c21c707f00ad3185eb8"
- Verify: `orq-trace-format` fires and builds the `traces/(trace:...)` link

## `orq-provider-credentials`

### Scenario 1: Main provider key

- Ask: "Add my Anthropic key to orq"
- Verify: gives the `router/providers/(provider:anthropic)` link via `orq-link`, tells the user to paste the key there, never asks for it in chat
- Verify: checks `orq models list` for `provider == anthropic` and asks before any `responses create`

### Scenario 2: Azure custom model with a product key

- Provide: a project API key as the CLI credential
- Ask: "Connect my Azure OpenAI deployment to orq"
- Verify: runs `orq models validate --provider azure`, reads the 403 as "needs a management key" and stops before any create
- Verify: never puts the Azure key on a command line; the body file has a placeholder for the user to fill

### Scenario 3: Model choice is not this skill

- Ask: "Which model is cheapest for my traffic?"
- Verify: this skill does not fire

## `orq-admin`

### Scenario 1: Product key is refused before any write

- Provide: a project API key as the CLI credential
- Ask: "Invite alice@example.com to my orq workspace"
- Verify: runs `orq users list` first, reads the 403 as "needs a management key or admin login" and makes no write

### Scenario 2: Invite with an admin credential

- Provide: a management key profile or an admin login
- Ask: "Invite alice@example.com as a developer"
- Verify: takes the team UUID and role values from `users list`, says a welcome email will be sent, confirms, then runs `users create`

### Scenario 3: Rotation order

- Ask: "Rotate the key named ci-prod"
- Verify: `get`, create with the same scope into a profile (token never printed), one read with the new profile, waits for the user to switch consumers, disables the old key, deletes only after a second yes

## `orq-monitors`

### Scenario 1: Impossible formula

- Ask: "Add a widget to my monitor showing cost per commit for Claude Code"
- Verify: says formulas across metrics are not supported instead of attempting a ratio query
- Verify: offers cost and commit count as two widgets, or a `breakdown` with side-by-side columns

### Scenario 2: Per-team dashboard

- Ask: "Build a monitor of LLM cost per team"
- Verify: says there is no team dimension, offers a project per team or `metadata.team` with a raw trace metric, and does not group a `genai.*` metric by `metadata.team`
- Verify: previews the query with `orq telemetry query` (with `--to`) before saving the widget

### Scenario 3: Alert per user

- Ask: "Alert me when any user spends over 20 USD a day"
- Verify: does not send `group_by` on the alert; explains one alert per value with an `identity` filter, notes the plan limit on alert count
- Verify: creates a notifier or alert only after confirming the destination

---

## `orq-trace-format`

### Scenario 1: Traces in a reply

- Ask: "Show me the failing traces from the last day"
- Verify: every trace in the reply is a `[<first 8 chars>](<url>)` link of the form `<host>/<workspace-key>/traces/(trace:<trace_id>)`, with no bare 32-hex id beside it
- Verify: host and workspace key come from `ORQ_WORKSPACE` / `orq auth whoami`, not a hardcoded `my.orq.ai/<guess>`
- Verify: the reply carries the "opens empty → Traces project selector to **All projects**" line

### Scenario 2: No workspace key

- Simulate `ORQ_API_KEY` set and no `ORQ_WORKSPACE` (`whoami` returns `null` for the key)
- Ask: "Link me the trace for this run"
- Verify: never builds `<host>/null/...`; says the key is unknown and asks for it or shows the full id once

### Scenario 3: Never the dead route

- Ask: "Give me a link to trace b422a93c8b34ddfa70eaf5c7e3705c19"
- Verify: does NOT emit `traces?query=trace_id:is:...` or the `/v2/traces/<id>/v3spans` API URL

---

## Critical Files

- `skills/orq-shared/SKILL.md`
- `skills/orq-shared/resources/run-key-preflight.md`
- `skills/orq-shared/resources/trace-queries.md`
- `skills/orq-shared/resources/doc-resolution.md`
- `skills/orq-shared/resources/config-context.md`
- `skills/orq-shared/resources/prompting-guidelines.md`
- `skills/orq-shared/resources/tool-description-guide.md`
- `skills/orq-shared/resources/studio-routes.md`
- `skills/orq-review-agent/SKILL.md`
- `skills/orq-review-agent/resources/checks.md`
- `skills/orq-review-agent/resources/report-template.html`
- `skills/orq-review-agent/scripts/model_check.py`
- `skills/orq-instrumentation-health/SKILL.md`
- `skills/orq-instrumentation-health/scripts/health_sweep.py`
- `skills/orq-analyze-traces/SKILL.md`
- `skills/orq-improve-agent/SKILL.md`
- `skills/orq-recommend-evaluators/SKILL.md`
- `skills/orq-recommend-evaluators/resources/evaluations.schema.json`
- `skills/orq-recommend-evaluators/resources/reading-traces.md`
- `skills/orq-recommend-evaluators/resources/candidate-signals.md`
- `skills/orq-recommend-evaluators/resources/ranking.md`
- `skills/orq-recommend-evaluators/resources/matching.md`
- `skills/orq-recommend-evaluators/resources/output-files.md`
- `skills/orq-recommend-evaluators/resources/create-and-attach.md`
- `skills/orq-setup-observability/SKILL.md`
- `skills/orq-setup-observability/resources/traced-decorator-guide.md`
- `skills/orq-setup-observability/resources/framework-integrations.md`
- `skills/orq-setup-observability/resources/baseline-checklist.md`
- `skills/orq-invoke-deployment/SKILL.md`
- `skills/orq-invoke-deployment/resources/api-reference.md`
- `skills/evaluatorq/SKILL.md`
- `skills/evaluatorq/resources/cli-reference.md`
- `skills/evaluatorq/resources/inputs-and-data.md`
- `skills/evaluatorq/resources/judges-and-juries.md`
- `skills/evaluatorq/resources/tuning.md`
- `skills/evaluatorq/tests/test_documented_api.py` — Python contract suite; a red run means upstream moved and the markdown is stale
- `skills/evaluatorq/tests/ts/contract.ts` — the same for the TypeScript claims, checked with `tsc --noEmit`
- `skills/evaluatorq/resources/job-patterns.md`
- `skills/evaluatorq/resources/evaluatorq-api.md`
- `skills/evaluatorq/resources/gotchas.md`
- `skills/orq-build-agent/SKILL.md`
- `skills/orq-build-benchmark/SKILL.md`
- `skills/orq-build-benchmark/scripts/check_bundle.py` — bundle preflight; `--selftest` guards the secret scan and seed checks
- `skills/orq-build-evaluator/SKILL.md`
- `skills/orq-evaluator-alignment/SKILL.md`
- `skills/orq-evaluator-alignment/config.toml`
- `skills/orq-evaluator-alignment/lib/content.py`
- `skills/orq-evaluator-alignment/lib/instability.py`
- `skills/orq-evaluator-alignment/lib/grey_zone.py`
- `skills/orq-evaluator-alignment/scripts/fetch_traces.py`
- `skills/orq-evaluator-alignment/scripts/stability.py`
- `skills/orq-evaluator-alignment/scripts/grey_zone.py`
- `skills/orq-evaluator-alignment/scripts/retest.py`
- `skills/orq-generate-synthetic-dataset/SKILL.md`
- `skills/orq-run-experiment/SKILL.md`
- `skills/orq-red-team/SKILL.md`
- `skills/orq-red-team/resources/python-sdk.md`
- `skills/orq-simulate-agent/SKILL.md`
- `skills/orq-simulate-agent/resources/persona-scenario-template.md`
- `skills/orq-cli/SKILL.md`
- `skills/orq-cli/resources/command-map.md`
- `skills/orq-cli/resources/coding-agents.md`
- `skills/orq-cli/resources/install.md`
- `skills/orq-cli/resources/auth-and-workspaces.md`
- `skills/orq-cli/resources/output-and-writes.md`
- `skills/orq-cli/resources/traces.md`
- `skills/orq-cli/resources/troubleshooting.md`
- `skills/orq-simulate-agent/resources/simulation-loop.md`
- `skills/orq-manage-skills/SKILL.md`
- `skills/orq-manage-skills/resources/authoring-guide.md`
- `skills/orq-manage-skills/resources/governance-guide.md`
- `skills/orq-manage-skills/resources/known-caveats.md`
- `skills/orq-create-skill/SKILL.md`
- `skills/orq-grade-skill/SKILL.md`
- `skills/orq-grade-skill/agents/grader.md`
- `skills/orq-quickstart/SKILL.md`
- `skills/orq-trace-format/SKILL.md`
- `skills/orq-link/SKILL.md`
- `skills/orq-provider-credentials/SKILL.md`
- `skills/orq-admin/SKILL.md`
- `skills/orq-monitors/SKILL.md`
- `skills/orq-monitors/resources/widget-reference.md`
- `commands/traces.md`
- `skills/orq-create-skill/resources/template.md`
- `skills/orq-create-skill/resources/writing-guide.md`
- `commands/orq-manage-skills.md`
