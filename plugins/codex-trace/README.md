# codex-trace

Captures Codex sessions as orq.ai threads: session start and end facts, and links for git commits, pushes, pull requests and Linear tickets.

## Configuration

The key and endpoint come from `${CODEX_HOME:-~/.codex}/orq/codex-trace.json` (`api_key`, `endpoint`); without the file, `ORQ_API_KEY` is used. With neither, the hooks do nothing. `ORQ_TRACE_DISABLED=1` turns tracing off for a session.

State and the retry queue live in `${CODEX_HOME:-~/.codex}/orq/state`, or `ORQ_CODEX_STATE_DIR`.

## Hooks

| Event | Behaviour |
| --- | --- |
| SessionStart (`startup`, `resume`, `clear`, `fork`) | Registers the open session and sends the start fact |
| SessionStart (`compact`), UserPromptSubmit, Stop, PreCompact, SubagentStop | Refreshes the open-sessions entry |
| PostToolUse (`Bash`, Linear MCP tools) | Sends commit, push, pull request and ticket links |
| SessionEnd | Removes the open session and sends the end fact, queued for retry if the send fails |

The hooks are always exit 0 and never block Codex.
