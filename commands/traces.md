---
name: traces
description: Query and summarize traces with filters — debugging entry point before orq-analyze-traces
argument-hint: "[--deployment <key>] [--last <duration>] [--limit <n>]"
allowed-tools: AskUserQuestion, Bash(orq auth whoami:*), mcp__orq-workspace__list_traces, mcp__orq-workspace__query_analytics, mcp__orq-workspace__traces_search, mcp__orq-workspace__traces_list_fields, mcp__orq-workspace__analytics_query, mcp__orq-workspace__reporting_query
---

# Traces

Query production traces from the orq.ai platform and display a summary. Use this as a debugging entry point — once you spot a problem, hand off to the `orq-analyze-traces` skill for deep analysis.

## Instructions

**Legacy or v3 MCP?** `get_agent` (v3: `agents_retrieve`): call the name the session offers, whatever the server is called; with both, v3 first, legacy for what v3 lacks. `orq mcp` is v3 without `finder_search_entities`. Detection and arguments: `skills/orq-shared/resources/mcp-versions.md`.

### 1. Parse arguments

Extract filters from `$ARGUMENTS`. All are optional:

- `--deployment <key>` — filter by deployment key (exact match)
- `--last <duration>` — time window: `1h`, `6h`, `24h`, `7d`, `30d` (default: `24h`)
- `--limit <n>` — max traces to return (default: `20`)

If `$ARGUMENTS` is empty, use defaults (last 24h, limit 20, no filters).

If the user provides plain text instead of flags (e.g., `/orq:traces errors from today`), interpret the intent and map to the appropriate filters. Legacy `list_traces` has no status filter, so for a request like "errors":

1. Call `query_analytics` (v3: `analytics_query`, same arguments) with `metric: "errors"`, the time window as `time_range` and `limit: 100`. `total_errors` is the exact count; use it in the summary. It covers the whole workspace: there is no deployment filter, so say so when the user asked for one.
2. Find the newest hours with errors. Rows are per hour, or per day for windows over 48 hours. For a day, call it again with that day and `granularity: "1h"`.
3. Call `list_traces` (v3: `traces_search`, with those hours as `from` and `to`, and the `sort` from step 2) with `limit: 50` for those hours only, newest first, at most 5 calls in total. Failed traces have `attributes.otel.status_code` set to `ERROR`.
4. Show up to 10 failed traces. Some counted errors have no failed trace in the list. If you found fewer than 10 after 5 calls, stop, show what you have and say so.

On `orq mcp` without legacy, which has no `analytics_query`: replace step 1 with `reporting_query` (`metric: "genai.errors"`, `from`, `to`, `grain: "hour"`). On v3, `traces_search` can also filter on status: `filters: [{field: "status", op: "eq", values: ["error"]}]`. That matches the trace's own status only, so a trace whose error is on a child span is missed; keep steps 1 to 3 for the count.

`orq mcp` reads only the projects the CLI's key can reach: retry an empty or unexpectedly short result on the legacy tool if connected, else say the result covers only those projects.

### 2. Map arguments to parameters

The legacy `list_traces` MCP tool takes named parameters, not a filter string (v3 `traces_search`: see below). Map the parsed arguments:

- `--deployment` → `entity_key`
- `--last` → `start_time_after`: now minus the duration, as ISO 8601 UTC (e.g. `2026-03-13T00:00:00Z`)
- `--limit` → `limit` (maximum 50)
- A model named in plain text → `model` (e.g. `gpt-4o`)

Pass only the parameters the user asked for. Other filters (`type`, `project_id`, `thread_id`, `search`, evaluator filters) are listed in the tool's input schema.

v3 `traces_search` takes a time window and a filter list instead:

- `--last` → `from`: now minus the duration, and `to`: now, both RFC 3339 UTC. Both are required.
- `--limit` → `limit` (maximum 200)
- Always pass `sort: [{field: "end_time", order: "desc"}]`. Without it rows are not time-ordered, and a capped fetch can miss the newest traces.
- `--deployment` and a model → one entry each in `filters`, as `{field, op: "eq", values: ["<value>"]}`. Take the field name from `traces_list_fields`; do not reuse the legacy parameter names. Every value is a string.
- If `traces_list_fields` lists no deployment-key field (`deployment_environment` is not one): use legacy `list_traces` with `entity_key` when legacy is connected, else tell the user the deployment filter is unavailable. Never drop it silently.

### 3. Fetch traces

Call the `list_traces` (v3: `traces_search`) MCP tool with the parameters from step 2. Results come back newest first; if `has_more` is true and more traces are needed, pass the returned `next_cursor` as `cursor` to fetch the next page. On v3 the rows are in `data`, and the returned `next_page_token` goes in `page_token`.

### 4. Display the summary

Present traces in a scannable format, not raw JSON.

**Header, overview line, and workspace link:**

```
# Orq.ai Traces — Recent Activity

Traces (last 24h): 47 total — 41 success, 4 error, 2 timeout
```

`list_traces` (v3: `traces_search`) returns no total. When `has_more` is true, word the overview as "of the N fetched" instead of "N total".

Then add: `View and filter traces at **[Traces → my.orq.ai](https://my.orq.ai/)**.`

**Then list traces grouped by status (errors first), each trace as a link to it in Studio:**

```
Errors (4)

| # | Time (UTC)       | Duration | Trace |
|---|------------------|----------|-------|
| 1 | Mar 13, 14:22:07 | 209ms    | [b422a93c](<https://my.orq.ai/acme/traces/(trace:b422a93c8b34ddfa70eaf5c7e3705c19)>) |
| 2 | Mar 13, 13:01:06 | 192ms    | [4f195772](<https://my.orq.ai/acme/traces/(trace:4f1957728f7b0a6ba6b3ce0fd1679c4a)>) |

Success (showing 10 of 41)

| # | Time (UTC)       | Duration | Trace |
|---|------------------|----------|-------|
| 1 | Mar 13, 15:30:58 | 493ms    | [2d8781e8](<https://my.orq.ai/acme/traces/(trace:2d8781e8d628b89e9bde9fcdf7f80827)>) |
```

If a link opens on "No spans match your search", switch the Traces project selector to **All projects** and reload.

#### Formatting rules

- **Every trace is a link, never a bare id.** Build `<host>/<workspace-key>/traces/(trace:<trace_id>)` with the host and workspace key resolved as in the `orq-trace-format` skill (`skills/orq-trace-format/SKILL.md`); label it with the first 8 characters of the trace id. `my.orq.ai/acme` above is an example; never hardcode it.
- Only when neither the workspace key nor the host can be resolved, say so once and show the full 32-character trace id instead.
- Use a Markdown table so the links are clickable.
- Adapt fields based on what the API returns. Prioritize: timestamp, entity, error message or latency/tokens, trace link.
- Show errors and failures first — they're why the user is here.
- Cap each group at 10 items. If there are more, show the count.

### 5. Suggest next steps

After displaying traces, if there are errors, suggest:

> "To analyze these failures in depth, use the `orq-analyze-traces` skill."

### 6. Error handling

- **Auth errors** — "Authentication failed. Check that your `ORQ_API_KEY` is valid."
- **No traces found** — "No traces found matching your filters. Try broadening the time window or removing filters."
- **MCP errors** — "Could not reach the orq.ai MCP server. Make sure it's configured: `claude mcp add --transport http orq-workspace https://my.orq.ai/v2/mcp --header 'Authorization: Bearer ${ORQ_API_KEY}'`"
