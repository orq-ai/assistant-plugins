# orq-trace-antigravity

Sends Google Antigravity (`agy`) conversations to orq.ai as coding threads. The thread id is the root conversation id; a subagent's conversation belongs to its parent's thread.

This version records the session layer only: the open-sessions entry, the start fact of a new conversation and the resume fact of a continued one. Transcript spans are not sent yet.

## Configuration

Install the plugin with `agy plugin install`, which copies it to `~/.gemini/config/plugins/orq-trace-antigravity/`.

The key and endpoint come from `ORQ_API_KEY` with `ORQ_OTLP_ENDPOINT`; without that pair, from `orq.json` in the plugin directory (`{"apiKey": "...", "endpoint": "..."}`, mode 0600); without the file, `ORQ_API_KEY` alone with the default endpoint (`ORQ_BASE_URL` overrides the host). With no key the hooks do nothing.

- `ORQ_TRACE_DISABLED=1` turns tracing off.
- `ORQ_TRACE_MODE=facts` sends facts only.
- `TRACE_ORQ_REDACT_CONTENT` keeps the conversation title out of the start fact.

State, the job queue (`orq_jobs/`), the worker lock and the debug log live in `$PLUGIN_DATA` (`$PLUGIN_ROOT/data` when unset).

## Hooks

| Event | Job |
| --- | --- |
| SessionStart | `start`: registers the open session, sends the start fact of a root conversation |
| PreInvocation | `resume` when `invocationNum` is 0 and `initialNumSteps` > 1 (resume fact for a known conversation), then `flush` |
| PostToolUse | `refresh`: refreshes the open-sessions entry |
| PostInvocation, Stop | `flush` |

Each hook writes one job file and starts the detached worker if none runs, then prints `{}` and exits 0. A job that fails 3 times is dropped and logged to `debug.log`.
