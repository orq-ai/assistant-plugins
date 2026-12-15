# orq CLI: output, lists, bodies and deletes

Detail for Phase 5 of [the orq-cli skill](../SKILL.md): identifiers, silent truncation, projection, request bodies and the delete gate.

## Machine-readable output

> **Probed against 8.6.9 (API 4.14.20), 2026-09-21.**

```sh
orq agents list -o json
orq agents list -o yaml
orq agents list -o json -j 'data[].{id: _id, name: display_name}'
orq agents list -o json -j 'data[0]._id' --raw   # bare scalar, no quotes
```

**Identifier names are not consistent across resources.** There are three conventions, and JMESPath returns `null` for a missing key at exit 0 — so projecting the wrong one yields a silent column of `null` rather than an error:

| Resource | Identifier | Timestamps |
|---|---|---|
| `agents`, `prompts`, `datasets`, `knowledge-bases` | `_id` | `created` / `updated` |
| `deployments` | `id` (no `_id`) | `created` / `updated` |
| `projects` | `project_id` (neither `id` nor `_id`) | `created_at` / `updated_at` |

Confirm the field on the resource you are actually querying before projecting:

```sh
orq deployments list -o json -j 'data[0]' | jq 'keys'
```

### Lists truncate silently

Most list commands cap by default and set `has_more: true`, which nothing in the output makes obvious — a default `orq deployments list -o json` returns 10 rows and looks complete. Defaults and ceilings, each measured on 8.6.9 by asking for one over the ceiling and reading the `HTTP 400`:

| Resource | Default | Max | Omitting `--limit` |
|---|---|---|---|
| `deployments` | 10 | 50 | truncates |
| `prompts` | 10 | 200 | truncates |
| `datasets` | 10 | 200 | truncates |
| `projects` | 25 | 200 | truncates |
| `knowledge-bases` | 25 | 300 | truncates |
| `agents` | none | 200 | **returns everything** |

**Always check `has_more` or pass an explicit `--limit`.** Never report a count from a default page:

```sh
orq deployments list -o json -j 'has_more' --raw      # true → the count below is wrong
orq deployments list -o json --limit 50 -j 'length(data)' --raw
```

**`agents list` returns every agent when `--limit` is omitted,** and `orq agents list --help` says so ("When not provided, returns all agents without pagination"). On 8.6.9 a bare call returned all 142 agents with `has_more: false` in about 0.8s, and `--limit 200` returned the same 142. Passing `--limit` is still harmless and keeps the call shape uniform with the other lists.

*(5.1.0 differed.)* There a bare `orq agents list` blocked for **4m16s** and failed with `HTTP 503: upstream connect error or disconnect/reset before headers`, and a single `agents retrieve <valid-key>` did the same, so it was a server-side fault on the agents detail path rather than a CLI rule. Neither reproduced on 8.6.9 (`agents retrieve` of a valid key took 0.2s). If a read hangs for minutes and ends in `upstream connect error`, treat it as an upstream fault to report, not something to tune with flags.

`-j` takes JMESPath and runs after the response is parsed. `--raw` unwraps the result so a single string comes out unquoted — use it whenever the value feeds a shell variable.

### `--query` is not the projection flag

The projection flag is the global `-j/--jmespath`. On commands whose request body has a `query` field (`traces search`, `knowledge-bases search`, `webhooks query`, …), `--query` is that **body field — a full-text search**, and a stray `-q` (muscle memory from other CLIs or older orq builds) is an unknown flag everywhere. The quiet failure is the one that costs turns:

```sh
orq traces search -q 'data[].trace_id' ...
# Error: unknown shorthand flag: 'q' in -q          <- loud, harmless

orq traces search --query 'data[].trace_id' ...
# {"data": [], "has_more": false, ...}              <- SILENT: sent as a body
#                                                      full-text search, 0 rows,
#                                                      exit 0
```

Never "fix" a rejected `-q` by reaching for `--query` — use `-j`. When you do pipe to `jq` instead, **always set `set -o pipefail`**:

```sh
set -o pipefail
orq traces search -o json --from ... --to ... | jq -r '.data[].trace_id'
```

`pipefail` is not optional here. On an API error the CLI writes the message to **stderr and leaves stdout empty**, then exits 1. `jq` reading empty input emits nothing and exits **0**, so without `pipefail` the pipeline reports success with zero rows — indistinguishable from "no traces matched". Re-verified on 8.6.9: a rejected request produced 0 bytes on stdout and a message on stderr; the `| jq` pipeline exited 0 without `pipefail` and 1 with it.

### Request bodies

> **Probed against 8.6.9 (API 4.14.20), 2026-09-21.**

Commands that take a body accept it several ways, which compose:

```sh
orq traces search --from 2026-07-01T00:00:00Z --to 2026-07-31T00:00:00Z --limit 20 -o json
echo '{"from":"...","to":"...","limit":20}' | orq traces search -o json
orq traces search --from-file body.json -o json
```

`--example` prints a generated body and exits without sending a request. It works on `traces search` — re-verified, it prints `{"from": "2024-01-01T00:00:00Z", "to": "2024-01-01T00:00:00Z"}` — where it once failed with `no generated body example is available for this command`. It is not populated for every body command, and what it prints is the **required scalars only**: the example above omits `filters`, `sort` and `limit` entirely. Use it to confirm field names and the required set, not as a working query. Note that `--from` and `--to` are no longer required on `traces search` (a bare call searches the last 7 days), but `query-oql` still lists `from`, `oql` and `to` as required. `--stdin` requires piped input and `--from-file` reads a path.

CLI shorthand applies on top of any base body, so you can override one field of a file without editing it. Run `orq help-input` for the full shorthand grammar.

### Persisting a default format

```sh
orq default-format json      # accepts json, yaml, toon or table
```

*Not probed on any version: `orq default-format --help` was read on 8.6.9, and the command was never run.* Per the CLI's own docs this writes to `~/.orq/config.json` and changes the default output format for **every** `orq` invocation by that user, including their interactive shell and other agents. Treat it as machine-wide until proven otherwise: pass `-o json` per command, and only persist a default when the user explicitly asks.

### Deleting requires `--force` off a terminal

> **Probed against 8.6.9 (API 4.14.20), 2026-09-21.**

Since 5.0.0 every generated `delete` command prompts for confirmation and **refuses to run when stdin is not a terminal** — which is every agent, script and CI invocation. That covers every generated `delete*` subcommand (33 top-level `delete` and `delete-*` entries counted on 8.6.9, plus `orq request DELETE`):

```sh
orq agents delete <id> --force        # required non-interactively
orq request DELETE /v2/agents/<id> --force
```

**What happens without it**, verified on 8.6.9 — a non-zero exit (code in [Exit codes](../SKILL.md#exit-codes)), nothing on stdout, one line on stderr, and **no request is sent**:

```
Error: refusing to run "orq agents delete <id>" without --force in a non-interactive shell
```

`orq request DELETE` gives the identical message with its own command line in it. That the request is never sent is not an inference: the same nonexistent id *with* `--force` reached the API and came back `HTTP 404: {"message":"Agent not found"}`, while without it there was no HTTP response at all.

So this is a **loud** failure, unlike most of the traps in this skill — it costs a retry, never data. If a script that used to work now fails with that message, the fix is to add `--force` after confirming the id, not to debug auth.

Only DELETE is gated. Reads on the same resource are unaffected (`orq agents retrieve <id>` needs no flag); writes such as `agents update` were not exercised.

Two related 5.0.0 changes make delete safer rather than just noisier. Path parameters are URL-escaped: on 8.6.9 `orq datasets retrieve '../../etc/passwd'` sent `GET /v2/datasets/..%2F..%2Fetc%2Fpasswd`, which the server answered with a `307`, and the CLI printed **nothing and exited 0** — so it no longer traverses, but it does not say 404 either. And an **empty id is rejected before any request** — `orq agents delete ""` used to build a collection URL and hit `/v2/agents`, and now fails with `path parameter agent_key cannot be empty` (re-verified).

Confirm the id resolves to what you think before adding `--force`. The flag removes the only prompt standing between a wrong id and a deleted entity.
