# Command Tests

Tests the orq-skills slash commands. These verify our command `.md` files produce correct output (most use MCP tools; `/orq:eq-dashboard` runs the `eq` CLI instead). Requires `setup.md` to have run first.

**Prerequisites:** `orq-skills-test-echo` agent from setup, MCP tools working (verified by `mcp-tools.md`). `/orq:eq-dashboard` needs neither: it needs `uv` plus network (or an installed `eq`).

---

## `/orq:workspace`

- Run with no args → verify multi-section dashboard output (not raw JSON)
- Run with `agents` filter → verify only agents section shown

## `/orq:models`

- Run with no args → verify models grouped by provider
- Run with `embedding` filter → verify only embedding models shown

## `/orq:traces`

- Run with no args → verify trace listing
- Run with `--last 7d --limit 5` → verify filters applied

## `/orq:analytics`

- Run with no args → verify overview with requests, cost, tokens, error rate
- Run with `--group-by model` → verify drill-down by model
- Run with `--last 7d` → verify broader time range

## `/orq:eq-dashboard`

- Run with no args in a uv project → verify it starts `uv tool run --from 'evaluatorq[dashboard]@latest' eq dashboard` in the background, leaves `pyproject.toml`/`uv.lock`/`.venv` unchanged, and reports only after `Application startup complete.` appears, using the URL from the `Dashboard:` line
- Run with port 8080 already taken and no `--port` → verify the reported URL is the one printed (next free port, not `8080`)
- Run with `--port <taken port>` → verify it reports `Cannot start the dashboard on <host>: …` and asks (AskUserQuestion) before picking another port
- Run with a mistyped `--host` (e.g. `--host 999.1.1.1`) → verify it shows the error and asks for a host, not for a port
- Run with a report file path → verify it also reports the `Direct report URL:` line; with a nonexistent path → verify `Invalid value: Path does not exist` is reported
- Run on a headless Linux host (`SSH_CONNECTION`, `DISPLAY`, `WAYLAND_DISPLAY` all unset); with `SSH_CONNECTION` set on macOS also verify it is headless → verify `--no-browser` is added and the `ssh -L <port>:127.0.0.1:<port> <host>` tunnel is given, with no `--host 0.0.0.0` suggestion; on macOS verify it is not treated as headless
- Run twice in one session → verify the second run reports the existing URL instead of starting another server
- Run without `uv` (plain `eq`, older version) → verify the `Uvicorn running on http://…` URL is accepted, a missing extra is not reported as a running dashboard, install advice does not mention `uv add`, and nothing is installed without asking

## `/orq:orq-manage-skills`

- Run with no args → verify it asks which action (list/get/create/update/delete) via `AskUserQuestion`
- Run with `list` → verify it calls `list_skills` (or `/v2/skills` fallback) and prints a scannable table
- Run with `delete <name>` → verify it routes to Phase 5 (lists referencing agents BEFORE deleting; never auto-prunes; asks twice)
- Run with `create` → verify it asks for description, tags, and project scope (defaults to project-scoped)

---

## Critical Files

- `commands/workspace.md`
- `commands/models.md`
- `commands/traces.md`
- `commands/analytics.md`
- `commands/orq-manage-skills.md`
- `commands/eq-dashboard.md`
