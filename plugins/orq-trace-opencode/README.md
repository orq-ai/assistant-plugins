# orq-trace-opencode

OpenCode V2 plugin that records each OpenCode session as an orq coding thread: session start and end facts plus git commit, push and pull request links. It sends no spans; model calls already reach orq through the router.

The plugin is plain ESM with no dependencies, so the directory loads without `node_modules`. `orq launch opencode` and `orq connect opencode` load it.

## Behavior

| OpenCode event | Action |
| --- | --- |
| `session.created` (child sessions too) | register the session in the repository's open-sessions file, send a start fact |
| `session.inbox.enqueued` (user item), `session.execution.succeeded`, `failed`, `interrupted` | refresh the open-sessions entry |
| `session.deleted` | remove the entry, send an end fact |
| `tool.hook("execute.after")` with a completed command | send commit, push or pull request links |
| plugin dispose | remove every entry this process registered, send their end facts |

## Configuration

| Setting | Source |
| --- | --- |
| API key | `ORQ_API_KEY` |
| OTLP endpoint | plugin option `endpoint`, else `ORQ_OTLP_ENDPOINT`, else derived from `ORQ_BASE_URL` |
| State directory | `ORQ_OPENCODE_STATE_DIR`, else `$XDG_STATE_HOME/orq/opencode` |
| Disable | `ORQ_TRACE_DISABLED=1` |

Without an API key the plugin does nothing.

## Development

`src/` holds copies of `shared/*.js`. After editing `shared/`, run `node scripts/sync-shared.mjs`.
