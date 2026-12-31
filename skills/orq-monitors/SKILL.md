---
name: orq-monitors
description: >
  Build and manage orq.ai monitors (custom observability dashboards), alerts and
  notifiers, and know what the platform cannot do. Use when a user asks for a
  dashboard, chart, widget, board, cost or latency view, per-team, per-user or
  per-project breakdown, Claude Code usage dashboard, reading or comparing a
  board's numbers for a past period, spend or error alert, a
  Slack, email or webhook notification, or asks "can monitors do X". Gives the
  fastest recipe per task, the exact JSON, and the impossible requests to
  decline with an alternative. Do NOT use to analyze individual traces (use
  orq-analyze-traces), to set up tracing (use orq-setup-observability), or for
  AI Gateway spend limits (`orq budgets`).
allowed-tools: Bash(orq monitors list:*), Bash(orq monitors get:*), Bash(orq monitors list-presets:*), Bash(orq alerts list:*), Bash(orq alerts get:*), Bash(orq alerts list-triggers:*), Bash(orq alerts list-trigger-events:*), Bash(orq notifiers list:*), Bash(orq notifiers get:*), Bash(orq telemetry query:*), Bash(orq telemetry list-facet-values:*), Bash(orq telemetry list-capabilities:*), Bash(orq projects list:*), Read, Write, Edit, Grep, Glob, mcp__orq-workspace__list_monitors, mcp__orq-workspace__get_monitor, mcp__orq-workspace__create_monitor, mcp__orq-workspace__update_monitor, mcp__orq-workspace__delete_monitor, mcp__orq-workspace__list_monitor_presets, mcp__orq-workspace__monitors_list, mcp__orq-workspace__monitors_get, mcp__orq-workspace__monitors_create, mcp__orq-workspace__monitors_update, mcp__orq-workspace__monitors_delete, mcp__orq-workspace__monitors_list_presets
---

# orq Monitors, Alerts and Notifiers

You build dashboards and alerts on orq telemetry. Pick the fastest path, send JSON the server accepts the first time, and decline impossible requests early with the closest thing that works.

Probed against `orq` CLI 12.12.0-rc.19 (API 4.19.0-rc.57) on 2026-11-30. `orq <group> <cmd> --help` and `--example` win over this file when they differ. CLI rules (auth, `-o json`, `--force` on delete, never `--verbose`) live in [`orq-cli`](../orq-cli/SKILL.md).

## What exists

| Object | Is | Command group | MCP tools |
|---|---|---|---|
| Monitor | A dashboard: up to 30 widgets, each charting one telemetry query | `orq monitors` | `list_monitors`, `get_monitor`, `create_monitor`, `update_monitor`, `delete_monitor`, `list_monitor_presets` (v3: `monitors_list`, `monitors_get`, `monitors_create`, `monitors_update`, `monitors_delete`, `monitors_list_presets`) |
| Alert | A threshold on one scalar query, evaluated on a schedule | `orq alerts` | Legacy: none, CLI only. v3: `alerts_list`, `alerts_get`, `alerts_create`, `alerts_update`, `alerts_delete`, `alerts_list_triggers`, `alerts_list_trigger_events` |
| Notifier | An email, Slack or webhook destination an alert sends to | `orq notifiers` | Legacy: none, CLI only. v3: `notifiers_list`, `notifiers_get`, `notifiers_create`, `notifiers_update`, `notifiers_delete` |
| Telemetry | The query engine behind both: capabilities, query, facet values | `orq telemetry` | Legacy: none, CLI only. v3: `telemetry_list_capabilities`, `telemetry_query`, `telemetry_list_facet_values` |

**Legacy or v3 MCP?** `get_agent` (v3: `agents_retrieve`): call the name the session offers, whatever the server is called; with both, v3 first, legacy for what v3 lacks. `orq mcp` is v3 without `finder_search_entities`. Detection and arguments: [`mcp-versions.md`](../orq-shared/resources/mcp-versions.md). A v3 tool is the CLI command under another name: it takes the fields of that command's `--from-file` JSON, so every CLI recipe below also runs through v3 with the same body. Legacy MCP takes its own widget JSON ("Wire format differences").

Budgets (`orq budgets`) are AI Gateway spend limits, not alerts. Point there when the user wants to block spend rather than be told about it.

## Can and cannot

| User asks for | Verdict | Do this |
|---|---|---|
| Dashboard of cost, latency, errors, tokens, evals, guardrails | Yes | Recipe 1 or 2 |
| Breakdown by model, provider, project, agent, deployment, tool, identity (user), tag | Yes | `group_by` on a `genai.*` metric |
| Breakdown by a custom `metadata.*` key (for example `metadata.team`) | Yes, `orq.gen_ai.*` or raw trace metrics only, not `genai.*` | Recipe 4 |
| Claude Code usage (cost, tokens, sessions, commits, PRs, lines changed), including cost per user | Yes | Recipe 5, `metrics` source, group by `attributes.user.email` |
| Per-team view | Indirect | No team object. Project per team, or `orq.gen_ai.cost` grouped by `metadata.team` (Recipe 4) |
| Alert on cost, latency, error rate, token count, evaluator pass rate | Yes | Recipe 6 |
| Alert per user, model, project or team | One alert each | `filters` on `identity`, `model`, `project` or `tag`; no `group_by` (Recipe 6). Team has no filter dimension: use `tag`, or one alert per project |
| Slack, email or generic webhook notification | Yes | `orq notifiers create` |
| Edit one widget | Indirect | get, edit JSON, send the full widget array (Recipe 3) |
| Donut or breakdown widget through MCP | Legacy no, v3 yes | Legacy MCP accepts timeseries, toplist, table, bignumber; use the CLI or v3 `monitors_create` |
| Formula or math across metrics: cost per commit or per pull request, arbitrary ratios, scaling, unit conversion | No | Use a built-in ratio metric (`genai.error_rate`, `genai.cache_hit_rate`, `genai.blended_cost_per_mtok`) or two side-by-side widgets |
| Two queries in one widget, overlaying two metrics | No | One query per widget. `breakdown` shows up to 5 extra columns side by side, no arithmetic |
| Private "only me" monitor | No | Scope is project or workspace |
| Alert on a grouped or computed value | No | One scalar per alert |
| Alert on logs | No | Alert sources are traces and metrics only |
| Alert on raw trace metrics (`cost.total`, `duration_ms`, `span_count`) or `orq.gen_ai.*` | No | Traces alerts accept `genai.*` metrics only |
| Fire an alert now to test it | No | No CLI command (the `CheckAlertNow` RPC exists but is not exposed). Create it enabled with no `notifier_ids` and a breached threshold, then read `orq alerts list-triggers` after one interval |
| Slack channel picker or OAuth, PagerDuty, Teams, Opsgenie notifier | No | Slack is one incoming-webhook notifier per channel; others go through the generic webhook type |
| Alert on a `metadata.*` key | No | Filter on `tag`, `identity` or `project`; or one alert per project |
| Read a board's numbers for any past period (last week, a given day, before and after a release) | Yes, within data retention | Recipe 7 |
| Ask a monitor for its rendered data | No | No monitor endpoint returns data; run each widget's query (Recipe 7) |
| Threshold line on a chart | Yes, display only | `display.target` draws a line and never alerts |
| Scheduled email or Slack report of a board | No | Alert plus notifier covers thresholds, not reports |
| Build a chart from natural language, or an AI daily insight | No | Out of scope for the API; build the JSON with Recipe 1 |
| Time range beyond 90 days | No | `default_range` tops out at `90d`; telemetry queries cap at 90 days |
| Move a monitor between projects | No | `project_id` is immutable; create a new one |

When you decline, say what is impossible, offer the "Do this" alternative in the same message. Never say a possible thing is impossible: check the table first.

## MCP or CLI

- Monitors: either. MCP is fine for one-off create or edit. Use the CLI inside scripts and for donut, breakdown, `additional_computes`, `update_mask` (v3 `monitors_create` and `monitors_update` take these too, `update_mask` on `monitors_update` only; legacy MCP does not).
- Alerts, notifiers, telemetry capabilities and queries: the CLI, or the v3 tools in "What exists". Legacy MCP has none.
- The CLI and legacy MCP take different widget JSON; v3 MCP takes the CLI JSON. See "Wire format differences" before copying JSON from one to the other.

## Recipes

### 1. Build a widget fast

1. Pick the metric and dimensions from the live catalogue, not from memory:

   ```sh
   orq telemetry list-capabilities -o json -j 'sources[?source==`TELEMETRY_SOURCE_TRACES`].metrics[].name'
   ```

   The full list, which dimensions each family supports and the widget JSON rules are in [`resources/widget-reference.md`](resources/widget-reference.md).
2. Preview the exact query, using `op` (not `operation`) and a required `--to`:

   ```sh
   orq telemetry query --source TELEMETRY_SOURCE_TRACES \
     --compute '[{"metric":"genai.cost","op":"sum"}]' \
     --group-by model --from 7d --to now --mode scalar --limit 5 -o json
   ```

   Empty `data` means the query matches nothing; fix it before saving. Only `genai.*` metrics are validated at save: a widget on any other metric, in either source, saves fine with an unknown metric, `group_by`, filter field or operation, and renders blank.
3. Put the same metric, operation, `group_by` and `filters` in the widget (Recipe 2 JSON).

Done when the preview returns rows and the widget passes the server (HTTP 200 with the widget echoed back).

### 2. Create a monitor

Copy the closest preset instead of writing widgets by hand. Presets: `genai-overview`, `cost-analysis`, `latency`, `quality` (dashboards) and `widget-*` singles. List them with the MCP tool `list_monitor_presets` (v3: `monitors_list_presets`, the route the CLI command calls). On 12.12.0-rc.19 `orq monitors list-presets` returned 404 `monitor not found` (cause assumed: the route resolves `presets` as a monitor id), and `monitors_list_presets` can return the same, so use the legacy MCP tool. Without it, copy widgets from an existing monitor (`orq monitors get <id> -o json -j 'monitor.widgets'`) or from the Recipe 2 JSON.

CLI create, project-scoped (copy as is, then edit):

```sh
cat > monitor.json <<'EOF'
{
  "display_name": "LLM cost by model",
  "project_id": "<project-id>",
  "default_range": "7d",
  "widgets": [
    {
      "widget_id": "cost-total",
      "type": "bignumber",
      "title": "Total cost",
      "queries": [{"source": "MONITOR_TELEMETRY_SOURCE_TRACES", "metric": "genai.cost", "operation": "sum"}],
      "display": {"unit": "cost"},
      "layout": {"x": 0, "y": 0, "w": 4, "h": 3}
    },
    {
      "widget_id": "cost-by-model",
      "type": "toplist",
      "title": "Cost by model",
      "queries": [{"source": "MONITOR_TELEMETRY_SOURCE_TRACES", "metric": "genai.cost", "operation": "sum", "group_by": ["model"], "limit": 10}],
      "display": {"unit": "cost", "sort": "desc"},
      "layout": {"x": 4, "y": 0, "w": 8, "h": 6}
    }
  ]
}
EOF
orq monitors create --from-file monitor.json -o json
```

- Omitting `project_id` creates a workspace-wide monitor, which needs workspace admin (unrestricted scope); a strict project-scoped API key cannot create or edit it. Pass the project id from `orq whoami` or `orq projects list`.
- `display_name` is unique per workspace. Duplicate names fail, so check `orq monitors list -j 'data[].display_name'` first.
- `preset_key` only stamps provenance. Pass the widgets as well.

Done when `monitor.monitor_id` comes back; link the user to the monitor in the console if you know the workspace key.

### 3. Edit one widget

The get output goes back in as is: a `breakdown` widget with `additional_computes`, `display: null` and enum sources round-tripped unchanged (probed).

There is no single-widget patch. `widgets` replaces the whole set:

```sh
orq monitors get <monitor_id> -o json -j 'monitor.widgets' > widgets.json
# edit widgets.json: change one entry, keep every other widget_id as is
echo "{\"widgets\": $(cat widgets.json)}" > update.json
orq monitors update <monitor_id> --from-file update.json -o json
```

To remove all widgets send `{"widgets": [], "update_mask": "widgets"}`. Without `update_mask`, an empty array is ignored and the widgets stay (probed). `update_mask` paths are camelCase: `displayName`, `description`, `widgets`, `defaultRange` (`default_range` is rejected); a masked path absent from the body clears it, except `displayName`, where an empty value is a 400. The JSON-body `update_mask` form was not exercised. Through legacy MCP `default_range: ""` does not clear the range; v3 `monitors_update` takes `update_mask` like the CLI body.

Done when the response `widgets` has the new definition and the same count as before.

### 4. Per-team, per-user, per-project

No team dimension exists. Choose by what the data carries:

- Per project: `group_by: ["project"]` on `genai.*`, or one project-scoped monitor per team.
- Per user, LLM spend: `group_by: ["identity"]` on `genai.*` (values are UUIDs, not emails). Per user, Claude Code: Recipe 5.
- Per custom key: send `metadata.team` (or `attributes.team`) on traces, then use an `orq.gen_ai.*` metric. `genai.*` metrics reject `metadata.*` (HTTP 400 `group_by not allowed for metric`); `orq.gen_ai.*` and raw trace metrics accept it:

  ```json
  {"source": "MONITOR_TELEMETRY_SOURCE_TRACES", "metric": "orq.gen_ai.cost", "operation": "sum", "group_by": ["metadata.team"]}
  ```

  Preview with `orq telemetry query ... --group-by metadata.team` first and confirm the groups hold your team values. `cost.total` is span-level and about 9 times lower than `genai.cost` (22.36 against 195.7 over 7 days, one workspace); never use it for spend. `orq.gen_ai.*` metrics are monitor-only: alerts reject them.
- Per tag: `group_by: ["tag"]` or filter `tag` on `genai.*`.

### 5. Claude Code usage dashboard

Claude Code exports OTel metrics into the `metrics` source: `claude_code.cost.usage`, `claude_code.token.usage`, `claude_code.session.count`, `claude_code.commit.count`, `claude_code.pull_request.count`, `claude_code.lines_of_code.count`, `claude_code.active_time.total`, `claude_code.code_edit_tool.decision`. Operations: `sum`, `count`, `avg`, `min`, `max`, `rate`, `increase`. Non-`genai.*` metrics need an explicit source and operation:

```json
{"source": "MONITOR_TELEMETRY_SOURCE_METRICS", "metric": "claude_code.cost.usage", "operation": "sum", "group_by": ["attributes.user.email"]}
```

Per user: group by `attributes.user.email`. Per model: group by `attributes.model`, because `model` is empty on `claude_code.*`. Other attributes: `attributes.type` (`input`, `output`, `cacheRead`, `cacheCreation`), `attributes.session.id`, `attributes.terminal.type`. `claude_code.cost.usage` carries no currency. Its default operation is `rate`, so choose `sum` or `increase` deliberately.

Preview first: `orq telemetry query --source TELEMETRY_SOURCE_METRICS --compute '[{"metric":"claude_code.cost.usage","op":"sum"}]' --from 7d --to now --mode scalar`. Dimensions come from `list-capabilities`; custom attributes are `attributes.<key>`. Cost per commit or per pull request is a formula: say it is not possible (a known gap) and show cost and commit count as two widgets. Cost per user is possible (group by `attributes.user.email`).

### 6. Alert with a notifier

Create the notifier first. Types: `NOTIFIER_TYPE_EMAIL` (`emails`), `NOTIFIER_TYPE_SLACK_WEBHOOK` (`incoming_webhook_url`), `NOTIFIER_TYPE_WEBHOOK` (`webhook_url`, optional `headers`, each value a string or `{"secret": true, "value": "..."}`). Webhook URLs must be https. A notifier cannot be deleted while an alert references it: first clear the alert's `notifier_ids` (`orq alerts update <alert_id> --from-file` with `{"notifier_ids": []}`; the server accepts this body, but clearing an alert that already has a notifier is unverified (alert update has no `update_mask`), so check that the response lists no notifier before deleting it). Creating one is real: ask before sending to an address or URL the user did not name.

```sh
orq notifiers create --display-name "Cost alerts" --type NOTIFIER_TYPE_SLACK_WEBHOOK \
  --incoming-webhook-url "<url>" -o json
```

Then the alert (`--example` prints a skeleton):

```sh
cat > alert.json <<'EOF'
{
  "display_name": "Daily cost above 50 USD",
  "scope": "ALERT_SCOPE_PROJECT",
  "project_id": "<project-id>",
  "query": {"source": "ALERT_TELEMETRY_SOURCE_TRACES", "metric": "genai.cost", "operation": "sum"},
  "condition": {"comparator": "gt", "threshold": 50, "window": "1d", "interval": "1h"},
  "notifier_ids": ["<notifier-id>"]
}
EOF
orq alerts create --from-file alert.json -o json
```

`window` `1d` is a rolling 24 hours evaluated every `interval`, not a calendar day. To watch one model, get valid values with `orq telemetry list-facet-values --source TELEMETRY_SOURCE_TRACES --metric genai.cost --field model --from 7d --to now`, then add `"filters": [{"field": "model", "op": "eq", "values": ["<model>"]}]` to `query`. Evaluator rate alerts (`genai.evaluator.pass_rate`) use fractions from 0 to 1, so 90 percent is `0.9`.

Rules, all enforced by the server:

- One scalar value per alert. `group_by` is not a field: the CLI accepted it and silently dropped it (probed), so the alert watches the ungrouped total. For per-user, per-model or per-team alerts create one alert per value with a `filters` entry on `identity`, `model`, `tag` or `project`.
- Traces alerts take `genai.*` metrics, and `operation` must be the metric's own (`genai.cost` is `sum`, `genai.error_rate` is `rate`, `genai.latency.p95` is `p95`). A wrong operation returns `trace metric ... requires operation`.
- Metrics alerts (`ALERT_TELEMETRY_SOURCE_METRICS`, for example `claude_code.cost.usage`) need an explicit `operation` and a scalar metric; filters may use `attributes.*`.
- `window`: `5m 15m 30m 1h 4h 1d`. `interval`: `5m 15m 1h 1d`. `delay` (optional): `30s 60s 120s 300s 600s`. `comparator`: `gt gte lt lte eq`.
- Optional `degraded_threshold` (must lie on the recovery side of `threshold`) and `resolve_threshold`; neither works with `eq`.
- `scope`: project alerts need `project_id`; workspace alerts (`ALERT_SCOPE_WORKSPACE`) omit it and need admin. Scope, project and source are immutable; changing the source means a new alert.
- Max 10 `notifier_ids`; trace alerts take up to 19 filters (17 for `genai.evaluator.score.avg`), metrics alerts up to 20. A `logs` source is silently coerced to traces, so the error you see is about an unknown trace metric. Traces alerts accept `genai.*` only (`orq.gen_ai.cost` and `cost.total` are rejected).
- Plan limits: free, team, consumption, sandbox, pov and unknown plans get 2 alerts and a 1h minimum interval; growth and pro get 10 and 5m; custom gets 20 and 5m. Disabled alerts count toward the cap, so delete test alerts immediately. Exceeding gives a resource-exhausted or interval-below-plan-minimum error.
- Read history with `orq alerts list-triggers <alert_id>` and `orq alerts list-trigger-events <alert_id> <trigger_id>`. Test with `"enabled": false` and no `notifier_ids` when you only need the create to succeed.

Done when `alert.status` is `ok` and `notifier_ids` lists the notifier.

### 7. Read a monitor's data for any period

No monitor endpoint returns chart data. `orq monitors get` returns only the widget definitions; run each widget's query through `orq telemetry query` for the period you want. This is how to analyze a board at a point in time or compare periods.

1. Get the queries:

   ```sh
   orq monitors get <monitor_id> -o json -j 'monitor.widgets' > widgets.json
   ```

2. Run each widget's query with an absolute window. Translate the widget query: `operation` becomes `op`, the source drops its `MONITOR_` prefix (`TELEMETRY_SOURCE_TRACES`), every `group_by` entry becomes a `--group-by`, and `filters` passes through unchanged. Several computes with the same grouping can share one call:

   ```sh
   orq telemetry query --source TELEMETRY_SOURCE_TRACES \
     --compute '[{"metric":"genai.cost","op":"sum"},{"metric":"genai.requests","op":"count"}]' \
     --from 2026-11-23 --to 2026-11-30 --time-zone Europe/Amsterdam \
     --mode scalar -o json </dev/null
   ```

   Rows come back as `data[].group` and `data[].metrics["<metric>:<op>"]`.
3. Pick the shape per widget type: `bignumber`, `toplist`, `table`, `donut` and `breakdown` use `--mode scalar` (add `--limit` for the widget's top-N); `timeseries` uses `--mode timeseries --grain day` (or `hour`), one row per bucket in `data[].timestamp`.
4. To compare periods, run the same call once per window (last week against the week before) and diff the results yourself.

- `--from` and `--to` take dates, RFC 3339 times or relative values (`7d`, `now-24h`). `--to` is required. The window is `[from, to)`, so `--to 2026-11-30` excludes that day.
- The window must fall inside the workspace retention (30 days on the probed workspace; `--from 30d` already fails by a second). Older periods cannot be read. A query is capped at 90 days and 30 seconds.
- Pass `--time-zone` so day buckets match the console's local days.
- Add `</dev/null` when calling `orq` inside a `while read` loop: it reads stdin and swallows the loop's input.
- Results match the console only for the same window and time zone; the board's `default_range` is relative to now.

Done when every widget has a result for the requested window.

## Wire format differences

| | CLI (`orq monitors`) and v3 MCP (`monitors_create`) | Legacy MCP (`create_monitor`) |
|---|---|---|
| Widget query key | `queries`: array of exactly one | `query`: one object |
| `source` for `genai.*` | optional | optional |
| `source` for anything else | always the full enum (a short `traces` is silently dropped and yields a misleading `explicit source and operation` error); use `MONITOR_TELEMETRY_SOURCE_METRICS` or `_TRACES`; lowercase `metrics` fails with `explicit source and operation` | lowercase `traces`, `metrics`, `logs` |
| `widget_id` | v3 MCP: required on every widget. CLI: optional, assigned when missing | optional, assigned when missing |
| Widget types | six, including `donut`, `breakdown` | four, no `donut`, `breakdown` |
| Empty the widgets | `update_mask: "widgets"` | pass `[]` |
| Omit `project_id` on create | workspace-wide | workspace-wide too, so pass it deliberately |
| Clear `default_range` | `update_mask` with `defaultRange` | `""` fails; use the CLI mask |
| `orq telemetry query` compute | `{"metric","op"}` | not available |

Reading a monitor back through the CLI returns `queries` and enum sources; presets from legacy MCP return `query` and lowercase sources. Translate when moving a preset into a CLI file. Precaution, unverified: do not round-trip a monitor that has `donut` or `breakdown` widgets through legacy MCP `get_monitor` and `update_monitor`, because legacy MCP does not model those types.

## Other limits

- 30 widgets per monitor; widget title 120 characters; `display_name` 255; description 1024.
- Per widget: `group_by` at most 5 and `filters` at most 20, AND-ed only (no OR); `limit` 0 to 5000; layout is a 12-column grid (`x + w <= 12`, `h <= 48`).
- Widget type rules: `bignumber` takes no `group_by` and no `grain`; `toplist` and `table` need at least one `group_by` and no `grain`; `donut` needs exactly one; `breakdown` needs one or two. Details in the resource file.
- `default_range` values: `5m 15m 30m 1h 6h 12h 1d 7d 14d 30d 60d 90d`.

## Constraints

- MCP and CLI can point at different workspaces: an id from one may 404 in the other. Compare `orq whoami` with the MCP `list_monitors` (v3: `monitors_list`) result before mixing them.
- Delete test objects at once: `orq monitors delete <id> --force`, `orq alerts delete <id> --force`.
- Ask before creating a notifier or enabling an alert that sends to someone the user did not name.
- Put JSON in files (`--from-file`), not inline shell strings.

**orq tool broken, confusing or missing something?** After the task, offer to report it with the `submit_feedback` (v3: `feedback_submit`) MCP tool: [`report-a-problem.md`](../orq-shared/resources/report-a-problem.md).
