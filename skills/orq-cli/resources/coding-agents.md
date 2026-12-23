# Wiring coding agents to orq

> **Probed against 8.6.9 (API 4.14.20), 2026-09-21,** by reading `--help` and running `orq connect --status` under a scratch `HOME`. Nothing was written to any agent's config, so the write behaviour below dates from 5.1.0.
>
> **Probed `orq connect status` against 12.25.0 (API 4.19.18), 2026-12-23,** by running it and its `--help` under a scratch `HOME`.

`connect`, `disconnect`, `setup`, `launch` and `update` are hand-written rather than generated: they **write to local config files** instead of calling the platform, wiring a coding agent (`claude`, `codex`, `cursor`, `kilo`, `kimi`, `omp`, `opencode`, `pi` for `connect` on 12.20.1; `launch` has the same list without `cursor`, plus `copilot` and `gemini`) to the orq AI Gateway, MCP server, or skills directory.

**Always start with `orq connect status` or `orq connect --dry-run`** — these edit files the user's other tools depend on. `orq launch <agent>` is the non-persistent option, and it propagates the launched agent's exit status verbatim, so it is the one command whose exit code is not the contract below.

Companion to [`../SKILL.md`](../SKILL.md). Verified against orq CLI 5.1.0 on
2026-08-31, from `--help` and the upstream CHANGELOG.


`connect`, `disconnect`, `setup`, `launch` and `update` are hand-written, not
generated: they **write to local config files** rather than calling the
platform. Treat them as changes to the user's machine, not as reads.

| Command | What it does |
|---|---|
| `orq setup` | Authenticate, mint a gateway key, and wire the detected agents |
| `orq connect [agent…] [capability…]` | Wire specific agents/capabilities |
| `orq connect status [agent…] [capability…]` | Report what is wired; changes nothing. Prints JSON off a terminal or with `-o json`: `wired`, `unwired`, `unsupported`, `warnings` |
| `orq connect --dry-run` | Show the files that would change; writes nothing |
| `orq disconnect` | Undo what `connect` wrote (names every file first) |
| `orq launch <agent>` | Run one agent through the orq AI Router, no persistent change |

Agents (12.20.1): `claude`, `codex`, `cursor`, `kilo`, `kimi`, `omp`, `opencode`, `pi`. Capabilities:
`gateway` (routes model calls, needs a credential), `skills` (installs the orq
skills, offline, no credential), `mcp` (writes the MCP server URL only — the
agent does its own OAuth), and `capture` (formerly `otel`, which still
works), which captures the agent's coding sessions as orq threads
(see "Capturing sessions and linking commits" below). `--no-capture` leaves it
out of a run.

**Always start with `orq connect status` or `--dry-run`.** These commands edit files the
user's other tools depend on, so confirm before writing.

Two traps worth knowing:

- **`orq skills` is a different noun.** It manages Skill entities on the orq
  platform. The `skills` *capability* here installs SKILL.md files into agents'
  skills directories. See `orq-manage-skills` for the platform entity.
- **`--local` only scopes `mcp`.** Everything else is machine-wide, and
  `--local` from `$HOME` is refused, since the `~/.mcp.json` it would write
  would follow the user into every session started from home.

`orq launch` propagates the launched agent's exit status verbatim, so it is the
one command whose exit code is not the CLI's own contract (see
[Exit codes](../SKILL.md#exit-codes)). Any value from `2` to `255` can come
back: `127` when the agent binary does not start, `128+signum` when it is killed
by a signal, and otherwise whatever the agent itself returned. Treat any
non-zero as failure rather than matching specific values.

## Capturing sessions and linking commits

> From orq-ai/orq-cli#183 (CLI after 12.17.3), read from the source and its
> `--help`. On 12.17.3 and earlier, `otel` configures Claude Code's native
> exporters only, and none of the commands below exist.

`orq connect <agent> capture` (and the `capture` choice in `orq setup`) installs a
trace plugin that records each session as an orq thread:

| Agent | Plugin | Where the key goes |
|---|---|---|
| `claude` | `orq-trace`, from the orq marketplace, plus Claude Code's native metrics and logs export | passed to `claude plugin configure` on stdin |
| `codex` | `orq-trace-codex`, from the orq marketplace; trust it once in Codex's `/hooks` | `CODEX_HOME/orq/orq-trace-codex.json`, mode 0600 |
| `opencode` | `orq-trace-opencode`, copied to `~/.config/opencode/orq` and listed in `opencode.json` | none stored |
| `pi` | `orq-trace-pi`, installed with `pi install` from the `orq-ai/assistant-plugins` repository; needs Pi 0.80.4 or later and an orq CLI release with Pi capture | `orq/orq-trace-pi.json` under Pi's agent directory (`~/.pi/agent`), mode 0600, with the trace endpoint |


`orq disconnect` removes only what `connect` added; a plugin the user installed
by hand is left alone.

`orq launch claude|codex|opencode|pi` captures the session by default and installs
nothing permanent for it: `--capture workspace` (default) or `--capture off`,
with `--otel` / `--no-otel` as the same switch.

**Linking commits to threads** is a separate, per-repository step, because it
writes git hooks:

```sh
orq threads git setup --dry-run   # print the hook files and git config it would write
orq threads git setup             # post-commit, pre-merge-commit, post-merge, pre-push
orq threads git status            # which hooks are in place; whether notes are pushed
orq threads git notes             # commits that carry an orq:<thread id> note
orq threads git remove            # take the orq blocks out again
```

- A commit or local merge made while a session is open in the repository is
  sent to orq as a link on that session's thread, and gets a local
  `orq:<thread id>` note under `refs/notes/orq`. With no open session, the
  hooks do nothing; they never block or fail a git command.
- Notes stay local. `orq threads git setup --push-notes` (git config
  `orq.pushNotes`) also pushes `refs/notes/orq` with each `git push`. The links
  in orq do not depend on it.
- An existing hook is kept: orq appends a marked block and re-running replaces
  only that block. With `core.hooksPath` set, nothing is edited and the lines to
  add are printed instead, as `.husky/<hook>` entries for Husky. A hook that
  lefthook generated is not edited either; the output gives the `lefthook.yml`
  commands to add.
- `orq launch` with capture on installs the hooks in the repository it runs in,
  but only when every hook file is missing or already orq's and `core.hooksPath`
  is unset. Otherwise it prints the `orq threads git setup` hint.
  `--no-link-commits` turns this off.
- `orq connect <agent> capture` and `orq setup` ask "Link commits in <repo> to
  coding threads?" when run inside a repository (default yes; `--yes` accepts,
  `--no-input` prints the hint). `orq disconnect` offers to remove the hooks
  again: default yes for a full disconnect, no when agents are named.

## Credentials these commands mint

`orq setup` and `orq connect` mint an API key and write it into agent config
files when they wire `gateway` or `capture` (OpenCode's capture stores none); `skills` and `mcp` need no key.
Two things follow from that:

- **The minted key is gateway-scoped**, not workspace-wide — the gateway domains
  plus read-only model listing. It is stored as `gateway_key` in
  `credentials.json`, separate from a key you brought yourself (`api_key`), so
  it does not shadow your login for `orq prompts list` and friends.
- **Keys minted by v4.13.10 carry every permission in the workspace**, in
  cleartext, in agent config files — including `member`, `billing`, `sso` and
  `workspace`. Re-running `orq setup` does **not** replace one; it reuses what
  is saved. To move off it: `orq auth logout`, log in again, `orq setup`, then
  revoke the old key in the dashboard.

Minted keys now expire after 90 days. `orq disconnect` and `orq auth logout`
remove the local wiring but do **not** revoke the key server-side — it stays
live until its own expiry, and anywhere else it was copied keeps working. Both
commands print the `orq api-keys delete <id>` line that actually revokes it.

