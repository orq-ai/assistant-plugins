---
name: eq-dashboard
description: Open the evaluatorq dashboard to browse local red-team, simulation and pairwise runs in the browser
argument-hint: "[paths...] [--port <n>] [--host <addr>] [--no-browser]"
allowed-tools: Bash(uv tool run --from 'evaluatorq[dashboard]@latest' eq dashboard:*), Bash(eq dashboard:*), Bash(command -v uv), Bash(printenv SSH_CONNECTION), Bash(printenv DISPLAY), Bash(printenv WAYLAND_DISPLAY), Bash(uname:*), Read, AskUserQuestion
---

# Evaluatorq Dashboard

Start the evaluatorq dashboard (`eq dashboard`) and tell the user where it is running. For writing or running evaluations, use the `evaluatorq` skill instead.

## Instructions

### 1. Arguments

Pass `$ARGUMENTS` through to `eq dashboard`, quoting any path that contains spaces. All are optional:

- `paths...`: report files or directories to scan. A file opens that report directly
- `--port <n>`: port to serve on (default: `8080`, or the next free port)
- `--host <addr>`: address to bind (default: `127.0.0.1`)
- `--no-browser`: do not open a browser tab

With no paths it scans the red-team, simulation and pairwise run stores (`.evaluatorq/runs/`, `.evaluatorq/sim-runs/`, `.evaluatorq/pairwise-runs/`) under the current directory; `EVALUATORQ_DIR` (also read from `./.env`) moves them.

### 2. Start

If a dashboard started earlier in this session is still running, report its URL instead of starting another.

```bash
uv tool run --from 'evaluatorq[dashboard]@latest' eq dashboard $ARGUMENTS
```

It is a server, so run it as a background task.

`@latest` runs in an isolated environment with the `[dashboard]` extra: no project install, and `pyproject.toml`, `uv.lock` and `.venv` stay untouched. It ignores a version the project pins; the user can run `uv run eq dashboard` for that.

If `command -v uv` fails, run `eq dashboard $ARGUMENTS` instead (the fallback). If `uv tool run` itself fails (offline, index or resolve error), show uv's error; if `eq` is on PATH use the fallback, else suggest `uv run eq dashboard` from the project.

Headless: `printenv SSH_CONNECTION` prints something (any OS); otherwise `uname` prints `Linux` and both `printenv DISPLAY` and `printenv WAYLAND_DISPLAY` print nothing; macOS or Windows without SSH is never headless. When headless, add `--no-browser` unless the user passed it.

### 3. Report

Keep reading the background output until `Application startup complete.` appears or the process exits; after about 60 s with neither, show the last log lines and stop the task. `Dashboard: <url>` prints earlier, so it alone does not mean the server is up. Only then report:

- The URL from the `Dashboard:` line as printed, never an assumed 8080. In the fallback, older `eq` prints no such line: use the `Uvicorn running on http://…` URL.
- With a report path, also the `Direct report URL:` line.
- The server keeps running until the user asks you to stop the background task.
- When headless and `--host` is the default, the URL will not open from the user's laptop: give the tunnel `ssh -L <port>:127.0.0.1:<port> <host>`. Do not suggest `--host 0.0.0.0` unless asked: the dashboard has no authentication.
- If the user says the dashboard is empty, the stores are `.evaluatorq/{runs,sim-runs,pairwise-runs}/` (or under `EVALUATORQ_DIR`, also read from `./.env`): suggest running from the project holding them, or passing a report path.

### 4. Errors

- **`Invalid value: Path does not exist: …`** (exit 2): tell the user which path, and ask for a corrected one.
- **`Cannot start the dashboard on <host>: <reason>`**: branch on `<reason>`. `is already in use` (explicit `--port`, never moved) or `No free port`: ask with AskUserQuestion for another `--port`. Anything else: the `--host` cannot be bound; show the error and ask for a host.
- **`requires "dashboard" extra`** or **`No such command 'dashboard'`** (fallback only): the installed evaluatorq lacks the extra or is too old. Offer to install `evaluatorq[dashboard]` into the environment that provides `eq` (pip, or `pipx inject` if it came from pipx), only after the user agrees.
- **`eq: command not found`** (no `uv`, no `eq`): offer `pip install 'evaluatorq[dashboard]'`, same consent rule.
