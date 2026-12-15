# orq CLI: authentication and workspace scope

Detail for Phase 2 and Phase 3 of [the orq-cli skill](../SKILL.md). Each section opens with the `orq` version it was last probed on.

## Authenticate

> **Probed against 8.6.9 (API 4.14.20), 2026-09-21.** Two items in this section could not be re-probed because the machine's OAuth session had expired, and they say so where they appear.

There are two credential types and **they are not interchangeable**. This is the single most confusing thing about the CLI, so check it before anything else.

| Command family | `ORQ_API_KEY` | OAuth session (`orq auth login`) |
|---|---|---|
| Generated resource commands (`agents`, `traces`, `projects`, `prompts`, `skills`, `datasets`, …) | works | works |
| Built-ins: `auth whoami`, `workspace list`, `workspace use` | **fails** | works |
| `doctor`'s `auth` block | reports `authenticated`, `source: env:ORQ_API_KEY` | reports `authenticated`, `source: session-file` |

Verified on 8.6.9 with only `ORQ_API_KEY` set and no session file: `orq auth whoami -o json` and `orq workspace list` both print `Error: you are not logged in` and exit **1**, while resource commands return data. `doctor` exits 0 and reports `auth.status: authenticated` with `source: env:ORQ_API_KEY`, `user_email: ""` and `workspace_count: 0` — so it now *does* see the key, but it cannot tell you who or where. With neither a key nor a session it reports `status: missing`, `source: none`.

**`auth.status` values changed.** Earlier releases reported `ok` / `missing` / `invalid`; 8.6.9 was observed to emit `authenticated` and `missing`. Do not match on a remembered literal, and remember that `authenticated` describes what is *configured*, not what works. Read the whole `auth` block — `status`, `source`, `active_workspace_key`, `user_email`, `workspace_count` — and then run a resource command.

**The practical consequences:**

- A key-only setup is fine for reading and writing resources, and cannot tell you who you are or which workspace is active.
- `doctor` saying `auth.status: missing` means neither a key nor a session is configured. Confirm by running an actual resource command before chasing auth.
- Anything needing the workspace key requires an interactive login. There is no key-based path to it.
- **Sessions are short-lived.** On 8.6.9 `orq doctor` has a `bootstrap_token` check (`pass`, with `details.expires_at`); right after login it was about an hour out. *(5.1.0, not re-probed: when it lapsed on a machine that also had `ORQ_API_KEY` set, `whoami` and `workspace *` started reporting "not logged in" while resource commands kept working.)* On 8.6.9 a session with a dead refresh token gave `Error: Invalid refresh token!` from `whoami`. Either way, `orq auth login` again.

```sh
orq auth login                              # interactive OAuth device flow; --api-key <key> signs in with a key instead
export ORQ_API_KEY=...                      # headless / CI, resource commands only
orq auth profile add ci --api-key-file key.txt   # or `-` to read stdin
orq auth profile list                       # also: current, use, clear
orq --profile ci agents list
```

**Renamed since 5.1.0.** `orq auth add-profile apikey <name>` and `orq auth list-profiles` no longer exist: on 12.17.2 both fail with `unknown command` (a bad invocation, see [Exit codes](../SKILL.md#exit-codes)); on 8.6.9 they printed the `auth` group help instead. The commands are `orq auth profile add <name> [<api-key>]` and `orq auth profile list`. `orq auth sessions` lists saved logins, one per host. `orq status` (alias `orq whoami`) shows the active user, workspace, project and credential; `orq auth whoami` still exists separately.

Prefer `--api-key-file` (or `-` for stdin) over passing the key as a positional argument: an argument is visible to every process on the machine through `ps`.

**An explicit `--profile` outranks an exported `ORQ_API_KEY`, and says so.** *(Documented in the upstream CHANGELOG, not observed: a clean two-credential case would have meant mutating saved profiles.)* `ORQ_PROFILE` does not win that tie — env against env has no statement of intent to break it.

**A stray `ORQ_API_KEY` no longer masks an unknown-profile error.** On 5.1.0 an exported key turned `unknown profile "research"` into an unexplained `HTTP 401`. On 8.6.9 the same command fails with the real error whether or not a key is exported: `unknown profile "research" (selected by --profile): credentials.json has no entry of that name. Add it with `orq auth profile add research --api-key-file <file>` …`.

Credential files are `0600` from 5.0.0 onward, but **earlier versions could leave `~/.orq/credentials.json` world-readable permanently** — `orq auth add-profile` never chmodded at all. Nothing repairs an existing file automatically:

```sh
orq doctor          # flags any credential path with loose permissions
orq doctor --fix    # chmods them (0600 files, 0700 dirs); exits 1 if a repair fails
```

If a file was `0644`, treat the key in it as exposed to every account on that machine: rotate it, do not just chmod it. Unix only; the check has no Windows equivalent.

Checking state (`whoami` exits 1 without a session; `doctor`'s codes are in [Exit codes](../SKILL.md#exit-codes)):

```sh
orq auth whoami -o json -j authenticated --raw    # true | (error text, exit 1, if no session)
orq doctor -o json -j 'auth.status' --raw         # configured, not proven: read the whole auth block
orq agents list -o json -j 'length(data)' --raw   # the only real proof a key works
```

On 8.6.9 `orq whoami` is an alias for `orq status` (its help reads "Show the active user, workspace, project and credential"), not a spelling of `orq auth whoami`. With `-o json` all three printed the same top-level keys.

Sessions live in `~/.orq/sessions/<host>.json` (on 8.6.9, `my.orq.ai.json`; earlier releases keyed them by profile, `default.json`) and API keys in `~/.orq/credentials.json` / `~/.orq/config.json`. `orq doctor -o json -j 'config.session_file'` names the one in use. After `auth login`, the host you authenticated against is stored in the session and reused, so self-hosted users do not need `--server` on every call *(5.1.0, not re-probed)*.

## Scope to a workspace

> **Probed against 8.6.9 (API 4.14.20), 2026-09-21,** except where a paragraph says otherwise. The session-dependent claims (`workspace use`, the session-versus-key precedence, the project-scoped-key counts) date from 5.1.0 and are marked.

```sh
orq workspace list -o json
orq workspace use <key>                          # persists in the session; `orq switch [workspace] [project]` is the newer spelling
orq --workspace <key> projects list -o json       # this invocation only
orq --project <id|key|name> ...                   # same idea, one project; also ORQ_PROJECT
ORQ_WORKSPACE=<key> orq projects list -o json     # same, via the environment
```

**`--project` / `ORQ_PROJECT` and a body `path` do not combine the same way on every create.** Probed on 11.4.1, 2026-10-14: `orq evals create` with `ORQ_PROJECT` set **and** `path` in the body returns HTTP 400 *"Provide either `path` or `project_id`, not both. Prefer `project_id`"*, so drop `path`. `orq knowledge-bases create` with `ORQ_PROJECT` set and **no** `path` returns HTTP 400 *"path: must be at least 1 characters"*, so it needs `path` (with `ORQ_PROJECT` cleared for that call). `orq tools create` accepted `path` with `ORQ_PROJECT` also set. `orq agents create` accepted `path` with `ORQ_PROJECT` cleared; `path` plus a project on it is `untested`. Read the 400 and adjust; do not assume one rule.

**`--workspace` is a global flag as of 5.x, and it is usually what you want.** It overrides the session's active workspace for one invocation without persisting anything, so a script can read another workspace without disturbing the user's shell. Verified on 8.6.9 with a session and `ORQ_API_KEY` unset: `orq --workspace <other-key> projects list` returned a different project list from the default workspace's (13 projects against 25), so the flag does switch what is read. *(5.1.0: it also left `auth whoami`'s `active_workspace_key` unchanged; not re-run on 8.6.9.)* On 8.6.9 `orq --help` lists `--workspace` as a global flag with `[env: ORQ_WORKSPACE]`, and the API-key warning below was reproduced.

This reverses earlier guidance. `ORQ_WORKSPACE` used to be an evaluatorq-only convention that the CLI ignored; it is now a documented CLI variable (`[env: ORQ_WORKSPACE]` in `orq --help`). Reserve `orq workspace use` for genuinely changing the user's default, and use `--workspace` for everything scoped to one command or one script.

**An API key silently wins over `--workspace` — but now warns.** Re-verified on 8.6.9:

```
warning: --workspace has no effect because an explicit API key (ORQ_API_KEY or a
credentials profile) is configured and takes precedence
```

The command then runs against the key's workspace, and usually fails loudly (`HTTP 401: API key is not valid for this workspace`) rather than returning the wrong data. Watch stderr for that warning before concluding `--workspace` is broken.

Workspace entries carry `id`, `key`, `name`, `total_members`, `active`. The **key** is the human-readable slug (for example `orq-research`) that appears in app URLs; the **id** is a UUID (`624ccbbd-a482-…`). Deep-links want the key — a UUID in a Studio route gives an inaccessible page even when the API can read the entity. Note resource ids elsewhere (agents, spans) are ULIDs; workspaces are the exception.

**Both of these commands require an OAuth session.** With only `ORQ_API_KEY` set they fail with `Error: you are not logged in`, at exit 1 (exit 0 on 5.1.0). With a session both exit 0 (verified on 8.6.9); `orq workspace use <key>` prints `✓ Active workspace: <name> (<key>)` and, when `ORQ_API_KEY` is set, a warning that the key takes precedence so the switch will not affect API calls. So workspace selection is not available to key-only setups at all, and neither is reading the active key.

### Which workspace am I really reading?

`ORQ_API_KEY` **wins over an active session** for resource commands. On 8.6.9 the CLI says so itself: `auth login` and `workspace use` both warn `an explicit API key takes precedence` when the variable is set, `auth whoami` reports `credential.source: "ORQ_API_KEY"` (and `"session"` once it is unset), and every resource command prints `Using ORQ_API_KEY from environment` on stderr. *(5.1.0: a deliberately invalid `ORQ_API_KEY` alongside a healthy session returned HTTP 401 rather than falling back to the session; not re-run.)*

That produces the nastiest failure in this skill, because nothing errors:

- `orq auth whoami` does not tell you which workspace `ORQ_API_KEY` reads. On 5.1.0 it still reported the workspace you logged into (it only read the session); on 11.0.2 it reports `method: api_key` and `active_workspace_key: null`.
- `orq agents list` reads the **key's** workspace — a different one.
- On 5.1.0, `.env` and `.env.local` autoloaded from the working directory, so the key could arrive without anyone setting it in this shell. **8.6.9 did not autoload either file** (a `.env` and a `.env.local` holding a valid `ORQ_API_KEY`, `ORQ_API_KEY` unset in the shell: `missing API key`), so on a current CLI a key comes from the shell environment or a profile.

A key can also be scoped to a single **project inside** a workspace, which is a third case beyond session-versus-key. *(5.1.0: a session on a 60-project workspace read all 60, while a project-scoped key read 1 for the same command.)* On 8.6.9 the `ORQ_API_KEY` on the probing machine read 69 with `--limit 200` (which workspace it belongs to was not established).

(The full figure needs an explicit `--limit` — `projects list` alone returns 25. See "Lists truncate silently" in [output-and-writes.md](output-and-writes.md#lists-truncate-silently); the trap applies to this diagnostic too.)

**The dangerous direction is too few rows, not too many.** `0` reads as "this workspace is empty" and gets accepted and reported; an implausibly large count at least invites a second look. Treat an empty or surprisingly small list as a credential question until proven otherwise.

Use `orq projects list` as the canary, not `agents list`:

```sh
[ -n "${ORQ_API_KEY:-}" ] && echo "key present — resource reads use ITS workspace, not the session's"
orq auth whoami -o json -j active_workspace_key --raw           # session's workspace; null on 11.0.2 when the key is set
orq projects list -o json --limit 200 -j 'length(data)' --raw   # scope of whatever authenticated
```

The `--limit` is not decoration: without it this command returns 25 regardless of how many projects exist, which is the "Lists truncate silently" trap in [output-and-writes.md](output-and-writes.md#lists-truncate-silently).

`projects list` separates the cases sharply — a project-scoped key returns `1`. `agents list` is a worse canary: it truncates at 10 by default like everything else, so a small number there is ambiguous between a narrow credential and a default page.

**On 5.1.0, `unset ORQ_API_KEY` did not clear the key**, because `.env` and `.env.local` autoloaded from the working directory and the CLI read it straight back off disk. On 8.6.9 `env -u ORQ_API_KEY` is enough: the shell environment is the only place the variable is read from. If you are on an older CLI, run from a directory with no `.env`, or remove the key from that file — nothing warns you which one applied.

Resolve the active key, when a session exists:

```sh
orq auth whoami -o json -j active_workspace_key --raw
```

Fall back to the session file only when the CLI is unavailable. Same value, under a camelCase name:

```sh
jq -r .activeWorkspaceKey ~/.orq/sessions/my.orq.ai.json
```

A snippet for scripts that need the key (for example to build trace and span links; the URL shapes are in the [`orq-trace-format`](../../orq-trace-format/SKILL.md) skill). It has to tolerate the command succeeding while producing nothing, which is why the guard is not optional:

```sh
# ORQ_WORKSPACE is read by the CLI itself as of 5.x (still listed on 8.6.9), so honouring it here agrees
# with what the commands will do. ORQ_WORKSPACE_SLUG is an evaluatorq-only
# convention the CLI ignores; it is honoured second so a caller using that name
# can still target a workspace they are not switched to.
workspace_key="${ORQ_WORKSPACE:-${ORQ_WORKSPACE_SLUG:-}}"
if [ -z "$workspace_key" ]; then
  workspace_key="$(orq auth whoami -o json -j active_workspace_key --raw 2>/dev/null)"
fi
case "$workspace_key" in
  ''|null) echo "no active orq workspace; run 'orq auth login', or set ORQ_WORKSPACE when ORQ_API_KEY is set (whoami reports no key then)" >&2; exit 1 ;;
esac
```

Keep that in scripts and terminal use. Library code on a request path should not shell out to the CLI — see [`orq-trace-format`](../../orq-trace-format/SKILL.md).
