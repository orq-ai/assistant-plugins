---
name: orq-instrumentation-health
description: >
  Audit how well the traces already in an orq.ai workspace are instrumented,
  without changing anything: model and token counts, unpriced models, flat or
  orphaned span trees, missing span types, session and user id coverage and
  generic trace names, plus an opt-in pass over inputs, outputs and sensitive
  data, scored per project and per agent with example trace links. Use when
  someone asks "are my traces instrumented properly", "why are token counts
  missing from my traces", "audit the instrumentation of my existing traces"
  or "check trace quality across my agents". Do NOT use to add tracing to an
  app (use orq-setup-observability), to find out why conversations fail (use
  orq-analyze-traces), or to health-check one agent's config (use
  orq-review-agent).
allowed-tools: Read, Write, AskUserQuestion, Skill, Bash(orq traces list-fields:*), Bash(orq traces aggregate:*), Bash(orq traces search:*), Bash(orq traces list-spans:*), Bash(orq traces list-facet-values:*), Bash(orq traces conversation:*), Bash(orq pii detect:*), Bash(uv run --no-project */scripts/health_sweep.py *), mcp__orq-workspace__list_traces, mcp__orq-workspace__list_spans, mcp__orq-workspace__get_span, mcp__orq-workspace__query_analytics, mcp__orq-workspace__traces_search, mcp__orq-workspace__traces_list_spans, mcp__orq-workspace__traces_get_span, mcp__orq-workspace__traces_get_conversation, mcp__orq-workspace__traces_aggregate, mcp__orq-workspace__traces_list_fields, mcp__orq-workspace__traces_list_facet_values, mcp__orq-workspace__analytics_query
metadata:
  verified: "2026-11-24"
  surface: cli
---

# Instrumentation Health

> **This skill never writes to the platform.** The shell grant is the read verbs of `orq traces`, `orq pii detect` (a read that may be billed, see the content pass) and the bundled script, which only writes request bodies and reads the saved JSON back. The MCP grants are read tools only (`list_traces`, `list_spans`, `get_span`, `query_analytics`; v3: `traces_search`, `traces_list_spans`, `traces_get_span`, `traces_get_conversation`, `traces_aggregate`, `traces_list_fields`, `traces_list_facet_values`, `analytics_query`), for the no-CLI path below.

You audit the traces a workspace already has and say, per project and per agent, which instrumentation gaps they show and how many traces each one touches. Every gap names its fix in [`baseline-checklist.md`](../orq-setup-observability/resources/baseline-checklist.md) and hands off to `orq-setup-observability`.

**Before any trace read, read [`trace-queries.md`](../orq-shared/resources/trace-queries.md) §0 to §3 and §6; resolve which `ORQ_API_KEY` the CLI will use with the "Resolve the run key" section of [`run-key-preflight.md`](../orq-shared/resources/run-key-preflight.md).** Skip any existence check in it: this skill does not invoke anything. Trace links follow [`orq-trace-format`](../orq-trace-format/SKILL.md).

## Gotchas (read first)

Probed 2026-11-24 with `orq` CLI 12.13.0 on one project of a research workspace.

- **`list-facet-values` needs a window.** Without `--from` and `--to` it returns HTTP 400. Pass the window from `window.json`.
- **`tokens.total` is a per-trace rollup and rejects `not_exists`.** "Model but no token count" is computed as traces with a model minus traces with a model and `tokens.total exists`. The script does this.
- **A failed call carries a model and 0 tokens.** 60 of 60 zero-token traces in the probe window had `status: error`. The token checks leave errored traces out.
- **`search` returns one row per root span, not per trace.** One agent trace id came back on dozens of rows. The script dedupes and asks for 200 rows to find 20 traces.
- **`aggregate` drops the `agent_name` key for traffic with no agent**, and leaves out groups with a count of 0. A missing row is 0; the "no agent" group is the row with only `project_id`.
- **Agent wrapper spans look unpriced.** The `responses agent/<key>` span has `provider: agent`, the agent key as its model, rolled-up tokens and cost 0. The script skips those; only real model calls count as unpriced. <!-- requires: managed_agents.agents -->
- **No session id reads as `session_id == trace_id`.** The search row fills it with the trace id when the app never set one.
- **Router and Claude Code traces are flat by design.** Rows with `product: router` are exempt from the flat check. A trace whose root span is named `orq.claude_code.session` (written by the orq Claude Code trace hook) is counted in `flat_claude_code`, which is information, not a gap ([`trace-queries.md`](../orq-shared/resources/trace-queries.md) §3 saw the same).
- **`pii detect` returns counts only**, for example `{"entities":{"EMAIL_ADDRESS":1,"PERSON":1},"has_pii":true}`; no detected values come back. It rejects empty text with HTTP 400, and its response shows nothing about billing. A failed call leaves an empty or error file, which the script reports as `unobservable`, never as clean.
- **Ordinary text trips low-risk entity types.** `DATE_TIME`, `JOB_TITLE`, `URL`, `ORGANIZATION` and `PERSON` showed up in test chats. Lead with high-risk types (`IBAN_CODE`, `CREDIT_CARD`, `EMAIL_ADDRESS`, `PHONE_NUMBER`, national ids, keys) and give the rest as counts.
- **`aggregate` and `search` have no `--all-accessible-projects`.** With a project key the audit covers that one project; say which project it covered. Whether a workspace key covers every project was not tried, so report the `project_id` values the counts actually returned. `list-fields`, `list-spans` and `list-facet-values` do take the flag.
- **On HTTP 429**, wait a few seconds and rerun that one command. Never rerun the whole sweep.

## When to use

- "Are my traces instrumented properly?" / "why are token counts missing?" / "audit the instrumentation of my existing traces"
- After instrumenting several services or agents, to see which ones still have gaps
- Before trusting cost, session or user analytics built on the traces

## When NOT to use

- Add or fix tracing in the application code → `orq-setup-observability`
- Find out why conversations fail, or build a failure taxonomy → `orq-analyze-traces`
- Health-check one agent's instructions, tools, evaluators and model → `orq-review-agent`
- Render or link one trace → `orq-trace-format`

## Constraints

- **NEVER** call a create, update, delete or invoke verb. Fixes happen in the app's code, through `orq-setup-observability`.
- **NEVER** start the content pass without asking. It reads trace inputs and outputs, and `pii detect` may be billed per call: say how many calls it will make and ask a second time before sending them.
- **NEVER** paste trace content or detected values into the chat. Report entity counts by type and the trace link.
- **ALWAYS** label count checks "traces with at least one such span" over the full window, and sample checks "in N sampled traces".
- **ALWAYS** report per project, then per agent, with the "no agent" bucket named as such. Groups can overlap; never sum them.
- **ALWAYS** report what could not be checked in `unobservable` with its reason. A zero only means healthy when the group's total is above zero.
- **ALWAYS** show a trace as a Studio link, never a bare id ([`orq-trace-format`](../orq-trace-format/SKILL.md)).

## Workflow Checklist

```
Instrumentation Health Progress:
- [ ] Phase 1: Window, run directory, field check
- [ ] Phase 2: Count checks
- [ ] Phase 3: Sample checks
- [ ] Phase 4: Content pass (opt-in)
- [ ] Phase 5: Scorecard and hand-off
```

## Steps

All files go in one run directory, `./instrumentation-health-runs/<YYYYMMDD-HHMMSS>/` in the working directory, written `<run>` below; `init` creates it with `spans/`, `conversation/` and `pii/`. Run the script from the working directory as `uv run --no-project <this skill's directory>/scripts/health_sweep.py`, written `health_sweep.py` below. Every `orq` command adds `-o json` and redirects into `<run>`.

### Phase 1: Window, run directory, field check

1. Ask nothing about the window unless the user named one: the default is 7 days, `--days N` overrides. Run `health_sweep.py init <run> --days 7`. It writes `window.json` and the count bodies under `<run>/bodies/`.
2. `orq traces list-fields -o json > <run>/fields.json`. The script marks a check `unobservable` when its field or operator is missing there.

**Done when** `window.json`, `fields.json` and five `bodies/count-*.json` exist.

### Phase 2: Count checks

3. For each of `total`, `model`, `model-tokens`, `model-tokens-zero`, `user-id`: `orq traces aggregate --from-file <run>/bodies/count-<check>.json -o json > <run>/count-<check>.json`.
4. `orq traces list-facet-values name --from <from> --to <to> -o json > <run>/names.json`, with `from` and `to` from `window.json`, so the names cover the same project as the counts.
5. If `count-total.json` has no rows, rerun step 3 for `total` once to rule out a transient empty result ([`trace-queries.md`](../orq-shared/resources/trace-queries.md) §0). Still empty: tell the user there are no traces in the window and stop.

**Done when** the five count files and `names.json` are saved, or the user was told the window is empty.

### Phase 3: Sample checks

6. `health_sweep.py plan <run>` writes one search body per group and prints the groups with their trace counts.
7. For each group `n`: `orq traces search --from-file <run>/bodies/search-<n>.json -o json > <run>/search-<n>.json`.
8. `health_sweep.py sample <run>` picks up to 20 traces per group, 60 across all groups, and prints their ids in `list_spans`, and the up to 5 per group for Phase 4 in `content_pass`.
9. For each id: `orq traces list-spans <trace_id> --limit 100 -o json > <run>/spans/<trace_id>.1.json`. While the saved page has `has_more: true`, fetch the next with `--page-token <next_page_token>` ([`trace-queries.md`](../orq-shared/resources/trace-queries.md) §3) into `<trace_id>.2.json`, `.3.json` and so on. A trace left unpaged is reported `unobservable`, never healthy.

**Done when** every sampled trace has its pages saved up to `has_more: false`.

### Phase 4: Content pass (opt-in)

10. Ask with `AskUserQuestion`: **run the content pass** or **skip it**. Say that it reads the inputs and outputs of up to 5 sampled traces per group, sends that text to `orq pii detect`, and that those calls may be billed. Also say that the text is saved under `<run>` until step 14, which deletes it.
11. On yes: for each id in `content_pass` from step 8, `orq traces conversation <trace_id> -o json --tool-max-chars 500 > <run>/conversation/<trace_id>.json` (the default `--max-chars 4000` stays).
12. `health_sweep.py pii <run>` writes one `pii/<trace_id>.body.json` per non-empty conversation and prints `pii_calls`. Ask a second time, with that number: **send N `pii detect` calls** or **skip sensitive data**.
13. On yes: for each body, `orq pii detect --from-file <run>/pii/<trace_id>.body.json -o json > <run>/pii/<trace_id>.json`.

**Done when** the user skipped the pass, or every conversation and approved `pii detect` response is saved.

### Phase 5: Scorecard and hand-off

14. `health_sweep.py score <run> > <run>/scorecard.json`. It deletes `conversation/` and the `pii` request bodies after reading them and keeps the content findings (trace ids and entity counts) in `<run>/content-scored.json`, so a second run gives the same scorecard.
15. Answer in chat, per project, then per agent:

    | Check | Read from | Gap means | Fix (baseline checklist) |
    |---|---|---|---|
    | Model, no token count | `counts.model_no_tokens` | the provider or framework does not report usage | #2 token usage |
    | Model, 0 tokens | `counts.model_tokens_zero` | usage recorded as zero on successful calls | #2 token usage |
    | Provider, no model | `sample.provider_no_model` | the LLM span lacks `gen_ai.request.model` | #1 model name |
    | Span type missing | `sample.type_missing` | spans were not typed by the instrumentor | #5 span types |
    | Tokens, no cost | `sample.tokens_no_cost` | cost is 0 or missing: the model is not priced in orq, or it is free or self-hosted | model pricing, AI Router |
    | Orphan parent | `sample.orphan_parent` | a span points at a parent that never arrived (lost export or context) | #4 hierarchy |
    | Flat tree | `sample.flat` | three or more linked spans, all children of the root | #4 hierarchy |
    | Flat Claude Code session | `sample.flat_claude_code` | information only, the trace hook's shape | none |
    | No session id | `sample.no_session_id` | suggestion only; expected for single-turn apps | Phase 5 enrichment |
    | User id set | `counts.user_id_set` of `traces` | suggestion only | Phase 5 enrichment |
    | Generic names | `generic_names` | per project, not per group; router names such as `responses.anthropic` are normal | #3 trace names |
    | Empty input or output | `content.no_input`, `content.no_output` | capture is off or the wrong span is captured | #7 input and output |
    | Sensitive data | `content.pii` | entity counts by type (see the gotcha on low-risk entity types) | #6 sensitive data |

    Give each gap its count and denominator, up to 3 example traces as links (`examples` in the scorecard; for `model_tokens_zero`, `orq traces search --from-file <run>/bodies/examples-model-tokens-zero.json -o json` and take up to 3 distinct `trace_id`; `model_no_tokens` is a subtraction and has no example links), and the fix. Then the `unobservable` list, and `content_pass` (`skipped`, `no pii` or `done`). State the window, the project covered, and that a longer window may run past retention.
16. Offer `orq-setup-observability` for the fixes, naming the gaps it would address. Tell the user `<run>` keeps span summaries and the scorecard, no conversation text, and that they can delete it.

**Done when** the scorecard was given in chat with counts, denominators, example links and `unobservable`, and nothing was written to the platform.

## Without the CLI

When the `orq` CLI is not installed, the audit still runs, with fewer exact counts and no bundled script. Reads go through MCP tools or HTTP routes, following the "Without the CLI" section of [`trace-queries.md`](../orq-shared/resources/trace-queries.md) (§8); everything above that says "never write", "link, never a bare id" or "report `unobservable`" applies unchanged. Keep the window inside the 30-day retention and compute it by hand (`from` / `to`, RFC3339).

**Legacy or v3 MCP?** `get_agent` (v3: `agents_retrieve`): call the name the session offers, whatever the server is called; with both, v3 first, legacy for what v3 lacks. `orq mcp` is v3 without `finder_search_entities`. Detection and arguments: [`mcp-versions.md`](../orq-shared/resources/mcp-versions.md). The v3 trace tools take the fields of the CLI body files, so a v3 session gets exact counts.

- **Count checks (Phase 2).** There is no plain aggregate route. For a total and per-project volume, use MCP `query_analytics` (v3: `analytics_query`, hosted only) (`group_by` `project_id`, `model` or `agent_name`) or page `POST /v3/traces/search` (copy `next_page_token` into the body as `page_token` until `has_more` is false) and count distinct `trace_id`s on the client. Legacy MCP `list_traces` takes named parameters only and has no field filter, so "model but no token count", "model and 0 tokens" and "user id set" cannot be counted exactly there: read them from the sampled spans and report the full-window counts as `unobservable` (no CLI aggregate). On v3 none of this applies: call `traces_aggregate` once per check with `from`, `to`, `group_by: ["project_id", "agent_name"]`, `compute: [{"metric": "trace_id", "op": "count"}]` and the check's `filters`. Field names, operators and which fields are `groupable` (required for `group_by`) come from `traces_list_fields`, the values of `name` from `traces_list_facet_values`.
- **Sample checks (Phase 3).** Collect trace ids from `list_traces` (`start_time_after`, `start_time_before`, `project_id`) (v3: `traces_search` with `from`, `to` and a `filters` entry on `project_id`) or `/v3/traces/search`, dedupe on `trace_id` (a search row repeats a trace once per matching span), and take up to 20 per group and 60 in all. For each id, list its spans. Legacy `list_spans trace_id=…` returns every span with full attributes. v3 `traces_list_spans trace_id=…` (paged with `page_token` until `has_more` is false) returns span summaries only, so read each sampled span with `traces_get_span trace_id=… span_id=…` before judging its attributes. Read span types, parent links, model, token counts, cost and session id off them, one trace at a time. Generic names come from the `name` of the sampled traces. Label these "in N sampled traces".
- **Content pass (Phase 4).** Ask first, as above. Read a conversation with `get_span span_id=… mode=full` (v3: `traces_get_conversation trace_id=…`) on the model-call span or `GET /v3/traces/{trace_id}/conversation`. `orq pii detect` has no legacy MCP tool, so report sensitive data as `unobservable` (no CLI) unless the user supplies another detector (v3: `pii_detect` with `text` and `include_entities: true`, after the second question of step 12), and never paste trace text into the chat.
- **Scorecard (Phase 5).** `health_sweep.py score` reads files only the CLI flow saves, so tally the table's checks by hand from what was read, and say that the scorecard was built without the script.
- The legacy MCP server is rate-limited (about 20 requests a minute): discover over MCP and do paged sweeps over HTTP, and on a 429 wait and rerun that one call.

## Done When

- `<run>/scorecard.json` exists and every group in it was reported
- Every gap has a count, a denominator, a fix and example links; suggestions are marked as suggestions
- The content pass ran only after two yes answers, and no trace content or detected value appeared in the chat
- Anything unread is in `unobservable` with its reason

## Open in orq.ai

- **A trace:** the links from step 15, built with [`orq-trace-format`](../orq-trace-format/SKILL.md)
- **Traces view:** `<host>/<workspace-key>/traces`

## Companion skills

- `orq-setup-observability`: fixes the gaps in the application's instrumentation
- `orq-review-agent`: the setup review of one agent, which reads its traces for run health
- `orq-trace-format`: renders and links the example traces
- `orq-analyze-traces`: failure analysis once the traces are trustworthy

## Documentation & Resolution

**Lookup order: [`doc-resolution.md`](../orq-shared/resources/doc-resolution.md).** Live reads first (`orq traces list-fields`, the saved run files), then the `orq-shared` files named above.
