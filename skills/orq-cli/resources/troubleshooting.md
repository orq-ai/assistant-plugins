# orq CLI: troubleshooting, hosts and background

Symptom table, host selection, the full reasoning behind each constraint in [the orq-cli skill](../SKILL.md), and key concepts.

## Troubleshooting

> **Probed against 8.6.9 (API 4.14.20), 2026-09-21.** Rows whose fix depends on the 5.1.0 behaviour say so.

`orq doctor` (or `orq doctor -o json`) is the starting point, with two blind spots worth knowing before you trust it:

- Its `auth.status` says what is *configured*, not what works. It reports `authenticated` for a session file whose refresh token is dead (`whoami` then fails with `Invalid refresh token!`), and for any exported `ORQ_API_KEY` (`source: env:ORQ_API_KEY`, with an empty `user_email`). On 5.1.0 it ignored `ORQ_API_KEY` entirely; that is no longer true.
- It reports where the host came from (`flag`, `env`, `config`, `session`, `default`), but `orq server current` is still the direct answer for the resolved server.

It does reliably report the binary and its `api_version`, the active profile and session path (`config.session_file`, `config.session_host`), the base URLs with their source, credential-file permissions (with `--fix` to repair them), and reachability probes; the coding-agent rows appear when agents are detected. `orq doctor --report` prints a pre-filled GitHub issue URL for filing a bug.

| Symptom | Likely cause | Fix |
|---|---|---|
| `you are not logged in` on `whoami` / `workspace`, but resource commands work | key-only setup; these need a session | `orq auth login`, or accept the limitation |
| `Invalid refresh token!` from `whoami`, yet `doctor` says `authenticated` | the session file exists but its token is dead; `doctor` only checks the file | `orq auth login` again |
| `refusing to run "…" without --force in a non-interactive shell` (exit 2) | 5.0.0 gates DELETE on confirmation; no TTY means refuse. Nothing was sent | add `--force` after confirming the id resolves |
| Exit **2** with `unknown command` or `unknown flag` on stderr | a typo'd subcommand or flag; older releases behaved differently, see [Exit codes](../SKILL.md#exit-codes) | run `orq <group> --help` and fix the command; do not retry it as is |
| An `agents` read hangs for minutes, then `HTTP 503 upstream connect error` | seen on 5.1.0 only, server-side on the agents detail path; did not reproduce on 8.6.9 | report it rather than tuning flags |
| `--workspace` appears ignored | an API key outranks it | read stderr for the `--workspace has no effect` warning; unset the key or use `--profile` |
| `unknown profile "x"` becomes an unexplained `HTTP 401` | 5.1.0 only: a stray `ORQ_API_KEY` masked the unknown-profile check | upgrade; on 8.6.9 the real error shows either way |
| `orq auth add-profile` / `list-profiles` fail with `unknown command` (8.6.9 printed group help) | renamed to `orq auth profile add` / `list` | use the new names |
| `invalid oql: invalid filter` on an obviously valid filter | OQL has no `=`; equality is `in (…)` | rewrite as `filter f in ("v")` |
| `-j` gives `formatting failed: Invalid type for: <nil>` | projecting a key the envelope lacks (common on OQL) | check `-j 'keys(@)'`; OQL nests results under `search` |
| `invalid filter: unknown field "…"` on `traces search` | the name is not in the registry (5.1.0 returned zero rows instead) | resolve it from `orq traces list-fields`; check its `aliases` |
| `--output-format: "x" is not one of [json, yaml, toon, table]` | 8.x rejects an unknown `-o` value (5.1.0 fell back silently) | use one of the four |
| `npm update -g` says the CLI is current, but it is on `4.x` | a global install is pinned to a caret range | `npm install -g @orq-ai/cli@latest`, or use `orq update` |
| `orq: command not found` right after `install.sh` | the binary is at `~/.orq/bin`, not on `PATH` | run `~/.orq/bin/orq version -o json`; add the dir to `PATH` |
| `install.sh` starts an interactive login you did not want | it runs `orq setup` unless told otherwise | re-run with `--no-setup` (and `--no-modify-path`) |
| `orq update` refuses to act on this binary | a dev build, or an install method it cannot drive | rebuild from source, or reinstall via npm / `install.sh` |
| Empty lists where data should be | wrong workspace, or a projection sent as `--query` full-text search | `orq workspace list`; re-run with `-j`, not `--query` |
| `unknown shorthand flag: 'q'` | there is no `-q` — the projection flag is `-j/--jmespath` | re-run with `-j`; do **not** switch to `--query` |
| `unknown command` | subcommand moved or renamed between releases | `orq <group> --help`; check `orq --version` |
| `jq` fails on `orq --version` | plain `--version` prints text; before 12.20.1 it also took no `-o` | use the subcommand: `orq version -o json` |
| Output is unparseable | TOON when piped | add `-o json` |
| Requests hit the wrong host | `ORQ_SERVER`, a profile-bound host, or a persisted default | `orq server current`; set hosts with `--server` only |
| `warning: --api-base-url is deprecated` | the pre-5.0.0 flag for the auth host | replace it with `--server` — same value, one name |
| Nothing prints and `$?` is 0 after `retrieve` on an odd id | the server answered with a redirect (`307`) | check the id; the CLI does not surface redirects |
| `HTTP 404` on a documented command | endpoint in the spec but not served by this deployment | confirm with `orq request GET <path>`; if that also 404s it is server-side |
| Works locally, fails in CI | OAuth session is not portable | use `ORQ_API_KEY`, and avoid `whoami` / `workspace` in CI |

On 5.1.0, `.env` and `.env.local` in the working directory were loaded automatically, so a stray `ORQ_SERVER`, `ORQ_API_KEY`, `ORQ_WORKSPACE`, or `ORQ_OUTPUT_FORMAT` in a project file could silently change behaviour. **On 8.6.9 a `.env` and a `.env.local` holding `ORQ_API_KEY` were both ignored**, so only the shell environment counts; on an older CLI keep the 5.1.0 hazard in mind. Either way the env var the CLI reads for a key is `ORQ_API_KEY` specifically; a project using a different name (`ORQ_KEY`, say) will not authenticate the CLI.

### Setting the host: `--server`, and nothing else

> **Probed against 8.6.9 (API 4.14.20), 2026-09-21.** The profile-binds-a-host paragraph at the end is from 5.1.0 and not re-probed.

**`--server <url>` / `ORQ_SERVER` is the only way to point the CLI at a host.** It works on every command, built-in and generated, including `orq auth login --server https://orq.acme.internal`. Use it and stop there.

`--api-base-url` and `ORQ_API_BASE_URL` are the **deprecated** old spellings. Do not write them into anything new, and replace them when you find them — the value is identical, so it is a rename, not a migration:

```sh
orq doctor --api-base-url https://api.orq.ai      # old — deprecated
orq doctor --server       https://api.orq.ai      # new — do this
```

Re-verified on 8.6.9: `orq doctor --api-base-url …` still runs and prints `warning: --api-base-url is deprecated and will be removed in a future release; use --server instead`. Upstream said it would be removed in a following minor and it has outlived several, so do not count on either outcome. It was also never accepted on generated commands — `orq projects list --api-base-url …` gives `Error: unknown flag` (re-verified) — which is exactly the split `--server` exists to end.

Why it matters beyond tidiness: until 5.0.0 these were **two different hosts**, not two names for one. Six built-in commands took `--api-base-url` and rejected `--server`, every generated command did the reverse, and a single run could talk to two hosts at once. Anything you find that sets both is working around that old split and should collapse to one `--server`.

The default host also moved from `https://api.orq.ai` to `https://my.orq.ai` (`orq server current` on 8.6.9 reports `https://my.orq.ai` with an empty `server_override`) — both answer the same routes, but a self-hosted deployment that only allow-listed one name will notice.

(The `config.api_base_url` field in `orq doctor -o json` output is unrelated — that is a response field name, not the flag, and it keeps its spelling.)

A profile now carries its own host as well as its own credentials, and both beat the wider setting: `orq auth login --server <url> --profile acme` binds that host, so `orq --profile acme …` routes there with no flag.

## Constraints in full

The long form of the one-line rules in SKILL.md, with the version evidence for each.

- **ALWAYS** show a trace or span to the user as a Studio link (`[<first 8 chars>](<url>)`), never a bare id. Format, workspace key and host: [`orq-trace-format`](../../orq-trace-format/SKILL.md).
- **NEVER** run any `orq` command with `--verbose` in output anyone else will see. It writes the whole profile config to **stderr** before any request, so every command dumps it. **On 8.6.9 the keys in that dump are masked** (`"api_key":"**HIDDEN**"`) and the HTTP `Authorization` header is `[REDACTED]`, so it no longer leaks credentials — but it still lists every profile name and host, which is not for a shared transcript. **On 5.1.0 it printed every stored key in plaintext**, and that version was verified to do so; the fix landed somewhere between 5.1.0 and 8.6.9 and was not bisected. On any CLI you have not checked, assume the 5.1.0 behaviour, and if a key did print, tell the user to rotate it.
- **NEVER** run a generated `delete` command, or `orq request DELETE`, without `--force` in any non-interactive context. Since 5.0.0 they prompt for confirmation and **refuse to run when there is no terminal** — which is every agent and CI invocation. Re-verified on 12.17.2. This one fails *loudly* (non-zero exit, message on stderr, no request sent; codes in [Exit codes](../SKILL.md#exit-codes)), so it costs a retry rather than data; `--force` skips the prompt, so think before adding it — it is the confirmation you are removing.
- **NEVER** trust `orq doctor`'s exit code, or its `auth.status`, as proof a credential works. With no credentials at all it only warns and exits **0** (12.17.2; when it exits 1 is in [Exit codes](../SKILL.md#exit-codes)). Its `auth.status` says `authenticated` from the mere presence of a session file: on 8.6.9 a session whose refresh token was dead reported `authenticated` (`source: session-file`) while `orq auth whoami` failed with `Error: Invalid refresh token!`. `whoami` and `workspace list` now fail loudly — exit **1** with `Error: you are not logged in` (5.1.0 exited 0 with the same message, so an old script that read the payload still works, and one that read the exit code now gets a real signal). The only real proof a credential works is a resource command returning data.
- **ALWAYS** read the exit code and stderr before retrying: a `2`, or a `1` with `Usage:` on stderr, means the command itself is wrong, so fix it rather than retry it. What each code means, and what older releases did instead: [Exit codes](../SKILL.md#exit-codes).
- **NEVER** guess a flag or subcommand. Run `orq <group> --help` first; the help text lists every flag with its exact name and type.
- **NEVER** parse default output. `--help` names `table` as the default format, but piped (not a terminal) it renders TOON, which is meant for humans; a real terminal was not probed. Pass **`-o json`** on anything a script or you will parse. There is no separate JSON flag (`--json` is `unknown flag`). `ORQ_OUTPUT_FORMAT=json` did produce JSON on 8.6.9, but an explicit `-o json` does not depend on the environment.
- **NEVER** run `orq auth login` unattended without an API key. Its default is an interactive OAuth device flow that needs a browser; `--api-key` signs in with a key instead. If nobody can complete the browser flow, stop and say so — `ORQ_API_KEY` is **not** a substitute for the commands that need a session (see the auth matrix in [auth-and-workspaces.md](auth-and-workspaces.md#authenticate)).
- **NEVER** assume which workspace is active. `ORQ_API_KEY` **overrides an active OAuth session** (5.1.0; not re-probed on 8.6.9, which needed a live session), so a stray exported key silently redirects every read to that key's workspace. On 5.1.0 `whoami` kept reporting the one you logged into; on 11.0.2 it reports the key instead (`method: api_key`, `active_workspace_key: null`), so neither tells you which workspace the key reads. Confirm with a count before trusting data (see [auth-and-workspaces.md](auth-and-workspaces.md#which-workspace-am-i-really-reading)).
- **NEVER** report a count or a "complete" list from a default page. Every list command except `agents` caps by default and sets `has_more: true` with nothing in the output to signal it. Check `has_more` or pass `--limit` (see [output-and-writes.md](output-and-writes.md#lists-truncate-silently)). `agents list` is the exception on 8.6.9: it returns every agent when `--limit` is omitted.
- **NEVER** treat an empty or small result as an answer. `0` rows is the characteristic symptom of a project-scoped key or a wrong workspace, and it reads exactly like a legitimately empty workspace. Rule out credentials first.
- **NEVER** take `data[0]` from `traces search` as the latest trace unless you passed the sort. Only `[{"field":"end_time","order":"desc"}]` sorts and nothing else is accepted, so ordering is a contract only when you ask for it.
- **NEVER** echo the contents of `~/.orq/sessions/*.json` (one per host, for example `my.orq.ai.json`), `~/.orq/credentials.json`, or `~/.orq/config.json`. They hold refresh tokens and API keys.
- **NEVER** print `$ORQ_API_KEY` to check whether it is set. Test presence without expanding the value, and beware that an unquoted expansion inside a larger command still lands in the transcript:

  ```sh
  [ -n "${ORQ_API_KEY:-}" ] && echo "ORQ_API_KEY: set" || echo "ORQ_API_KEY: unset"
  ```
- **ALWAYS** project with the global `-j/--jmespath`, never `--query`. On search commands `--query` is the body's full-text search field — it accepts a JMESPath expression and silently returns zero rows (see [output-and-writes.md](output-and-writes.md#--query-is-not-the-projection-flag)).
- **ALWAYS** prefer `-j` (JMESPath) over piping to `jq` **when it can express the projection**. It runs inside the CLI, so it needs no `jq` installed. Reach for `jq` when you need something JMESPath lacks (`@uri` encoding, text munging), or when reading a file rather than a command's output.

**Why these constraints:** the generated command surface is large and drifts between versions, so guessed flags fail in ways that look like auth problems. Auth and output failures here are quiet: wrong-workspace reads succeed, `doctor` exits 0 with no credentials at all, and one shadowed flag returns an empty list instead of an error.

## Key concepts

- A **profile** is a named credential set holding an API key and a server host. Sessions are keyed by **host** (`~/.orq/sessions/my.orq.ai.json`) rather than by profile as on 5.1.0, so a browser login belongs to a server and is selected with `--server`, not `--profile`.
- A **workspace key** is the slug in app URLs; a workspace **id** is a UUID. The CLI accepts the key for `workspace use` and reports both in `workspace list`. Do not put the UUID in an app URL.
- **TOON** is the CLI's human-facing output format (what a piped call prints by default on 8.6.9, although `--help` names `table` as the default). It is not JSON and should never be parsed — upstream states explicitly that TOON is presentation-only and its rendering may change between releases without notice. `-o json` on stdout is the machine contract.
- Generated commands mirror the OpenAPI spec one-to-one, so a command group maps to an API tag and a subcommand maps to an operation. The **Get started** group (`connect`, `disconnect`, `launch`, `setup`, `update`) is hand-written and writes local config instead.
- The **CLI version is not the API version.** They were decoupled at 5.0.0; `orq version -o json` reports `cli`, `api_version` and `install_method` separately. An `8.6.9` CLI built against API `4.14.20` is normal.
- *(5.1.0 CHANGELOG claim, not re-probed.)* The command surface is tracked upstream in `surface.json` and CI fails any uncommitted change to it, so a command or flag cannot vanish silently between releases — but it *can* be removed deliberately after one release's notice. `--help` remains the source of truth.
