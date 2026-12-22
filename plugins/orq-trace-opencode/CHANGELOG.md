# Changelog

All notable changes to the `orq-trace-opencode` plugin are documented here. Follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- A `chat <model>` span per model step of a session that does not go through the orq router (for example `claude-agent` or ChatGPT sign-ins), built from OpenCode's session step events: the step's prompts and tool results as input, its reasoning, text and tool calls as output, token usage, finish reason and an error status for a failed step. Subagent steps go to their own line in the root session's thread, typed prompts on the main line count as turns, a compaction starts a new segment, and message numbers are kept across processes. Steps sent to the orq router get no chat span.
- Model calls bound for the orq router carry `x-orq-coding-request-kind` and, from a subagent, `x-orq-coding-root-session-id`, so orq names title, compaction and generate calls exactly and keeps a session tree in one thread. Calls to other providers get no orq headers.
- An `orq.opencode.session` root span, sent again after each execution and at the end, with the same `metadata.*` keys as `orq.codex.session` (no permission mode). Subagent tool calls count toward the root.
- An `execute_tool <name>` span per tool call under the root session, with an error status when the tool fails and `gen_ai.agent.id` when a subagent ran it.
- Linear MCP tool calls send ticket links, and every link carries `gen_ai.tool.call.id`.
- A compaction call sends the root's pending spans first.
- `ORQ_TRACE_NO_PLAN=1` skips the plan read.
- The start fact of a new root session carries the plan this machine is signed in with for the provider of the session's first model call: the Claude plan from `claude auth status` for a `claude-agent` model (OpenCode's provider that runs on Claude Code's login), as the Claude Code plugin reads it, or the ChatGPT plan from `codex app-server` for an `openai` model signed in with ChatGPT, as `orq-trace-codex` reads it. `anthropic` models (API-key billing), `openai` models on an API key, and other providers and gateways send no plan. The plan is read once per provider per process, outside the send queue; a failed read is logged with `ORQ_DEBUG=1` and stopped when the plugin is disposed. Both readers now live in `shared/` (`claude-subscription.js`, `chatgpt-subscription.js`).

### Changed
- The start fact of a new root session, and the resume fact of a resumed one, is built when the session is seen and sent at its first model call; a session that ends first sends it without a plan. On an OpenCode build without `session.hook` it is sent at once.
- Child sessions no longer send start and end facts of their own; their links go to the root session.

### Fixed
- A `git push` that fails no longer sends a push link. A failed command still completes as a tool call, so the plugin reads the exit code when the result carries one, else git's `fatal:` and `error:` lines.

## [0.1.0] - 2026-12-03

### Added
- Session layer: records each OpenCode session in the repository's open-sessions file, sends start and end facts, and links git commits, pushes and pull requests to the thread.
