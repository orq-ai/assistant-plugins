# orq-trace-antigravity

Sends Google Antigravity (`agy`) conversations to orq.ai as coding threads. The thread id is the root conversation id; a subagent's conversation belongs to its parent's thread.

It records the open-sessions entry, the start fact of a new conversation and the resume fact of a continued one, and replays each conversation's transcript (`transcript_full.jsonl`) into spans: one `chat <model>` span per model step, one `execute_tool <name>` span per tool call, a `subagent.<type>` span under each `invoke_subagent` call with the subagent's own spans beneath it, and the `orq.antigravity.session` root span. Successful `run_command` commits, pushes and `gh pr create` calls are sent as links. `ORQ_TRACE_MODE=facts` sends the facts and links but no spans.

## Configuration

Requires Node.js on PATH.

Install with `orq connect antigravity capture`, which copies the plugin to `~/.gemini/config/plugins/orq-trace-antigravity/` and writes the key to `~/.gemini/orq/orq-trace-antigravity.json`. Or run `agy plugin install <dir>` with `ORQ_API_KEY` set in the environment.

The key and endpoint come from `ORQ_API_KEY` with `ORQ_OTLP_ENDPOINT`; without that pair, from `~/.gemini/orq/orq-trace-antigravity.json` (`{"api_key": "...", "endpoint": "..."}`, mode 0600, written by `orq connect antigravity capture`); then from the `orq.json` older CLIs wrote into the plugin directory; without either file, `ORQ_API_KEY` alone with the default endpoint (`ORQ_BASE_URL` overrides the host). With no key the hooks do nothing.

- `ORQ_TRACE_DISABLED=1` turns tracing off.
- `ORQ_TRACE_MODE=facts` sends facts only.
- Under `orq launch antigravity`, the model calls go through **Orq.ai** and the plugin runs in facts mode: its facts and links join the launch's thread (`ORQ_ANTIGRAVITY_THREAD_ID`, which only the launcher sets), so the routed calls and the commits land on one thread.
- `TRACE_ORQ_REDACT_CONTENT` replaces conversation and tool content in spans (messages, reasoning, tool arguments and results, subagent prompts and replies, error text) with `[REDACTED]` and leaves the title out of the start fact.

State, the job queue (`orq_jobs/`), the worker lock and the debug log live in `$PLUGIN_DATA` (`$PLUGIN_ROOT/data` when unset). Under `agy` that is `~/.gemini/antigravity-cli/plugin_data/orq-trace-antigravity`; disconnecting the plugin leaves it in place, since it may hold queued payloads, and you can remove it by hand.

## Plan and billing

The start and resume facts carry `orq.session.billing_mode`, read from the session's own environment and the `modelProvider` and `gcp` keys of `~/.gemini/antigravity-cli/settings.json`:

| Mode | When | Also sent |
| --- | --- | --- |
| `orq` | `orq launch antigravity` (`ORQ_ANTIGRAVITY_THREAD_ID`) | |
| `gateway` | another `AGY_LLM_GATEWAY_URL` | |
| `gemini_api_key` | `"modelProvider": "gemini"` | |
| `cloud_project` | `AGY_ADC_AUTH=true` or a `gcp` project | `orq.session.cloud_project`, `orq.session.cloud_location` |
| `google_account` | none of the above, with a readable or missing settings file and no `modelProvider` | the plan quota, on a new conversation's start fact; `orq.billing.caller_credentials=true` on model-call spans |
| `unknown` | an unreadable settings file, or another `modelProvider` | |

For a Google sign-in, the worker runs `agy usage --json` (10 s timeout) and sends its quota as the start fact's `orq.session.subscription.*`: provider `google`, product `antigravity`, plan `antigravity`, account `google-account`, and up to two windows (the shorter as `primary`), each the bucket of that length closest to its limit. Antigravity exposes no plan name or account id, and Google's terms forbid using its credentials outside the official runtime, so the plugin reads no credential file and calls no Google API.

## Hooks

| Event | Job |
| --- | --- |
| SessionStart | `start`: registers the open session, sends the start fact of a root conversation |
| PreInvocation | `resume` when `invocationNum` is 0 (a resume fact when a known root conversation continues in a new `agy` process, told apart by the hook's parent pid), then `flush` |
| PostToolUse | `refresh`: refreshes the open-sessions entry |
| PostInvocation, Stop | `flush`: sends the transcript steps written since the last flush |

Each hook writes one job file and starts the detached worker if none runs, then prints `{}` and exits 0. A job that fails 3 times is dropped and logged to `debug.log`.

A subagent's spans are sent when its reply arrives in the parent's transcript, nested under the parent's `execute_tool invoke_subagent` span as `subagent.<type>`.

## Limits

- No session-end fact: Antigravity has no end event.
- Cost appears only for models in orq's catalog.
- The plan name and the Google account are not exposed by Antigravity: every Google sign-in of one orq user shares one record, shown as "Antigravity".
- Quota checked on the free tier (one weekly window) only. The billing modes other than a Google sign-in follow Google's docs and are not checked.
- Checked in the CLI only. The IDE and the App are not verified.
- A subagent with no reply and no idle Stop (a killed process) leaves its spans without the parent span.
- Installing mid-conversation loses that conversation's earlier subagent totals.
- Resume detection compares the hook's parent pid, so it assumes the shell that runs the hook command execs `node` (POSIX shells do).
