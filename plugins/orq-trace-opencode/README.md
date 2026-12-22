# orq-trace-opencode

OpenCode V2 plugin that records each OpenCode session as an orq coding thread: session start and end facts, git commit, push and pull request links, an `orq.opencode.session` root span, an `execute_tool` span per tool call, and a `chat <model>` span per model step that does not go through the orq router. Model calls to the router reach orq there; the plugin tags them so the router can name the call kind and keep subagents in their root session's thread.

The plugin is plain ESM with no dependencies, so the directory loads without `node_modules`. `orq launch opencode` and `orq connect opencode` load it.

Run live through the orq router with OpenCode 2.4.4 and 2.6.0, and with opencode-native 0.1.0-preview.6 (its bundled server, 2.5.1). Model steps that skip the router were run live on OpenCode 2.6.0 and 2.5.1 against a local stub model; they need OpenCode's session step events. `orq launch opencode` loads the plugin only for OpenCode 2.3.1 or later. Subagents nested two levels deep, which 2.6 allows by default, all join the root session's thread. OpenCode's native compaction is opt-in per model and unavailable on the AI SDK providers that reach the orq router, so a routed compaction is always a `compaction` model call.

## Behavior

| OpenCode event | Action |
| --- | --- |
| `session.created` for a root session | register the session in the repository's open-sessions file; the start fact waits for the first model call |
| `session.created` for a child session (subagent) | remember its parent; it sends no facts of its own |
| `session.inbox.enqueued` (user item) | refresh the open-sessions entry, count a turn; a root first seen here holds a resume fact for the first model call |
| `session.execution.succeeded`, `failed`, `interrupted` | refresh the open-sessions entry, send the root session span again |
| `session.deleted` | remove the entry, send the root span and an end fact |
| `tool.hook("execute.before")` | note the tool call's start time |
| `tool.hook("execute.after")` | send an `execute_tool` span (error status when the tool failed, `gen_ai.agent.id` when a subagent ran it) under the root session; for a completed command, send commit, push or pull request links; for a Linear MCP tool, ticket links |
| first `session.hook("model.request")` of a root session | send the held start or resume fact with the plan of the call's provider: Claude (`claude auth status`) for OpenCode's `claude-agent` provider, ChatGPT (`codex app-server`) for its `openai` one when signed in with ChatGPT, none for an OpenAI API key, `anthropic` (API-key billing) or any other provider or gateway |
| `session.hook("model.request")` for a compaction | send the root's pending spans first |
| `session.hook("model.request")` to the orq router (`/v3/router`) | add `x-orq-coding-request-kind` (`primary`, `compaction`, `title`, `generate`) and, in a child session, `x-orq-coding-root-session-id` |
| `session.inbox.enqueued`, `.delivered`, `.cancelled` (user or synthetic item) | a delivered prompt is the next step's input, a cancelled one is dropped; a subagent's background result is marked injected and starts no turn |
| `session.step.started` | start a chat call with the line's pending input (prompts and tool results); a step whose `model.request` went to the orq router sends nothing, the router's call is the record |
| `session.text.ended`, `session.reasoning.ended`, `session.tool.called` | add text, reasoning and tool calls to the step's output |
| `session.step.ended`, `session.step.failed` | send a `chat <model>` span under the root session: tokens, finish reason, error status for a failed step, `orq.coding_assistant.call` (`main`, or `subagent` with `gen_ai.agent.id` = the child session), `orq.conversation.*` message numbers per line and `orq.conversation.user_turn` for a typed prompt on the main line |
| `session.compaction.ended` | start a new segment on that line |
| plugin dispose | send the root span, remove every entry this process registered, send a start fact still waiting (without a plan) and the end facts |

Sends and git lookups run on one ordered background queue, so hooks return at once and a slow orq never delays a tool or model call. The plan is read once per provider per process, outside that queue, so a slow read holds back only the start fact. The read spawns `claude` (10 s timeout) or `codex` (15 s); a missing binary or failed read sends no plan and, with `ORQ_DEBUG=1`, logs why. The plugin stops the read when it is disposed. Tool spans go out with the next root span. The root span's totals and each line's message numbers are saved in the state directory; a session resumed in a new process sends its root span only when those totals exist, and a session first seen through a later event is checked once through `ctx.session.get`: a subagent is not taken for a root, and one created around or after the plugin started (as `opencode run` does) is treated as new. A resumed session whose numbers were not saved sends no chat spans until its next compaction, so its messages never overlap. Chat spans carry no cost; orq prices them by model. A session that mixes routed and unrouted steps shows one of the two in the thread.

On an OpenCode build without `session.hook` the plugin skips the model call headers and sends each start fact at once, without a plan; the router then falls back to OpenCode's own `x-opencode-parent-session-id` and title prompt markers. With `ORQ_TRACE_MODE=facts` it sends no spans.

## Configuration

| Setting | Source |
| --- | --- |
| API key | `ORQ_API_KEY` |
| OTLP endpoint | plugin option `endpoint`, else `ORQ_OTLP_ENDPOINT`, else derived from `ORQ_BASE_URL` |
| State directory | `ORQ_OPENCODE_STATE_DIR`, else `$XDG_STATE_HOME/orq/opencode` |
| Skip the plan read | `ORQ_TRACE_NO_PLAN=1` |
| Disable | `ORQ_TRACE_DISABLED=1` |

Without an API key the plugin does nothing.

## Development

`src/` holds copies of `shared/*.js`. After editing `shared/`, run `node scripts/sync-shared.mjs`.
