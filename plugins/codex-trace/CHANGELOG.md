# Changelog

All notable changes to the `codex-trace` plugin are documented here. Follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Transcript spans: Stop, PreCompact and SubagentStop send one chat span per model call and one span per tool call from the Codex rollout file, plus an `orq.codex.session` root span. Skipped for Codex older than 0.148.0 and in facts mode.

## [0.1.0] - 2026-12-03

### Added
- Session layer: records each Codex session in the repository's open-sessions file, sends start and end facts, and links git commits, pushes, pull requests and Linear tickets to the thread.
