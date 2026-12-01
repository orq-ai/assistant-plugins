# orq-trace

Automatically trace Claude Code sessions to Orq. Captures sessions, turns, tool calls, LLM responses, and subagents as hierarchical OTLP spans.

## Installation

```bash
claude plugin marketplace add orq-ai/assistant-plugins
claude plugin install orq-trace@orq-claude-plugin
```

## Span Hierarchy

```
orq.claude_code.session              (root, session facts and totals only)
├── chat claude-opus-4-6             (LLM response)
├── execute_tool Bash                (tool call)
├── chat claude-opus-4-6             (LLM response)
├── execute_tool Read                (tool call)
├── subagent.Explore                 (subagent)
│   ├── execute_tool Grep            (subagent tool)
│   └── chat claude-opus-4-6         (subagent LLM)
└── claude.context.compact           (compaction event)
```

## Modes

| Mode | When | Sends |
|---|---|---|
| Full | Default, also when the session goes through the orq AI Router | The thread itself as event spans (each with `orq.conversation.event_id`), plus facts and links. Router calls attach to the assistant events by `gen_ai.response.id`. |
| Facts | `ORQ_TRACE_MODE=facts`, set only to opt out of event capture | Session facts and links as OTLP log records. No spans. |

In facts mode `Stop`, `PreCompact` and `SubagentStop` start no process.

## Configuration

### Required

An API key must be resolvable for tracing to activate. The hook reads it from the first of these that is non-empty:

| Source | Description |
|---|---|
| Plugin option `ORQ_API_KEY` | Prompted for when you enable the plugin (stored as a sensitive value); change it with `/plugin configure`. Claude Code passes it to the hook as `CLAUDE_PLUGIN_OPTION_ORQ_API_KEY`. |
| `ORQ_API_KEY` env var | Used when the plugin option is empty. |

The hook does not read `~/.orq/config.json` or any orq CLI profile.

**Migrating from profile-based setup (0.5.x and earlier).** `ORQ_TRACE_PROFILE`, `ORQ_PROFILE` and the orq CLI's current profile are no longer consulted. If you relied on them, enter your key as the plugin option (`/plugin configure`) or export `ORQ_API_KEY` in your shell.

### Trace Destination

| Variable | Description | Default |
|---|---|---|
| `ORQ_BASE_URL` | Override API base URL | `https://my.orq.ai` |
| `ORQ_OTLP_ENDPOINT` | Explicit OTLP ingest URL, for hosts where the derived `api.` host does not serve OTLP (e.g. staging) | Derived from base URL |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Override the full OTLP endpoint URL (wins over `ORQ_OTLP_ENDPOINT`) | — |
| `OTEL_EXPORTER_OTLP_HEADERS` | Extra headers for OTLP endpoint (comma-separated `key=value`) | — |

### Privacy & Content Control

| Variable | Description | Default |
|---|---|---|
| `TRACE_ORQ_REDACT_CONTENT` | Strip ALL input/output content from traces (`true`/`1`) | `false` |
| `ORQ_TRACE_MAX_CONTENT_LEN` | Truncate content exceeding this character limit | No limit |

### Identity & Metadata

| Variable | Description | Default |
|---|---|---|
| `ORQ_TRACE_USER` | User identity attached to traces (filterable as `metadata.user`) | Falls back to `git config user.email` |

### Launcher Integration

| Variable | Description | Default |
|---|---|---|
| `ORQ_TRACE_MODE` | `facts` sends session facts and links only, no spans | unset |
| `ORQ_ACTIVE_PROFILE` | orq CLI profile written to `orq-open-threads.json` | empty |

### Debugging

| Variable | Description | Default |
|---|---|---|
| `ORQ_DEBUG` | Enable debug logging to stderr and `/tmp/orq-trace-debug.log` (`true`/`1`) | `false` |
| `ORQ_CLAUDE_STATE_DIR` | Override session state directory | `~/.claude/state` |

### Resolution Priority

```
API Key:
  1. CLAUDE_PLUGIN_OPTION_ORQ_API_KEY       (plugin option)
  2. ORQ_API_KEY env var
  3. none: tracing stays off

Base URL:       ORQ_BASE_URL, else https://my.orq.ai
OTLP endpoint:  OTEL_EXPORTER_OTLP_ENDPOINT, else ORQ_OTLP_ENDPOINT,
                else derived from the base URL (my. -> api.)
```

Empty values are treated as unset.

## What Gets Captured

### Session Span (root)
- Session ID, working directory, permission mode
- Git branch, repo, commit hash
- User identity
- Model name
- Total turns, tool calls, failed tool calls
- End reason

### LLM Spans
- Model name (request and response)
- Only the messages added since the previous chat span of the same line (main session or one subagent) and branch, in `gen_ai.input.messages`
- Response with parts (text, reasoning, tool calls)
- Finish reason
- Token usage (input, output, total, cache creation, cache read)
- Position in the conversation: `orq.conversation.segment`, `branch`, `branch_parent`, `message_from`, `message_to`, `input_count`, `abandons_span_id`, and `gen_ai.conversation.compacted` on the first span after a compaction
- `orq.coding_assistant.call` (`main` or `subagent`) and `gen_ai.agent.id` for subagents

Message indexes count one message per typed prompt (or compaction summary), one per tool result, and one per assistant response, along the branch's path from the start of the segment. A new segment starts after each compaction. A new branch starts when a prompt's `parentUuid` is not the current tip of the transcript (a rewind).

### Tool Spans
- Tool name, arguments, result
- Duration
- Incomplete flag (for tools still running at session end)

### Subagent Spans
- Agent ID, type
- Child tool and LLM spans, read from the subagent's own transcript

### Event Spans
- Context compaction events with their trigger

### Facts and Links (log records, both modes)
- `orq.conversation.session_fact` on session start (source, model, title, permission mode, resume cost facts, git repo and branch), working directory change (git repo and branch) and session end (end reason)
- `orq.conversation.link` for `git commit`, `git push`, `gh pr create` and Linear MCP tool calls: commit sha, branch, pull request URL, ticket identifier
- No absolute paths, transcript paths, prompt text or commit messages are sent

### Active Threads
`SessionStart`, `CwdChanged` and `SessionEnd` keep `$(git rev-parse --git-dir)/orq-open-threads.json` up to date with the open sessions of the repository, so the orq CLI's git hooks know which thread a commit belongs to. `UserPromptSubmit` and `Stop` refresh the session's `updated_at`, which the git hooks read as its last activity. `SessionStart` also exports `ORQ_THREAD_ID` through `CLAUDE_ENV_FILE`. The file holds no key.

## Hooks Used

All hooks are async, silent and never block Claude Code.

| Hook | Mode | Purpose |
|---|---|---|
| `SessionStart` | both | Send the `start` fact, register the session in `orq-open-threads.json`, export `ORQ_THREAD_ID`; in full mode also initialise session state |
| `SessionEnd` | both | Send the `end` fact, unregister the session; in full mode also send the root, and replay the transcript only when lines after the last `Stop` are still unsent |
| `CwdChanged` | both | Send the `cwd` fact and move the session to the new repository's `orq-open-threads.json` |
| `UserPromptSubmit` | both | Mark the session active in `orq-open-threads.json` |
| `PostToolUse` (`if`: `git commit`, `git push`, `gh pr create`) | both | Send commit, push and pull request links |
| `PostToolUse` (Linear MCP tools) | both | Send ticket links |
| `Stop` | full | Mark the session active, process transcript, emit tool and LLM spans incrementally |
| `PreCompact` | full | Flush the transcript before compaction |
| `SubagentStop` | full | Emit subagent and child spans from the subagent transcript |

## Redaction

Content is automatically scanned for sensitive data before sending:

- **Key-based**: Fields named `password`, `secret`, `token`, `api_key`, `authorization`, `private_key`, `access_key`
- **Value-based**: Patterns matching `sk-*`, `sk_live_*`, `ghp_*`, `ghu_*`, `AKIA*`, PEM private keys
- **Path-based**: `.env` file paths
- **Stringified JSON**: JSON strings in tool outputs are parsed and key-based redaction is applied to embedded objects

Set `TRACE_ORQ_REDACT_CONTENT=true` to strip all content entirely.

## Architecture

- **State**: File-based session state in `~/.claude/state/orq_sessions/` with atomic writes and file-based locking
- **Queue**: Failed sends are queued in `~/.claude/state/orq_queue/` for retry (100-file cap, 30s drain cooldown)
- **Cleanup**: Stale session files (>24h) and queue files (>1h) are pruned on session start
- **Batching**: SessionEnd sends all spans in a single HTTP request (parents first); facts and links are separate OTLP log requests to `/v1/logs`, retried through the same queue
