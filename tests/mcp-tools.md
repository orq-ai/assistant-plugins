# MCP Tool Integration Tests

Tests the orq.ai MCP server tools directly. Requires `setup.md` to have run first (seed data must exist).

Each step names the legacy tool first, then the v3 tool: `get_agent` (v3: `agents_retrieve`). Run the list against whichever server is connected; mapping and argument differences are in [mcp-versions.md](../skills/orq-shared/resources/mcp-versions.md). "hosted only" marks a v3 tool that `orq mcp` does not offer.

**Prerequisites:** `orq-skills-test-echo` agent, `orq-skills-test-dataset` dataset, `orq-skills-test-eval-length` evaluator from setup.

---

## Read-only tools (safe, no cleanup needed)

1. `search_entities` (v3: `finder_search_entities`, hosted only) — all 9 types (agent, dataset, prompt, experiment, knowledge, memory_store, deployment, project, evaluator)
2. `search_directories` (v3: `finder_list_directories`, hosted only) — list project dirs
3. `list_models(modelType=chat)` (v3: `models_list_by_type(model_type=chat)`, hosted only; on `orq mcp`: `models_list`) → verify non-empty
4. `list_registry_keys` → verify returns array
5. `list_traces` (v3: `traces_search` with `from` and `to`) → verify returns array
6. `list_spans` (v3: `traces_list_spans`) for a trace (if traces exist)
7. `get_span` (v3: `traces_get_span` with `trace_id` and `span_id`) for a span (if spans exist)
8. `get_analytics_overview(period=24h)` (same name on v3, hosted only)
9. `query_analytics(metric=usage, time_range={start:"7d"})` (v3: `analytics_query`, hosted only; on `orq mcp`: `reporting_query` with `metric`, `from`, `to`)

## Dataset CRUD cycle (create → use → cleanup)

10. `create_dataset` (v3: `datasets_create`) → `orq-skills-test-crud-dataset`
11. `create_datapoints` (v3: `datasets_create_datapoints`, `datapoints` becomes `items`) → 3 rows into it
12. `list_datapoints` (v3: `datasets_list_datapoints`) → verify 3 rows
13. `update_datapoint` (v3: `datasets_update_datapoint`) → modify one row, verify change
14. `delete_datapoints` (v3: `datasets_delete_datapoints`, `datapoint_ids` becomes `item_ids`) → delete 1, verify 2 remain
15. `delete_dataset` (v3: `datasets_delete`) → delete `orq-skills-test-crud-dataset` (only this test resource)

## Evaluator tools *(manual cleanup required — no legacy MCP delete tool; v3: `evals_delete`)*

16. `create_llm_eval` (v3: `evals_create` with `body.type: "llm_eval"` and `body.mode: "single"`) → key: `orq-skills-test-llm-eval`, with simple judge prompt
17. `create_python_eval` (v3: `evals_create` with `body.type: "python_eval"`) → key: `orq-skills-test-py-eval`
18. `get_llm_eval(key=<llm-eval-key-or-id>)` (v3: `evals_get(id=<llm-eval-id>)`, ID only) → verify returns prompt and model
19. `get_python_eval(key=<py-eval-key-or-id>)` (v3: `evals_get(id=<py-eval-id>)`) → verify returns code

## Agent tools

20. `get_agent(key=orq-skills-test-echo)` (v3: `agents_retrieve(agent_key=orq-skills-test-echo)`) → verify config matches what we created
21. `create_agent` (v3: `agents_create`, which also requires `role` and `settings`) → key: `orq-skills-test-crud-agent` *(manual cleanup required — no legacy MCP delete tool; v3: `agents_delete`)*
22. `update_agent(key=orq-skills-test-crud-agent)` (v3: `agents_update(agent_key=…)`, changed fields at the top level, no `updates` object; legacy `updates` needs `versionIncrement` and `versionDescription`) → update instructions (only our test agent)

## Experiment tools

23. `create_experiment` (v3: `experiments_create`, then `experiments_create_task`, `experiments_create_eval` and `experiments_execute_run`) → key: `orq-skills-test-experiment` with seeded dataset + evaluator *(manual cleanup required — no legacy MCP delete tool; v3: `experiments_delete`)*
24. `list_experiment_runs` (v3: `experiments_list_runs`, `sheet_id` becomes `experiment_id`)

---

## Critical Files

- orq MCP server, legacy or v3 (external dependency)
- `skills/orq-shared/resources/mcp-versions.md` — the legacy to v3 mapping these steps follow
