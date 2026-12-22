# orq-trace-pi

Pi extension that records each Pi session as an orq coding thread. It sends start and end facts, one session span, one model span per model call, one tool span per tool call, and git commit, push and pull request links. It also sets a session id header on Pi's calls to the orq router so those calls group into the same thread.

The extension is plain ESM with no dependencies, so the directory loads without `node_modules`. It needs Pi 0.80.4 or later, the release that added the `before_provider_headers` and `agent_settled` events; on an older Pi the router calls are not grouped and no spans are sent.

## Install

| How | What it does |
| --- | --- |
| `orq launch pi` | Loads the copy embedded in the orq CLI for that run only, with the endpoint of the active profile. `--capture off` turns it off. |
| `orq connect pi capture` | Installs it for every `pi` run with `pi install`, and writes the API key and the endpoint to `orq/orq-trace-pi.json` under Pi's agent directory, readable by the owner only. `orq disconnect pi capture` removes both. |
| `pi install git:github.com/orq-ai/assistant-plugins` | The same install by hand. The repository's root `package.json` is the Pi package manifest and loads only this extension. |
| `pi -e <path to this directory>` | Loads it from a checkout for one run, for development. |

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
| API key and OTLP endpoint | Always from one source, first match: `ORQ_API_KEY` with `ORQ_OTLP_ENDPOINT` when both are set (what `orq launch pi` sets); else `api_key` with `endpoint` from `orq/orq-trace-pi.json` under Pi's agent directory (written by `orq connect pi capture`); else `ORQ_API_KEY` with the endpoint derived from `ORQ_BASE_URL` |
| State directory | `ORQ_PI_STATE_DIR`, else `$XDG_STATE_HOME/orq/pi` |
| Disable | `ORQ_TRACE_DISABLED=1` |
| Facts only, no spans | `ORQ_TRACE_MODE=facts` |

A session started from a shell without `ORQ_API_KEY` is captured when `orq connect pi capture` stored the key. Model calls through the `orq` provider are separate: Pi's provider entry reads `ORQ_API_KEY` from the shell.

Without an API key from any of these sources the extension sends nothing. On the first call to the `orq` provider it says so once, through Pi's notifications, because the header still groups the router calls and the session would otherwise look captured.

Sending never holds Pi: the handlers only collect, and a background worker posts in order. When Pi quits, the extension waits up to 1.5 seconds; what is still unsent goes to a queue in the state directory and is delivered by the first send of the next session, if that session starts within an hour. Queued data older than an hour is discarded, as in the other capture plugins.

## Development

`src/` holds copies of `shared/*.js`. After editing `shared/`, run `node scripts/sync-shared.mjs`.
