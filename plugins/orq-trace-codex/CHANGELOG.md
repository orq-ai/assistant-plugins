# Changelog

All notable changes to the `orq-trace-codex` plugin are documented here. Follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- The session start fact of a new session carries the ChatGPT subscription Codex is signed in with and its usage limits, as `orq.session.subscription.provider`, `product`, `account_ref` (the ChatGPT account id), `plan` and `orq.session.subscription.window.<primary|secondary>.used_percent`, `resets_at` and `window_minutes`. They come from `codex app-server` `account/read` and `account/rateLimits/read`, the requests Codex's own clients use. Nothing is sent for an API-key login, and no credential is read.
- Transcript spans: Stop, PreCompact and SubagentStop send one chat span per model call and one span per tool call from the Codex rollout file, plus an `orq.codex.session` root span. Skipped for Codex older than 0.148.0 and in facts mode.

### Fixed
- A `git push` that fails (for example inside the Codex sandbox, which has no network) no longer sends a push link. Codex runs PostToolUse for failed commands too and passes no exit code, so the plugin reads git's `fatal:` and `error:` lines.
- A rollout line that is not JSON is skipped with a warning. It used to stop every later flush of that session, so no further spans were sent.

### Changed
- The ChatGPT plan reader moved to `shared/chatgpt-subscription.js`, shared with `orq-trace-opencode`; with `ORQ_DEBUG=1` a failed read is logged with its reason.

## [0.1.0] - 2026-12-03

### Added
- Session layer: records each Codex session in the repository's open-sessions file, sends start and end facts, and links git commits, pushes, pull requests and Linear tickets to the thread.
