# orq-trace-antigravity

Sends Google Antigravity (`agy`) conversations to orq.ai as coding threads. The thread id is the root conversation id; a subagent's conversation belongs to its parent's thread.

It records the open-sessions entry, the start fact of a new conversation and the resume fact of a continued one, and replays each conversation's transcript (`transcript_full.jsonl`) into spans: one `chat <model>` span per model step, one `execute_tool <name>` span per tool call, a `subagent.<type>` span under each `invoke_subagent` call with the subagent's own spans beneath it, and the `orq.antigravity.session` root span. Successful `run_command` commits, pushes and `gh pr create` calls are sent as links. `ORQ_TRACE_MODE=facts` sends the facts and links but no spans.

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
| PreInvocation | `resume` when `invocationNum` is 0 (a resume fact when a known root conversation continues in a new `agy` process, told apart by the hook's parent pid), then `flush` |
| PostToolUse | `refresh`: refreshes the open-sessions entry |
| PostInvocation, Stop | `flush`: sends the transcript steps written since the last flush |

Each hook writes one job file and starts the detached worker if none runs, then prints `{}` and exits 0. A job that fails 3 times is dropped and logged to `debug.log`.
