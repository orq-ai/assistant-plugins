# Changelog

All notable changes to the `orq-trace-opencode` plugin are documented here. Follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Model calls bound for the orq router carry `x-orq-coding-request-kind` and, from a subagent, `x-orq-coding-root-session-id`, so orq names title, compaction and generate calls exactly and keeps a session tree in one thread. Calls to other providers get no orq headers.
- An `orq.opencode.session` root span, sent again after each execution and at the end, with the same `metadata.*` keys as `orq.codex.session` (no permission mode). Subagent tool calls count toward the root.
- An `execute_tool <name>` span per tool call under the root session, with an error status when the tool fails.
- The start fact of a new root session carries the Claude plan this machine is signed in with, read from `claude auth status` as the Claude Code plugin does. `src/claude-subscription.js` is a copy of `plugins/trace-hooks/src/subscription.js`.

### Changed
- Child sessions no longer send start and end facts of their own; their links go to the root session.

### Fixed
- A `git push` that fails no longer sends a push link. A failed command still completes as a tool call, so the plugin reads the exit code when the result carries one, else git's `fatal:` and `error:` lines.

## [0.1.0] - 2026-12-03

### Added
- Session layer: records each OpenCode session in the repository's open-sessions file, sends start and end facts, and links git commits, pushes and pull requests to the thread.
