# Widget and metric reference

Probed against `orq` 12.12.0-rc.19 (API 4.19.0-rc.57), workspace `orq-research`, 2026-11-30. Regenerate the catalogue with `orq telemetry list-capabilities -o json`; it is workspace-scoped and the source of truth.

## Widget object (CLI shape)

```json
{
  "widget_id": "unique in the monitor, max 64; optional on the CLI and legacy MCP, required on v3 MCP",
  "type": "timeseries | toplist | table | bignumber | donut | breakdown",
  "title": "1-120 chars",
  "queries": [{ "source": "...", "metric": "...", "operation": "...", "group_by": [], "filters": [], "grain": "auto", "limit": 10, "additional_computes": [] }],
  "display": { "visualization": "lines", "unit": "count", "sort": "desc", "decimals": 2, "target": 100, "show_overall": false, "show_others": false, "show_percentages": false },
  "layout": { "x": 0, "y": 0, "w": 6, "h": 6 }
}
```

Exactly one query. On the CLI and legacy MCP a missing `widget_id` is assigned by the server; the v3 MCP schema of `monitors_create` and `monitors_update` requires it on every widget. Keep existing ids when editing so nothing is orphaned.

## Rules per widget type

| Type | `group_by` | `grain` | Notes |
|---|---|---|---|
| `bignumber` | none | none | One number for the range |
| `timeseries` | 0 to 5 | `auto`, `minute`, `hour`, `day` | `display.visualization`: `lines`, `bars`, `area`; `display.target` draws a line |
| `toplist` | 1 to 5 | none | `limit` is the top-N; `sort`, `show_overall`, `show_others`, `show_percentages` |
| `table` | 1 to 5 | none | `sort`, `show_overall` |
| `donut` | exactly 1 | none | `show_others`, `show_percentages` |
| `breakdown` | 1 or 2 | none | `additional_computes` up to 5: extra metric and operation columns, same source, grouping and filters; the first compute sorts |

- `visualization` and `target` only on `timeseries`. `sort` and `show_overall` only on `toplist`, `table`, `breakdown`. `show_others` and `show_percentages` only on `toplist` and `donut`, and need operation `sum` or `count`.
- `additional_computes` on any type but `breakdown` is rejected. Duplicate computes are rejected.
- `display.unit`: `count cost duration percent bytes`. `decimals`: 0 to 6.
- Filters: `{"field": "model", "op": "eq", "values": ["x"]}`. Ops and arity: `eq neq gt gte lt lte contains` take one value; `in not_in` take 1 to 100; `between` takes two; `exists not_exists` take none.

## Metrics

**Traces source, `genai.*`** (reporting catalogue; `source` optional; `operation` must equal the metric's own, in brackets):

- Volume and cost: `genai.requests[count]`, `genai.errors[count]`, `genai.error_rate[rate]`, `genai.cost[sum]`, `genai.cost.input|output|cache_read|cache_write|web_search[sum]`, `genai.tokens[sum]`, `genai.tokens.input|output|cached|reasoning[sum]`, `genai.cache_hit_rate[rate]`, `genai.blended_cost_per_mtok[avg]`.
- Latency: `genai.latency.avg|p50|p90|p95|p99`, `genai.ttft.avg|p50|p90|p95|p99`, `genai.ttft.runs[count]`.
- Quality: `genai.evaluator.runs|errors[count]`, `genai.evaluator.pass_rate|fail_rate|error_rate[rate]`, `genai.evaluator.score.avg[avg]`, `genai.guardrail.runs|triggered[count]`, `genai.guardrail.block_rate[rate]`.
- `group_by` and filter dimensions on `genai.cost` and `genai.requests`: `agent api_key base_model conversation credential_type dataset deployment dimension evaluator identity knowledge memory_store model product project prompt provider sheet status_code tag thread tool` (the narrower base set drops agent-style dimensions; pairing rules are enforced by the server, so preview first). No `metadata.*`.

**Traces source, raw** (non-`genai.*`: needs explicit `source` and `operation`; per-team cost is `orq.gen_ai.cost[sum]` grouped by `metadata.team`): `cost.total[sum|avg]`, `duration_ms[avg|min|max|p50|p95|p99]`, `error_count[count]`, `error_rate[ratio]`, `span_count[count]`, `trace_count[count]`, `tokens.total|prompt|completion`, `orq.gen_ai.*` and `gen_ai.client.inference.*` families. Dimensions include `model provider project_id agent_id agent_name tool_name session_id status` plus prefixes `metadata.*` and `attributes.*`. Monitor-only: alerts reject these.

**Metrics source** (OTel runtime metrics): `claude_code.*` (dimensions are `attributes.user.email`, `attributes.model`, `attributes.type`, `attributes.session.id`, `attributes.terminal.type`; `model` is empty; default operation is `rate`), `gen_ai.*`, `router.requests|fallbacks|route_latency`, `orq.tool.*`, `orq.mcp.*`, `evaluator_*`, `webhook.delivery.*`, `sandbox.*`. Operations vary: counters take `sum count avg min max rate increase`; latency histograms take `p50 p90 p95 p99`. Dimensions include `model provider project_id agent_name deployment_key status` plus `attributes.*`.

**Logs source**: `log_count`, `error_count`, `error_rate`. Monitor widgets only; alerts do not take logs.

## Telemetry query cheat sheet

```sh
orq telemetry query --source TELEMETRY_SOURCE_TRACES|METRICS|LOGS \
  --compute '[{"metric":"<m>","op":"<op>"}]' --group-by <dim> \
  --filters '[{"field":"model","op":"eq","values":["<v>"]}]' \
  --from 7d --to now --mode scalar|timeseries --limit 10 -o json
```

Limits: 90 days, 30 seconds, 5000 rows. `--to` is required. List the values a dimension holds: `orq telemetry list-facet-values --source ... --metric ... --field model --from 7d --to now`. Result metrics are keyed `<metric>:<op>`.
