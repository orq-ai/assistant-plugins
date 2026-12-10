# orq-trace-pi

Pi extension that records each Pi session as an orq coding thread. It sends start and end facts, one session span, one model span per model call, one tool span per tool call, and git commit, push and pull request links. It also sets a session id header on Pi's calls to the orq router so those calls group into the same thread.

The extension is plain ESM with no dependencies, so the directory loads without `node_modules`. Load it with `pi -e <path to this directory>`.

## Behavior

| Pi event | Action |
| --- | --- |
| `before_provider_headers`, provider `orq` | set `x-session-id` to the Pi session id |
| `session_start` (`startup`, `new`, `resume`, `fork`) | register the session in the repository's open-sessions file, send a start fact |
| `session_start` (`reload`) | register the session again, send nothing |
| `context` | remember the messages about to be sent to the model |
| `agent_start` | count one turn |
| `message_end` (assistant) | build a `chat <model>` span: model, usage, the input messages added since the previous call, the output |
| `tool_execution_start`, `tool_execution_end` | build an `execute_tool <name>` span with arguments and result; a tool called by another tool is parented to it. For a shell command, send commit, push or pull request links |
| `agent_settled` | send the model and tool spans built since the last send, with the `orq.pi.session` span |
| `session_shutdown` (`quit`, `new`, `resume`, `fork`) | send any unsent spans, remove the entry, send an end fact |
| `session_shutdown` (`reload`) | send any unsent spans, remove the entry |

The header is set even when capture is off or no API key is present: it carries no content and only groups router calls.

## Configuration

| Setting | Source |
| --- | --- |
| API key | `ORQ_API_KEY` |
| OTLP endpoint | `ORQ_OTLP_ENDPOINT`, else `endpoint` in `orq/orq-trace-pi.json` under Pi's agent directory (written by `orq connect pi`), else derived from `ORQ_BASE_URL` |
| State directory | `ORQ_PI_STATE_DIR`, else `$XDG_STATE_HOME/orq/pi` |
| Disable | `ORQ_TRACE_DISABLED=1` |
| Facts only, no spans | `ORQ_TRACE_MODE=facts` |

Without an API key the extension sends nothing.

## Development

`src/` holds copies of `shared/*.js`. After editing `shared/`, run `node scripts/sync-shared.mjs`.
