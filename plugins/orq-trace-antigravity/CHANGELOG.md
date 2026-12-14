# Changelog

All notable changes to the `orq-trace-antigravity` plugin are documented here. Follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Session layer for Google Antigravity (`agy`): hooks queue jobs for a detached worker, which registers the open session and sends the start fact of a new conversation and a resume fact when a known conversation continues. Subagent conversations share their root conversation's thread and send no fact. Transcript spans are not sent yet.
