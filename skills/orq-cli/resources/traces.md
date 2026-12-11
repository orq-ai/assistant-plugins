# orq CLI: trace queries

Read this before any `orq traces` or `orq logs` command. It is the canonical source for the CLI trace query rules that `orq-shared` builds on.

### The trace filter contract

`--filters` is the other thing agents reliably get wrong on `traces search`. Do not guess the shape. It is `field` / `op` / `values`, where **`values` is always an array, even for `eq`**:

```sh
set -o pipefail
# -v-7d is BSD/macOS. On GNU/Linux: date -u -d '7 days ago' +%Y-%m-%dT%H:%M:%SZ
orq traces search -o json \
  --from "$(date -u -v-7d +%Y-%m-%dT%H:%M:%SZ)" --to "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --limit 100 \
  --sort '[{"field":"end_time","order":"desc"}]' \
  --filters '[{"field":"status","op":"eq","values":["error"]}]' \
  | jq -r '.data[].trace_id'
```

The window is computed rather than hard-coded so it cannot age past the 30-day retention boundary, and the sort is explicit because results are otherwise unordered. Both are covered below.

The two near-miss spellings both fail, and on 8.6.9 the errors at least name the offending key (5.1.0 gave misleading messages for both — a regex mismatch for `operator` and `expects exactly one value` for `value`):

```
"operator" instead of "op" ->
  HTTP 400: proto: (line 1:31): unknown field "operator"

"value" instead of "values" ->
  HTTP 400: proto: (line 1:41): unknown field "value"
```

An `op` outside the set is rejected with the API's own validation regex: `filters[0].op: does not match regex pattern ^(eq|neq|in|not_in|gt|gte|lt|lte|between|contains|exists|not_exists)$`. Which of those a given field accepts is in its `list-fields` entry (`operators`); for example `trace_id` accepts `eq`, `neq`, `in`, `not_in` and `contains`.

### Only one sort exists; ordering is not promised without it

Exactly one sort is accepted, and `list-fields` agrees: `end_time` is the only field with `sortable: true`. `started_at` is rejected:

```sh
--sort '[{"field":"end_time","order":"desc"}]'      # the only supported sort
--sort '[{"field":"started_at","order":"desc"}]'
# HTTP 400: invalid sort: only end_time desc is supported   (re-verified on 8.6.9)
```

On 5.1.0 an unsorted `traces search` came back only partly in time order (40 rows over 7 days, descending for the first 8 and then not). On 8.6.9 an unsorted 40-row page over 7 days was fully descending by `end_time`. That is an observation, not a contract: to answer "what is the latest trace", pass the sort explicitly rather than relying on `data[0]`.

### The retention window

On 5.1.0 a window starting more than 30 days back was a hard `400` (`range outside retention: requested range starts before 30 day retention`). **That did not reproduce on 8.6.9:** `--from` 31, 45, 90 and 400 days back were all accepted and returned rows. Whether older traces are actually retained, or the range is silently clamped, was not established, so keep computing the window relative to now rather than hard-coding `--from`, and do not read an old window's result as complete.

`--from` and `--to` are optional on 8.6.9: `orq traces search --help` says that with neither, the window is the last 7 days.

Discover field names rather than guessing them:

```sh
orq traces list-fields -o json     # queryable fields, under `data`
orq traces list-facets -o json     # facetable fields
```

The registry **grows and renames between releases**: 56 → 57 fields in one afternoon when `attr.*` became `attributes.*`, 66 on 5.1.0, **168 on 8.6.9** (and 50 facets). Each entry now carries `name`, `type`, `operators`, `sortable`, `facet`, `groupable`, `scope` and an `aliases` list, and 108 of the 168 have aliases (for example `operation` is also `attributes.gen_ai.operation.name`), so a renamed field can stay reachable under its old spelling. A name that resolves to nothing now **fails loudly**: `HTTP 400: invalid filter: unknown field "attr.nonexistent_zzz"`. On 5.1.0 it returned zero rows without erroring, which looked exactly like "no matching traces", so a script written for 5.1.0 may carry a workaround it no longer needs. Resolve names at call time; never hard-code one from this document.

### Reading a conversation: `traces conversation`

> **Probed against 8.6.9 (API 4.14.20), 2026-09-21,** on a live trace with a 3-message conversation (first probed on 8.5.2, RES-1507), under the `traces thread` name that release used: `--spans` (marks the chosen span, `NOTE` says why others were skipped), the default `xml` and `markdown` renders, `--slice`, `--max-chars`, `-o json` (keys `messages`, `source`), and the exits below all behaved as documented. `--include` was not re-run. The 11.0.0 flags (`-x/--exclude`, `--tool-max-chars`, the `[omitted: N characters]` stubs) are from the 11.0.0 changelog and help, not probed live. The 11.4.0 rename is from orq-cli#122, not probed.

**The name depends on the CLI version.** From **11.4.0** it is `orq traces conversation`, short alias `conv`; `thread` still runs there as a hidden, deprecated spelling (same output, one warning on stderr) and will be removed later. **10.0.0 through 11.3.x** and 7.4.0 through 8.x have only `thread`; 9.0.0 briefly had `conversation`. Flags and the `-o json` schema are the same under every name. The `xml` render wraps turns in `<conversation …>` from 11.4.0 (either spelling) and `<thread …>` before. `orq traces --help` lists the name you have.

`orq traces conversation <trace-id> [span-id]` renders a trace's conversation instead of its span JSON. Added in 7.4.0 (RES-1507) and substantially extended by 8.5.2. **Do not reconstruct a conversation out of `get-span` attributes** — the payload shapes differ per dialect (Chat Completions, OpenAI Responses, the flattened OpenTelemetry GenAI shape orq collectors emit) and `conversation` normalizes all three into one model. It is also far cheaper to read: on one live Responses span the default render was roughly an order of magnitude smaller than the raw `get-span -o json`, and `-o json` about a quarter of it.

```sh
orq traces conversation <trace-id>                     # picks the span, names it in the output
orq traces conversation <trace-id> <span-id>           # that span, nothing else
orq traces conversation <trace-id> --spans             # which span it picks, and the alternatives
orq traces conversation <trace-id> -o markdown         # to paste into a ticket or chat
orq traces conversation <trace-id> -o json             # canonical conversation, not the raw span
orq traces conversation <trace-id> --slice -1          # last message; also 2, 2:, :-1, 1:3
orq traces conversation <trace-id> --match get_weather # only turns matching a regexp
orq traces conversation <trace-id> -i user,assistant   # only these parts
orq traces conversation <trace-id> -x reasoning        # every part but these
orq traces conv <trace-id> --tool-max-chars 200        # short tool results; `conv` is the alias
```

**Its `-o` is its own, not the CLI-wide one.** The enum is `[xml, markdown, json, yaml, toon]`, default `xml`; `ORQ_OUTPUT_FORMAT` and the config file are not read, so the workspace default never reaches this command. `-o table` is refused outright, before any request (a bad invocation, see [Exit codes](../SKILL.md#exit-codes)):

```
Error: --output-format: "table" is the CLI-wide default layout, and a conversation has no columns to lay out.
This command takes [xml, markdown, json, yaml, toon]; xml is what it renders when you ask for nothing
```

Two human renders, and the difference is a security property, not taste. **`xml`** (default) frames turns as `<message index=… role=…>` elements and escapes its own tag names where they appear in recorded content, so a span body cannot forge a turn or desync the indices `--slice` refers to. **`markdown`** uses `## USER [1]` headings and fenced JSON for tool arguments — readable, pasteable, and forgeable by content. Default to `xml` for anything you will act on; reach for `markdown` when a human is reading it.

In both, the `index` is the `--slice` index and the system message is `0`, so `--slice 0` is the system prompt. Missing content is named rather than invented: `[content unavailable]`, `[content unavailable: N items]`, `[truncated: N more characters]`, `[omitted: N characters]` (a turn `-i`/`-x` left out, 11.0.0+), `[unsupported content: <type>]`, `[redacted thinking]`.

Flags beyond `-o`, verified live on 8.5.2 unless marked:

- `--spans` prints the span table instead of a conversation: `TRY` (read order, not a ranking), `SPAN`, `TYPE`, `STARTED`, `TURNS` (messages found, blank when not read), `NAME`, `NOTE` (why a span was passed over), with `*` on the one selected. Run it when you doubt the selection — `TURNS` is what tells you the right span was picked.
- `--match <regexp>` keeps messages whose recorded text matches, searching message text, reasoning, JSON values, and tool calls by name, id and arguments. Case-insensitive; `(?-i)` inline to respect case. Surviving messages **keep their original indices**, so a filtered render can read `0, 2, 4`.
- `-i/--include` renders only the named parts: `system` (covers developer), `user`, `assistant`, `tool`, `reasoning`. Naming no role keeps every role, so `-i reasoning` is the thinking from all of them and `-i user,assistant` is the turns without it.
- `-x/--exclude` (11.0.0+) is the complement: it renders everything but the named parts, from the same list. `-x reasoning` is every turn without the thinking, `-x tool` the conversation without tool payloads. `--include` and `--exclude` cannot be combined; pass one or the other.
- **A left-out turn is stubbed, not deleted** (11.0.0+, either flag). It keeps its place and its role, with `[omitted: N characters]` instead of its content, so the reader still sees that, say, a tool returned something; N counts the characters the span recorded. Under `-i reasoning` every message's body is that stub. Reasoning left out of a turn that still shows its body is dropped without a stub. In `-o json` a stub is a content part `{"type": "omitted", "omitted_chars": N}`, and a stubbed assistant turn keeps its tool calls' `id` and `name` with `arguments` null, so a result still pairs with its call.
- `--reasoning` is gone (removed in 11.0.0; 10.3.1 and earlier have it and no `-x`). Use `-x reasoning` where `--reasoning=false` was; the old flag now fails with an unknown-flag error.
- `--max-chars` (default **4000**) cuts each rendered block and appends `[truncated: N more characters]`; `--max-chars 0` lifts the cap. Applied last, so `--match` still searches the full text. Only text inside elements is cut, so the XML stays well-formed. The default applies to `xml` and `markdown`: `-o json|yaml|toon` emit the conversation **uncut** unless `--max-chars` or `--tool-max-chars` is passed explicitly (11.0.0+; before that they ignored both). A cut there keeps the marker in the text and reports the count in `truncated_chars`.
- `--tool-max-chars` (11.0.0+) is the same cap for what tool calls returned, and nothing else; `0` is no cap. Unset, it follows `--max-chars`. The arguments of an assistant's tool call stay as `--max-chars` cuts them.

Filters compose in a fixed order: `--slice`, then `--match`, then `--include` or `--exclude`, then `--max-chars` / `--tool-max-chars`.

Three exit-code facts, each from a recorded call on 8.5.2:

- **An empty selection is exit 0, not an error.** `--slice 99:` on a 5-message conversation, and `-i reasoning` on one with none, both printed the header (`<thread …>` on that release, `<conversation …>` from 11.4.0) with no messages and exited **0**. Bounds clamp like Python; check for messages rather than trusting the exit code.
- **A bad slice expression exits 1** and names the grammar: `invalid slice expression "nonsense": expected an index or a range, for example 2, 2:, :-1 or 1:3`.
- **A trace with no conversational span exits 1**: `no supported conversation found in trace "<id>"`. That is a real answer (evaluator-only traces do this), not a bug to work around — and it is distinct from a bad id, which is `HTTP 404: trace not found`.

`-o json` / `-o yaml` / `-o toon` all serialize the same canonical structure — `messages[]` with `index`, `role`, `content[]`, optional `tool_calls[]` / `name` / `tool_call_id`, plus a `source` object carrying `trace_id`, `span_id`, `representation`, `model`, `tokens`, `duration_ms`. There is no per-message `finish_reason`. The global `-j` projects it (`-j 'source.model'` → `"gpt-4o-mini"`).

### OQL: a second query language, with its own rules

> **Probed against 8.6.9 (API 4.14.20), 2026-09-21.** Every claim below reproduced except the crash text, which changed.

`orq traces query-oql` and `orq logs query` take a pipeline expression instead of the filter/sort structure above. They are not drop-in alternatives — three things differ, and each fails in its own way.

**The source is fixed per command.** `traces query-oql` accepts only `fetch traces`; `fetch spans` and `fetch logs` both give `HTTP 400: invalid oql: query must start with fetch traces`. `logs query` takes `fetch logs`, with the grammar its help states: `fetch logs | filter <expr> | sort timestamp desc | limit N`, where `timestamp desc` is the only sort.

**Equality is not `=`.** This is the one that costs turns, because every spelling fails with the same unhelpful message:

```sh
--oql 'fetch traces | filter status = "error" | limit 2'    # invalid oql: invalid filter
--oql "fetch traces | filter status = 'error' | limit 2"    # invalid oql: invalid filter
--oql 'fetch traces | filter status eq "error" | limit 2'   # invalid oql: invalid filter
--oql 'fetch traces | filter status:"error" | limit 2'      # invalid oql: invalid filter

--oql 'fetch traces | filter status in ("error") | limit 2' # works
```

Use list membership — `in (…)` / `not_in (…)` — for equality. Combining it with a comparison is rejected too: `filter status in ("error") and total_cost > 0` gives `invalid oql: malformed list`. When a query needs mixed operators, drop back to `traces search --filters`, which supports the full operator set.

**The response is shaped differently.** OQL results are nested under `search`, not at the top level:

```json
{"object": "query",
 "search": {"data": [], "has_more": false, "next_page_token": "",
            "meta": {"from": "…", "to": "…", "request_id": "…", "row_count": 0},
            "object": "list", "total_count": "0"}}
```

So `-j 'length(data)'` is wrong here; project `search.data` or `search.meta.row_count`. And projecting a key that does not exist **fails** rather than yielding `null` — `orq logs query … -j '[length(data),has_more]'` gives `Error: formatting failed: Invalid type for: <nil>, expected: []jmespath.jpType{"string", "array", "object"}` (5.1.0 printed it as a `FATAL logs_commands.go:637` line). Confirm the envelope before projecting:

```sh
orq traces query-oql -o json --from "$F" --to "$T" --oql 'fetch traces | limit 1' -j 'keys(@)'
# ["object", "search"]
```

Both commands paginate with `--page-token` against `next_page_token`, not with the `has_more` + offset pattern used elsewhere.
