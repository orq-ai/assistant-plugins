# Changelog

All notable changes to the `orq-trace-antigravity` plugin are documented here. Follows [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-14

### Added
- Session layer for Google Antigravity (`agy`): hooks queue jobs for a detached worker, which registers the open session and sends the start fact of a new conversation and a resume fact when a known conversation continues. Subagent conversations share their root conversation's thread and send no fact.
- Transcript replay: each flush turns the conversation's new transcript steps into chat, tool, subagent and error spans under the `orq.antigravity.session` root span, and sends commit, push and pull request links from successful `run_command` steps. Span ids derive from the conversation id and step index, so a step re-sent is the same span. Each chat span sets `orq.conversation.user_turn`, true only when its input ends with a typed prompt, so the thread counts turns rather than model calls.
