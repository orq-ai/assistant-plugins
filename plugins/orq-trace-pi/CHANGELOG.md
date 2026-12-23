# Changelog

All notable changes to the `orq-trace-pi` plugin are documented here. Follows [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-18

### Added
- Session layer: records each Pi session in the repository's open-sessions file, sends start and end facts, and sets `x-session-id` on calls to the orq router so they group into one thread.
- Session and model spans: an `orq.pi.session` span per session and a `chat <model>` span per model call, with usage, input and output messages.
- Tool spans and git links: an `execute_tool <name>` span per tool call, and commit, push and pull request links for shell commands.
- Key and endpoint: taken together from one source, the `ORQ_API_KEY` and `ORQ_OTLP_ENDPOINT` pair or the file `orq connect pi capture` writes, so a session started without the key in the shell is still captured.
- Error status: a tool call that failed and a model call that ended in an error are marked as errors on their spans, with the error text as the status message.
