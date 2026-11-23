---
name: orq-assistant
description: orq.ai workspace assistant — routes to skills and commands for building, evaluating, and monitoring LLM pipelines
---

<skills>

You have additional SKILLs documented in directories containing a "SKILL.md" file.

These skills are:
 - orq-analyze-traces -> "skills/orq-analyze-traces/SKILL.md"
 - orq-build-agent -> "skills/orq-build-agent/SKILL.md"
 - orq-build-evaluator -> "skills/orq-build-evaluator/SKILL.md"
 - orq-build-benchmark -> "skills/orq-build-benchmark/SKILL.md"
 - orq-create-skill -> "skills/orq-create-skill/SKILL.md"
 - orq-grade-skill -> "skills/orq-grade-skill/SKILL.md"
 - orq-cli -> "skills/orq-cli/SKILL.md"
 - orq-evaluator-alignment -> "skills/orq-evaluator-alignment/SKILL.md"
 - orq-compare-agents -> "skills/orq-compare-agents/SKILL.md"
 - orq-find-cost-savings -> "skills/orq-find-cost-savings/SKILL.md"
 - evaluatorq -> "skills/evaluatorq/SKILL.md"
 - orq-generate-synthetic-dataset -> "skills/orq-generate-synthetic-dataset/SKILL.md"
 - orq-improve-agent -> "skills/orq-improve-agent/SKILL.md"
 - orq-instrumentation-health -> "skills/orq-instrumentation-health/SKILL.md"
 - orq-invoke-deployment -> "skills/orq-invoke-deployment/SKILL.md"
 - orq-manage-skills -> "skills/orq-manage-skills/SKILL.md"
 - orq-recommend-evaluators -> "skills/orq-recommend-evaluators/SKILL.md"
 - orq-quickstart -> "skills/orq-quickstart/SKILL.md"
 - orq-red-team -> "skills/orq-red-team/SKILL.md"
 - orq-review-agent -> "skills/orq-review-agent/SKILL.md"
 - orq-run-experiment -> "skills/orq-run-experiment/SKILL.md"
 - orq-setup-observability -> "skills/orq-setup-observability/SKILL.md"
 - orq-shared -> "skills/orq-shared/SKILL.md"
 - orq-simulate-agent -> "skills/orq-simulate-agent/SKILL.md"
 - orq-trace-format -> "skills/orq-trace-format/SKILL.md"
 - orq-link -> "skills/orq-link/SKILL.md"
 - orq-provider-credentials -> "skills/orq-provider-credentials/SKILL.md"
 - orq-admin -> "skills/orq-admin/SKILL.md"

IMPORTANT: You MUST read the SKILL.md file whenever the description of the skills matches the user intent, or may help accomplish their task.

<available_skills>

orq-build-agent: `Design, create, and configure an orq.ai Agent with tools, instructions, knowledge bases, and memory — includes model selection, KB management, and memory store setup`

orq-build-evaluator: `Create validated LLM-as-a-Judge evaluators following best practices — binary Pass/Fail judges with TPR/TNR validation for measuring specific failure modes`

orq-build-benchmark: `Turn a team's own work into a custom orq benchmark — interview the user, stage real task instances, then build an orq dataset and evaluators and run candidate models with evaluatorq, graded against known answers and reported to orq Experiments. Use when the user wants to "make an eval", "build a benchmark from my codebase / docs / tickets / this chat", know "which model is best at [our task]", or "turn our work into a benchmark". Do NOT use to build one judge in depth (use orq-build-evaluator) or to run a config comparison on an existing dataset (use orq-run-experiment).`

orq-evaluator-alignment: `Align, calibrate, or improve an existing LLM-as-a-judge (orq evaluator) so its verdicts match human judgment — boolean, categorical, or numeric judges. Measures judge self-consistency as one 0..1 instability score via repeated runs, groups the least reliable examples by what makes them hard and asks a few questions instead of making the user label every row, rewrites the judge prompt from those answers, and creates the new evaluator only after human approval. Use to "align my evaluator", "annotate an evaluator", "my judge keeps changing its mind", or "find ambiguous cases". Do NOT use to build an evaluator from scratch (use orq-build-evaluator) or to fix failures with prompt tweaks (use orq-improve-agent).`

orq-analyze-traces: `Analyze a live agent, deployment, or local agent from its production traces — relay its configuration and terminal states, then build a failure taxonomy by open coding and axial coding, and write it to an error-analysis file other skills read. Use when debugging agent or pipeline quality, when you have traces and no idea where to start, or before building any evaluator — error analysis comes first. Do NOT use when the failure modes are already identified and you need evaluators (use orq-build-evaluator), datasets (use orq-generate-synthetic-dataset), a fix applied (use orq-improve-agent), or a setup health check that reads no conversations (use orq-review-agent).`

orq-improve-agent: `Improve an underperforming orq agent, deployment, or local agent — rewrite its instructions against a structured prompting framework, or move a configuration knob, grounded in the error-analysis file orq-analyze-traces writes. Use when a prompt needs improvement, when a config knob is wrong (truncated answers, iteration caps, sampling), or when you have a failure taxonomy and want the fix applied. Do NOT use to re-architect a pipeline (use orq-build-agent), to align a judge that already exists (use orq-evaluator-alignment), or to build the failure taxonomy in the first place (use orq-analyze-traces).`

orq-recommend-evaluators: `Use when an orq agent or deployment has no or few evaluators and someone asks which ones it should have ("what should I evaluate", "which evals does this agent need", "suggest evaluators"), including a new agent with no production traffic yet. Do NOT use to build and validate one specific judge in depth (use orq-build-evaluator), to realign a judge that already exists (use orq-evaluator-alignment), or to build a failure taxonomy (use orq-analyze-traces).`

orq-review-agent: `Health-check an orq agent's setup without changing it, with or without production traffic: instructions, tools, skill references, evaluators, model choice and run health, checked against the suite's best practices, each finding with a suggestion, in one HTML report. Use when someone asks to "review my agent", "is my agent set up well", "audit support-bot before launch", or "give my agent a health check". Do NOT use to find out why conversations fail or to build a failure taxonomy (use orq-analyze-traces), to apply a fix (use orq-improve-agent), to pick evaluators to add (use orq-recommend-evaluators), or to hill-climb a metric.`

orq-instrumentation-health: `Audit how well the traces already in an orq.ai workspace are instrumented, without changing anything: model and token counts, unpriced models, flat or orphaned span trees, missing span types, session and user id coverage and generic trace names, plus an opt-in pass over inputs, outputs and sensitive data, scored per project and per agent with example trace links. Use when someone asks "are my traces instrumented properly", "why are token counts missing from my traces", "audit the instrumentation of my existing traces" or "check trace quality across my agents". Do NOT use to add tracing to an app (use orq-setup-observability), to find out why conversations fail (use orq-analyze-traces), or to health-check one agent's config (use orq-review-agent).`

orq-invoke-deployment: `Invoke orq.ai deployments, agents, and models via the Python SDK or HTTP API — pass prompt variables, stream responses, handle multi-turn agent conversations, and generate integration code`

orq-run-experiment: `Create and run orq.ai experiments — compare configurations against datasets using evaluators, analyze results, with specialized methodology for agent, conversation, and RAG evaluation`

orq-generate-synthetic-dataset: `Generate and curate evaluation datasets — structured generation, quick from description, expansion from existing data, plus dataset maintenance and quality improvement`

evaluatorq: `Write and run evaluatorq evaluation scripts (Python or TypeScript) for a single agent, use custom or built-in scorers, or run the evaluatorq CLI — eq redteam for adversarial testing, eq sim for multi-turn simulation. Do NOT use when comparing multiple agents (use orq-compare-agents).`

orq-compare-agents: `Run cross-framework agent comparisons using evaluatorq — compares any combination of agents (orq.ai, LangGraph, CrewAI, OpenAI Agents SDK, Vercel AI SDK) head-to-head on the same dataset with LLM-as-a-judge scoring. Do NOT use when comparing only orq.ai configurations with no external agents (use orq-run-experiment instead).`

orq-setup-observability: `Set up orq.ai observability for LLM applications — AI Router proxy, OpenTelemetry, tracing setup, and trace enrichment. Use when setting up tracing, adding the AI Router proxy, integrating OpenTelemetry, or enriching traces with metadata. Do NOT use when traces already exist and you need to debug failures (use orq-analyze-traces) or to audit their instrumentation (use orq-instrumentation-health).`
orq-cost-savings-report: `Use when a customer or teammate asks where an orq.ai workspace could save on LLM spend or token cost, wants a cost-savings report from their traces, asks whether a cheaper model or the Smart Router would have handled their traffic, or asks which agents miss prompt caching. Draft spec; the report script is not built yet, so it offers spend by model only. Do NOT use to set up a Smart Router (use orq-cli) or to debug a single trace (use orq-analyze-traces).`
orq-cost-savings-report: `Use when a customer or teammate asks where an orq.ai workspace could save on LLM spend or token cost, wants a cost-savings report from their traces, asks whether a cheaper model or the Smart Router would have handled their traffic, or asks which agents miss prompt caching. Do NOT use to set up a Smart Router (use orq-cli) or to debug a single trace (use orq-analyze-traces).`
orq-find-cost-savings: `Use when a customer or teammate asks where an orq.ai workspace could save on LLM spend or token cost, wants a cost-savings report from their traces, asks whether a cheaper model or the Smart Router would have handled their traffic, or asks which agents miss prompt caching. Do NOT use to set up a Smart Router (use orq-cli) or to debug a single trace (use orq-analyze-traces).`

orq-setup-observability: `Set up orq.ai observability for LLM applications — AI Router proxy, OpenTelemetry, tracing setup, and trace enrichment. Use when setting up tracing, adding the AI Router proxy, integrating OpenTelemetry, auditing existing instrumentation, or enriching traces with metadata. Do NOT use when traces already exist and you need to debug failures (use orq-analyze-traces).`

orq-red-team: `Run adversarial red teaming against deployed orq agents or static datasets using the orq red teaming library — adaptive attacks, OWASP Agentic/LLM category coverage, ASR reporting. Use when asked to run a red team, test an agent for vulnerabilities, or check OWASP coverage. Do NOT use when you only need evaluators (use orq-build-evaluator) or trace analysis (use orq-analyze-traces).`

orq-manage-skills: `Manage orq.ai Skills (the platform entity, formerly Snippets — distinct from this repo's code-assistant skills) end-to-end: list, get, create, update, retire (tag as retired), and delete Skills via the /v2/skills API. Covers authoring guidance (display_name, description, tags, project_id, path), how Skills get consumed via {{skill.<display_name>}} (canonical) and {{snippet.<display_name>}} (backward-compat alias) placeholders in prompts and agent instructions, the reference-scan-before-delete workflow, the rename-breaks-references warning, and the +NEVER+ prose anti-pattern. Use when the user wants to create, audit, edit, or retire orq.ai Skills.`

orq-create-skill: `Build or update an agent skill from an API, CLI, or MCP surface. Use when the user wants to document a new capability surface as a skill, or when an existing skill's contract is stale and needs re-verification. Do NOT use when editing an existing skill without re-probing the surface, or when documenting internal code conventions.`

orq-grade-skill: `Produce a frozen baseline grading of one repository-tracked agent skill from real sessions that loaded it, with raw scores, usage patterns and evidence-backed filing decisions, without proposing edits. Sessions come from Orq traces tagged with a metadata key (default), local Claude Code sessions, or ATIF trajectory files. Use when the user asks how well a skill works in practice, whether agents follow it, or which of its instructions fail. Do NOT use to edit or rewrite a skill (use orq-create-skill), to grade an orq agent's own outputs (use orq-analyze-traces), or to run an experiment against a dataset (use orq-run-experiment).`

orq-cli: `Drive the orq command-line interface — verify the install, authenticate, select a workspace, resolve the active workspace key, and run read/write commands against any orq.ai resource with JSON output and JMESPath queries. Use when a task needs shell access to orq.ai, when a script or CI job must read workspace data, or when the CLI itself is misbehaving (orq doctor). Do NOT use for writing application code that calls orq.ai (use orq-invoke-deployment) or for guided evaluation workflows (use orq-run-experiment).`

orq-simulate-agent: `Run multi-turn agent simulations using evaluatorq's first-class simulation primitives (simulate(), generate_and_simulate(), wrap_simulation_agent()). Drive an agent under test with a UserSimulatorAgent and built-in JudgeAgent that terminates on goal achievement or rule violations. Use when generating realistic multi-turn data, stress-testing conversational agents, or producing seed transcripts. Do NOT use when real production conversations exist (use orq-analyze-traces) or for adversarial red-teaming sweeps (call evaluatorq.red_team() directly).`

orq-shared: `Reference bundle shared by the other orq skills — the verified orq CLI trace query contract (trace-queries.md), the run-key preflight that resolves an agent or deployment key before any call (run-key-preflight.md), the Studio route table for linking to an entity (studio-routes.md), and the rubrics an agent is built, reviewed and improved against (config-context.md, prompting-guidelines.md, tool-description-guide.md). Read the file another skill points you at; do not invoke this skill on its own. Do NOT use to run CLI commands (use orq-cli), to analyze traces (use orq-analyze-traces), or to fix an agent (use orq-improve-agent).`

orq-quickstart: `Onboarding for orq.ai in any coding agent — get an API key, register the orq.ai MCP server for the harness you are running in, prove the connection with a real workspace read, show a workspace snapshot, list the installed orq skills, and route the user to a first task. Use when the user is new to orq.ai, asks to set up or verify orq.ai, or another orq skill fails because the MCP server is missing or the credentials are rejected. Do NOT use to drive the orq CLI (use orq-cli) or to instrument an application with tracing (use orq-setup-observability).`

orq-trace-format: `Show orq.ai traces and spans to a person as clickable Studio links instead of raw trace ids. Use whenever a reply, report, table, PR or ticket mentions an orq trace, span, trace_id, span_id, run, failing conversation or invocation the reader may want to open: "show me the trace", "link the failing runs", "which trace was that", results from `orq traces search`, `list_traces`, a router or deployment response's `x-orq-trace-id` / `telemetry.trace_id`, an evaluator run, or an experiment. Covers the URL shape, the workspace key and host, and the "opens empty" fix. Do NOT use to query or analyze traces (use orq-analyze-traces or orq-cli), or to set up tracing (use orq-setup-observability).`

orq-link: `Use when a reply should give the orq.ai Studio link to a workspace entity: an agent, dataset, deployment, experiment, prompt, evaluator, knowledge base, tool, skill, annotation queue, MCP server or gateway, or a list page such as API keys or the provider keys (BYOK) page. Triggers on "link to that dataset", "where do I open this agent in orq", "send me the URL of experiment X". Builds `<host>/<workspace-key>/<route>` from the CLI ids. Do NOT use for traces or spans: trace and span links belong to orq-trace-format, which owns their URL shape. Do NOT use for orq documentation pages.`

orq-provider-credentials: `Use when someone wants to connect their own model provider credentials to an orq.ai workspace: an OpenAI, Anthropic or Google key, an Azure OpenAI or Azure Foundry deployment, an AWS Bedrock inference profile, a Vertex AI service account, or any OpenAI-compatible endpoint, and to check, rotate or remove them. Triggers on "connect my Azure OpenAI deployment to orq", "add my Anthropic key", "use my own Bedrock models", "rotate the key on my custom model". Do NOT use to pick the cheapest or best model for a workload, to call a model (use orq-invoke-deployment), or for orq API keys and workspace members (use orq-admin).`

orq-admin: `Use for orq.ai workspace administration from the CLI: invite or remove workspace members and change their role, mint scoped API keys (one project, read-only, restricted, expiring), rotate, disable or delete API keys, and manage management keys. Triggers on "invite alice@example.com to my orq workspace", "create a read-only key for project X", "rotate our production API key", "remove Bob from the workspace". Do NOT use to log in to the CLI or switch profiles (use orq-cli), or to connect model provider keys (use orq-provider-credentials).`

</available_skills>

Paths referenced within SKILL folders are relative to that SKILL. For example the orq-build-evaluator `resources/judge-prompt-template.md` would be referenced as `skills/orq-build-evaluator/resources/judge-prompt-template.md`.

</skills>

<commands>

You have slash commands available in the `commands/` directory:

 - workspace -> "commands/workspace.md" — Show workspace overview (agents, deployments, prompts, datasets, experiments)
 - traces -> "commands/traces.md" — Query and summarize traces with filters (debugging entry point)
 - models -> "commands/models.md" — List available AI models and capabilities
 - analytics -> "commands/analytics.md" — Show workspace analytics (requests, cost, tokens, errors, trends)
 - eq-dashboard -> "commands/eq-dashboard.md" — Open the evaluatorq dashboard to browse local red-team, simulation and pairwise runs in the browser

Commands are quick-action tools. Skills are multi-step workflows. Use the `orq-quickstart` skill for onboarding, and `/orq:workspace`, `/orq:traces`, `/orq:models`, `/orq:analytics`, or `/orq:eq-dashboard` for fast operations. Use skills when the user needs guided, multi-step work.

</commands>
