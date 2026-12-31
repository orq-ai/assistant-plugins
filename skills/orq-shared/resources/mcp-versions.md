# orq MCP versions: legacy and v3

Two orq MCP servers exist and a session can have either, both or neither. Skills name both tools at each step as `get_agent` (v3: `agents_retrieve`). This file holds the detection rule, the full mapping and the argument differences.

| Version | Served as | Tool names |
|---|---|---|
| **Legacy** | Hosted at `https://my.orq.ai/v2/mcp` | 53 hand-written tools: `get_agent`, `search_entities`, `list_traces` |
| **v3, hosted** | The v3 orq MCP server, hosted | Generated from the API, named after the `orq` CLI command tree (`<resource>_<verb>`), plus the nine extra tools in [What `orq mcp` lacks](#what-orq-mcp-lacks) |
| **v3, `orq mcp`** | `orq mcp`, run locally over stdio by the CLI | The generated names, without the nine extras. A few other names differ between the two catalogs and between CLI versions: read the offered tool list |

## 1. Detect the version

Decide from the tool names the session offers, deferred tools included. Never decide from the server name: `orq mcp` is registered under whatever name the user chose, so the same tool can appear as `mcp__orq-workspace__agents_retrieve` or `mcp__<other>__agents_retrieve`.

Do this once, before the first orq tool call:

1. Is a tool ending in `agents_retrieve` offered? Then **v3** is connected.
2. Is a tool ending in `get_agent` offered? Then **legacy** is connected.
3. If v3 is connected: is a tool ending in `finder_search_entities` offered? Yes means **v3 hosted**. No means **v3 via `orq mcp`**.
4. Pick the path:

| Offered | Use |
|---|---|
| Legacy only | The legacy name at every step. |
| v3 hosted | The v3 name at every step. |
| v3 via `orq mcp` | The v3 name. For the nine tools it lacks, the fallback in [What `orq mcp` lacks](#what-orq-mcp-lacks). |
| Both | v3. The legacy tool only where v3 has none: with legacy next to `orq mcp`, that is the nine tools `orq mcp` lacks, so call `search_entities`, `get_deployment`, `list_models` and the others there, not the weaker `orq mcp` fallback. `orq mcp` reads have the project scope of the CLI's key: on a 404, or an empty or unexpectedly short search or list, retry the legacy tool, which is workspace-scoped, and ask the user only when neither resolves the key. On `orq mcp` without legacy, say that the result covers only the projects the CLI key can reach. |
| Neither | The CLI or API path the skill already gives. |

`search_docs` and `get_analytics_overview` carry the same name on legacy and on hosted v3, so they tell you nothing about the version.

A v3 tool can be missing for a reason other than version. `orq mcp --read-only` offers only GET operations, which drops every write and also the reads the API serves over POST, among them `traces_search`, `traces_aggregate`, `logs_search`, `logs_query`, `logs_get_context`, `logs_get_patterns`, `logs_list_facets`, `telemetry_query`, `reporting_query`, `experiments_query_run`, `deployments_get_config` and `pii_detect`. For run rows, `experiments_export_run` is a GET and stays offered: use it in place of `experiments_query_run`. `--tools` and `--groups` narrow it further. When the v3 tool a step names is not offered, use the legacy tool if connected, else the skill's CLI path.

A skill's `allowed-tools` grants the v3 names under the `orq-workspace` server name. Under another server name the client asks for permission instead. That is expected.

## 2. Mapping

Parameter names are from each server's `tools/list`. "In `orq mcp`" says whether `orq mcp` offers the v3 tool; hosted v3 offers every v3 tool in this table. "Same" means the v3 tool takes the legacy argument names unchanged.

| Legacy | v3 | In `orq mcp` | What changes in the call |
|---|---|---|---|
| `search_entities` | `finder_search_entities` | no | Same `type` and `query`. |
| `search_directories` | `finder_list_directories` | no | Same `project_id`. |
| `delete_entity` | `finder_delete_entity` | no | Same `type` and `id`. |
| `search_docs` | `search_docs` | no | Same name, same `query`. |
| `submit_feedback` | `feedback_submit` | yes | Same. |
| `get_agent` | `agents_retrieve` | yes | `key` becomes `agent_key`. | <!-- requires: managed_agents.agents -->
| `create_agent` | `agents_create` | yes | Same fields. v3 also requires `role` and `settings`. | <!-- requires: managed_agents.agents -->
| `update_agent` | `agents_update` | yes | Legacy: `key` and an `updates` object, which must carry `versionIncrement` (`major`, `minor` or `patch`) and `versionDescription` on every call. v3: `agent_key` and the changed fields at the top level; `version_increment` and `version_description` are optional and publish a version only when sent. | <!-- requires: managed_agents.agents -->
| `invoke_agent` | `responses_create` | yes | Same: `model: "agent/<key>"`, `input`, `variables`, `background`, `previous_response_id`. | <!-- requires: managed_agents.agents -->
| `retrieve_agent_response` | `responses_get` | yes | Same `response_id`. | <!-- requires: managed_agents.agents -->
| `list_models` | `models_list_by_type` | no | `modelType` becomes `model_type`. |
| `invoke_model` | `responses_create` | yes | Same: `model: "<provider>/<model>"`, `input`, `instructions`. |
| `create_dataset` | `datasets_create` | yes | Same. `path` is optional in v3. |
| `delete_dataset` | `datasets_delete` | yes | Same `dataset_id`. |
| `list_datapoints` | `datasets_list_datapoints` | yes | Same. |
| `create_datapoints` | `datasets_create_datapoints` | yes | `datapoints` becomes `items`. Each item keeps `inputs`, `messages`, `expected_output`. |
| `update_datapoint` | `datasets_update_datapoint` | yes | Same. v3 also takes `messages`. |
| `delete_datapoints` | `datasets_delete_datapoints` | yes | `datapoint_ids` becomes `item_ids`. |
| `get_deployment` | `deployments_retrieve` | no | Same `key`. | <!-- requires: managed_agents.deployments -->
| `create_deployment` | `deployments_create` | no | Same `key`, `path`, `variant`. | <!-- requires: managed_agents.deployments -->
| `create_llm_eval` | `evals_create` | yes | Everything moves inside `body`, with `type: "llm_eval"`. See [Evaluators](#evaluators). |
| `create_python_eval` | `evals_create` | yes | Everything moves inside `body`, with `type: "python_eval"`. |
| `get_llm_eval` | `evals_get` | yes | Legacy `key` takes a key or an ID. v3 takes `id` only. |
| `get_python_eval` | `evals_get` | yes | As `get_llm_eval`. |
| `update_llm_eval` | `evals_update` | yes | Legacy: `id` or `key`, and an `updates` object. v3: `id` and the changed fields at the top level. |
| `update_python_eval` | `evals_update` | yes | As `update_llm_eval`. |
| `list_experiment_runs` | `experiments_list_runs` | yes | `sheet_id` becomes `experiment_id`. `cursor` becomes `starting_after`, set to the last `run_id`. | <!-- requires: experiments -->
| `get_experiment_run` | `experiments_get_run`, `experiments_query_run` | yes | Two calls. See [Reading a run](#reading-a-run). | <!-- requires: experiments -->
| `create_experiment` | `experiments_create`, `experiments_create_task`, `experiments_create_eval`, `experiments_execute_run` | yes | Four or more calls. See [Creating an experiment](#creating-an-experiment). | <!-- requires: experiments -->
| `create_skill` | `skills_create` | yes | Same. | <!-- requires: managed_agents.skills -->
| `get_skill` | `skills_get` | yes | Same `skill_id`. Legacy returns no file list: see bundle files with v3 `skills_get` / `skills_get_file_content` or `orq skills get`; on legacy alone say they cannot be checked, never that they are missing. | <!-- requires: managed_agents.skills -->
| `list_skills` | `skills_list` | yes | Same. v3 adds `project_id` and `search`. | <!-- requires: managed_agents.skills -->
| `update_skill` | `skills_update` | yes | Same. | <!-- requires: managed_agents.skills -->
| `delete_skill` | `skills_delete` | yes | Same `skill_id`. | <!-- requires: managed_agents.skills -->
| `list_traces` | `traces_search` | yes | `from` and `to` are required (legacy defaulted to the last 24 hours). Named filters become `filters`. See [Traces](#traces). |
| `list_spans` | `traces_list_spans` | yes | `cursor` becomes `page_token`. |
| `get_span` | `traces_get_span`, `traces_get_conversation` | yes | v3 needs `trace_id` as well as `span_id`, and has no `mode`. For `mode: "full"` (the conversation) call `traces_get_conversation` with `trace_id` and optionally `span_id`. |
| `search_logs` | `logs_search` | yes | `from` and `to` are optional in v3. No `oql`: use `logs_query` for OQL. |
| `get_log` | `logs_get` | yes | Same `id`. |
| `get_log_context` | `logs_get_context` | yes | Same. |
| `list_trace_logs` | `logs_list_trace` | yes | Same. |
| `find_log_patterns` | `logs_get_patterns` | yes | Same. |
| `query_log_aggregates` | `telemetry_query` | yes | Add `source: "TELEMETRY_SOURCE_LOGS"`. `compute`, `grain`, `group_by`, `filters`, `from`, `to` keep their names. Pass `grain` explicitly: legacy defaults to `auto` (time buckets), v3 without it returns one row per group. |
| `list_log_facets` | `logs_list_facets` | yes | Same. |
| `list_log_facet_values` | `logs_list_facet_values` | yes | Same. |
| `get_analytics_overview` | `get_analytics_overview` | no | Same name, same `period`. |
| `query_analytics` | `analytics_query` | no | Same `metric` category and `time_range`. |
| `list_monitors` | `monitors_list` | yes | Same. |
| `list_monitor_presets` | `monitors_list_presets` | yes | Same, no arguments. It can return 404 `monitors.monitor_not_found`: then use legacy `list_monitor_presets` if connected, else copy widgets from an existing monitor (`monitors_get`) or continue without presets. |
| `get_monitor` | `monitors_get` | yes | Same `monitor_id`. |
| `create_monitor` | `monitors_create` | yes | Top-level arguments same. Each widget changes: legacy `query` (one object, lowercase `source`) becomes `queries` (array of one, enum `source`), the CLI body shape. v3 also requires `widget_id` on each widget (legacy assigns one when omitted). |
| `update_monitor` | `monitors_update` | yes | As `create_monitor`. v3 also takes `update_mask`. |
| `delete_monitor` | `monitors_delete` | yes | Same `monitor_id`. |

The arguments of the nine "no" rows are from the migration notes of the v3 orq MCP server, not from a schema: read the tool's own schema before the first call.

## What `orq mcp` lacks

These nine tools are not API operations, so only hosted v3 has them. On `orq mcp`, use the legacy tool if it is also connected. Otherwise:

| Hosted v3 tool | Legacy tool | On `orq mcp` without legacy |
|---|---|---|
| `finder_search_entities` | `search_entities` | The list tool of the type, see [the per-type tools](#per-type-list-and-delete-tools). Only the dataset, evaluator, knowledge base, memory store and skill lists take `search`; filter the others yourself. The lists are paged (`deployments_list` returns 10 rows by default): pass `limit: 50` and page with `starting_after` until `has_more` is false before concluding that a key is absent. Or `orq search <query> --type <type> -o json`, which matches name, key and description for every type. |
| `finder_list_directories` | `search_directories` | No equivalent. `projects_list` (`orq projects list`) resolves a project key or name to its `project_id`. For a folder, reuse the `path` of an entity already there or ask the user. |
| `finder_delete_entity` | `delete_entity` | The delete tool of the type, see [the per-type tools](#per-type-list-and-delete-tools). |
| `deployments_retrieve` | `get_deployment` | `deployments_get_config` with `key` (`orq deployments get-config --key <key>`): the configuration resolved for one context, not the full rule matrix, and only for a deployment in the key's project. `deployments_list` and `deployments_list_versions` list them. | <!-- requires: managed_agents.deployments -->
| `deployments_create` | `create_deployment` | No equivalent: `orq deployments` has no `create`. Create it in the Studio. | <!-- requires: managed_agents.deployments -->
| `models_list_by_type` | `list_models` | `models_list` (`orq models list`) and keep the rows whose `model_type` matches. It takes no arguments and returns every model in one result of about 1 MB, more than some clients accept as a tool result. With a shell, project it instead: `orq models list -o json -j "[?model_type=='chat' && enabled].refId"`. Or `model_catalog_list` with `endpoint`, for example `["embeddings"]`, and `limit`. |
| `analytics_query` | `query_analytics` | `reporting_query` (`orq reporting query`) with `metric` such as `genai.cost`, `from`, `to` and `group_by`. Contract: [trace-queries.md](trace-queries.md) §5. |
| `get_analytics_overview` | `get_analytics_overview` | `reporting_query` with `mode: "scalar"`, once per number: `genai.requests`, `genai.cost`, `genai.tokens`, `genai.errors`, `genai.error_rate`, `genai.latency.p50`. |
| `search_docs` | `search_docs` | [docs.orq.ai](https://docs.orq.ai), index at `https://docs.orq.ai/llms.txt`. Lookup order: [doc-resolution.md](doc-resolution.md). |

### Per-type list and delete tools

- project: `projects_list`
- prompt: `prompts_list`, `prompts_delete`
- dataset: `datasets_list`, `datasets_delete`
- evaluator: `evals_list` (see [Evaluators](#evaluators) for its other name), `evals_delete`
- tool: `tools_delete`
- agent: `agents_list`, `agents_delete` <!-- requires: managed_agents.agents -->
- deployment: `deployments_list`; no delete tool, delete it in the Studio <!-- requires: managed_agents.deployments -->
- experiment: `experiments_list`, `experiments_delete` <!-- requires: experiments -->
- knowledge base: `knowledge_bases_list`, `knowledge_bases_delete` <!-- requires: knowledge_bases -->
- memory store: `memory_stores_list`, `memory_stores_delete` <!-- requires: memory_stores -->
- skill: `skills_list` <!-- requires: managed_agents.skills -->
- `prompt_snippet`, `sheet`: no list or delete tool by that name in `orq mcp`; use the legacy tool if connected, else delete it in the Studio

## 3. Calls that change shape

### Agents and models: `responses_create`

`invoke_agent` and `invoke_model` are both `responses_create` in v3. The `model` value picks the target: `agent/<agent-key>` runs an agent, `<provider>/<model>` calls a model. The other arguments keep their names. Read a background response with `responses_get` and its `response_id`.

### Evaluators

`create_llm_eval` and `create_python_eval` are both `evals_create`. The arguments go inside `body`, and `body.type` picks the kind:

```
evals_create(body: {type: "llm_eval", mode: "single", key: "<key>", path: "<project>/<folder>",
                    model: "<provider>/<model>", prompt: "<judge prompt>", output_type: "boolean"})
evals_create(body: {type: "python_eval", key: "<key>", path: "<project>/<folder>",
                    code: "<python>", output_type: "boolean"})
```

`mode` is required for `llm_eval` and has no legacy counterpart: `"single"` with `model`, or `"jury"` with `jury`.

`evals_get` and `evals_update` take an `id`, never a key. Find it first with `evals_list` and `search`, or with `finder_search_entities` and `type: "evaluator"`. One tool serves every evaluator type.

`evals_list` is the name in `orq mcp` from CLI 12.29. Hosted v3 and `orq mcp` of CLI 12.28 and earlier name the same tool `evals_all`, with the same arguments. Call whichever is offered.

<!-- requires: experiments -->
### Creating an experiment

`create_experiment` took one `experiment` object and `auto_run`. In v3:

1. `experiments_create` with `display_name` (the legacy `key`) and `dataset_id` (the legacy `dataset.id`), plus `project_id` when the API key spans several projects (`projects_list` gives it). It returns `experiment_id` and `selected_run_id`, the draft first run. Call `experiments_create_run` only for an additional run.
2. `experiments_create_task` once per column, with `experiment_id`, `run_id`, `display_name` and one of:
   - `agent: {agent_key: "<key>", messages_source: "MESSAGES_SOURCE_MESSAGES_COLUMN"}` for each legacy `task.agents[]` entry, to send the row's dataset messages. When the dataset holds inputs instead: `agent: {agent_key: "<key>", messages: [{role: "user", content: "{{<input>}}"}]}`. With neither, the agent gets no row data
   - `prompt: {prompt_config: {model, messages}}` for each legacy `task.models[]` entry. `instructions` becomes a system message, `input` a user message, `temperature` and `max_output_tokens` (as `max_tokens`) go in `prompt_config.model_parameters`. Dataset messages are left out unless `messages_source` is `MESSAGES_SOURCE_MESSAGES_COLUMN` (only the row's) or `MESSAGES_SOURCE_COMBINED` (both)
3. `experiments_create_eval` once per evaluator, with `experiment_id`, `run_id`, `evaluator_id`.
4. `experiments_execute_run` with `experiment_id`, `run_id` and `scope: "EXECUTE_SCOPE_FULL"`. This replaces `auto_run: true`; skip it to leave a draft.

The full flow, with polling and failed cells: [experiments-api.md](experiments-api.md).

### Reading a run

`get_experiment_run` returned the run and a page of rows. In v3:

1. `experiments_get_run` with `experiment_id` and `run_id`: status, cell counts and columns. No rows.
2. `experiments_query_run` with the same IDs, plus `columns` and `limit`: the rows and their cells. While `has_more` is true, pass the last `row_id` as `starting_after` (the legacy `cursor`).
<!-- /requires -->

### Traces

`list_traces` took one named parameter per filter. `traces_search` takes a time window and a filter list:

```
traces_search(from: "2026-01-01T00:00:00Z", to: "2026-01-02T00:00:00Z", limit: 50,
              sort: [{field: "end_time", order: "desc"}],
              filters: [{field: "agent_name", op: "eq", values: ["<agent-key>"]}])
```

- `from` and `to` are RFC 3339 and required. Compute them; do not hard-code.
- Pass that `sort` every time: it is the only one, and without it rows are not time-ordered.
- Every entry in `values` is a string, numbers included.
- Legacy `search` becomes `query`. Legacy `cursor` becomes `page_token`, set to the previous `next_page_token`.
- Field names and their operators come from `traces_list_fields`. Do not guess them from the legacy parameter names. An orq agent is filtered on `agent_name` with its key; there is no `agent_key` field. The verified vocabulary is in [trace-queries.md](trace-queries.md) §0 and §1.
- `traces_aggregate` takes `compute: [{metric: "trace_id", op: "count"}]` to count traces (there is no `traces` metric, and `op` alone is rejected). Before `group_by`, check that `traces_list_fields` marks the field `groupable`.

## 4. Response differences

Observed in live calls to both servers:

- **Errors.** Legacy returns a plain sentence: `Missing permission 'agent.list' to perform this MCP tool action`. `orq mcp` returns the HTTP error: text `HTTP 403:` followed by the API's JSON body, and `structuredContent` of `{status, body}`.
- **Array responses on `orq mcp` are wrapped.** `models_list` returns `{result: [...]}`, not a bare array.
- **Models.** Legacy `list_models` returns `{models: [{id: "<provider>/<model>", type, owned_by}]}`. `models_list` rows carry `refId` (the `<provider>/<model>` slug, the counterpart of the legacy `id`), `model_id` (a display alias shared across providers), `model_type`, `provider` and `enabled`, and their `id` is a UUID. `models_list_2` returns `{data: [{id: "<provider>/<model>", owned_by}]}` with no type. `model_catalog_list` returns `{data, has_more}` with `endpoints` per row. Which field names a model: [model-slugs.md](model-slugs.md).
- **Legacy pages** from `list_traces`, `list_spans` and `list_experiment_runs` are `{items, next_cursor, has_more}`. Legacy `search_entities` and `list_skills` return `{object: "list", data, has_more}`.
- **Legacy evaluator getters check the type.** `get_llm_eval` on an evaluator of another type fails with `is of type '<type>', not llm_eval`.

From the v3 tools' output schemas, not confirmed by a live call:

- `traces_search` and `logs_search` return `{data, has_more, next_page_token, meta}`. `traces_list_spans` returns `{data, has_more, next_page_token}`. Rows are in `data`, not `items`.
- `traces_list_spans` rows are summaries (`span_id`, `parent_span_id`, `type`, `model`, `status`, `duration_ms`, `cost`, `usage`), without the attributes legacy `list_spans` returned for every span. `traces_get_span` returns `{span: {summary, attributes}}`.
- `evals_get` returns the evaluator under `result`.
- `skills_get` returns the skill under `skill`. <!-- requires: managed_agents.skills -->
- `experiments_list_runs` returns `{data, has_more}`. `experiments_query_run` returns `{rows, has_more, server_timestamp}`. <!-- requires: experiments -->
