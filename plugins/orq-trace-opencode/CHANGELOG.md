# Changelog

All notable changes to the `orq-trace-opencode` plugin are documented here. Follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed
- A `git push` that fails no longer sends a push link. A failed command still completes as a tool call, so the plugin reads the exit code when the result carries one, else git's `fatal:` and `error:` lines.

## [0.1.0] - 2026-12-03

### Added
- Session layer: records each OpenCode session in the repository's open-sessions file, sends start and end facts, and links git commits, pushes and pull requests to the thread.
