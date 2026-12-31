# Config Context — what to read about an app before judging it

The list of mechanical facts about how an agent or model-calling app is configured and how its runs ended. `orq-analyze-traces` relays it in Phase 0 before open coding.
`orq-review-agent` reads the same list for its run-health check. <!-- requires: orq-review-agent -->
Correct an item here once.

All sweep signals go through `orq traces aggregate` with the target in `filters` ([`trace-queries.md`](trace-queries.md) §1). Resolve every field name at runtime.

1. **Terminal states — how runs ended, as a distribution.**
   - `attributes.gen_ai.response.finish_reasons` — `stop` / `length` / `tool_calls` / `max_iterations` / `max_time`
   - `status` — `ok` / `error` / `unset`, with the error messages
   - `attributes.orq.billing.threshold_exceeded`

   Trace `status` may stay `ok` when a nested model call errors. Inspect span-level `attributes.http.response.status_code`, and read per-turn finish reasons from the model-call spans ([`trace-queries.md`](trace-queries.md) §4).
   On managed agents, `finish_reasons` can sweep as all-null; read the run terminal reason as described in [`trace-queries.md`](trace-queries.md) §3.5. <!-- requires: managed_agents.agents -->

   `max_iterations` and `max_time` are **explicit terminal reasons** — the platform is saying the run hit the cap. No distribution-shape inference needed.

2. **Declared config — what the app is set to.** Read it where it is declared:
   - Code that calls models directly (the orq router, the orq SDK, or an OpenAI-compatible client): read the request or client setup in the code the user points at, or ask the user (local mode). This is the path that always applies.
   - A managed agent: `get_agent` (v3: `agents_retrieve`, with `agent_key` instead of `key`) or `orq agents retrieve`. <!-- requires: managed_agents.agents -->
   - A deployment: `orq deployments get-config`. <!-- requires: managed_agents.deployments -->

   What to read:
   - `model.id` and `model.fallback_models` (in code: the model string and any fallback list)
   - `model.parameters.*` — `temperature`, `top_p`, `max_tokens`, `reasoning_effort`, `tool_choice`, `parallel_tool_calls`
   - router options set in the request or client: retry (count, status codes), timeout, cache, fallbacks
   - the tools declared in the request (`tools[]`) and their schemas
   - `settings.*` — `max_iterations`, `max_execution_time`, `max_cost`, `tools[]`, `evaluators[]` **with each `sample_rate`** <!-- requires: managed_agents.agents -->
   - `knowledge_bases` <!-- requires: knowledge_bases -->
   - `memory_stores` <!-- requires: memory_stores -->

   When the config references entity IDs, resolve them into full definitions to understand what the app can actually do:
   - `orq tools retrieve <id> -o json` — tool function schemas and descriptions
   - `orq knowledge-bases retrieve <id> -o json` — KB config and datasource attachments <!-- requires: knowledge_bases -->
   - `orq memory-stores retrieve <id> -o json` — memory store config <!-- requires: memory_stores -->
   - `orq evals get <id> -o json` — evaluator definition and scoring criteria

3. **Observed behaviour — what actually happened**, so declared and actual can be compared:
   - model actually served vs. declared (is a fallback firing?)
   - `openresponses.truncation`
   - tool-call spread by `tool_name`
   - prompt-cache hit ratio (`cached_tokens ÷ prompt_tokens`)
   - latency and cost distribution
   - existing `eval_passed` / `eval_score` rates, **each paired with its evaluator's `sample_rate`** — available off the traces, or grouped per evaluator in one call via `orq reporting query` with `genai.evaluator.pass_rate` / `.score.avg` / `.runs` and `group_by: ["evaluator"]`
   - TTFT via `orq reporting query` (`genai.ttft.avg|p50|p95`) — **an all-zero result is `unobservable: [ttft]`, not "fast"**

   Check evaluator presence with `exists`, not `neq null`. An attached evaluator without results is unknown, never a 0% or 100% pass rate. Cross-check the scoped request count reporting returns against the trace sweep before relaying numbers (reporting takes an agent ULID `_id` where the target is a managed agent). A mismatch makes reporting metrics unobservable. Reporting cannot filter TTFT by agent; mark that scope unobservable ([`trace-queries.md`](trace-queries.md) §5).

   > **Relay evaluator rates as unvalidated.** A judge's agreement with human judgement drifts — with foundation-model updates, and with the team's own definition of the criterion. Relay the rate, relay the sample rate, and say neither is ground truth.

4. **Name everything unreadable.** Anything that cannot be read goes in `unobservable` **with a reason**. Never omit it — absence must never read as "fine".

**The list is complete when every item in 1–3 is either a measured value or listed in `unobservable` with a reason.** That criterion is exhaustive on purpose: it is the defence against a mid-deploy trace query returning a confident, empty, non-erroring result that a looser check would wave through as clean.
