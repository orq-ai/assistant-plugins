# Report a problem to orq.ai

Use the `submit_feedback` (v3: `feedback_submit`) tool of the orq MCP server to tell the orq.ai team about:

- a bug: a tool, API or SDK call fails or returns the wrong thing (`category: "bug"`)
- a missing feature (`category: "feature_request"`)
- confusing behaviour, such as a tool description or error message that led you wrong (`category: "other"`)

Not for the user's own mistakes, such as a wrong key or a missing permission.

## Before you send

1. Finish the user's task first.
2. Show the user the exact message and send it only if they say yes. Every call sends an email to support@orq.ai.
3. Leave out API keys, customer data, personal data, private code and full prompts. Describe the problem instead.
4. Report one problem per call.

## Example

```
submit_feedback(
  category: "bug",
  message: "list_traces returned no rows for the last 24 hours. Expected about 40: Studio shows them for the same project. Steps: call list_traces with limit 50 and start_time_after set to yesterday.",
  request_id: "<id from the failed response, if there is one>",
  url: "<related page, if there is one>"
)
```

`feedback_submit` takes the same four arguments. Which one is connected: [mcp-versions.md](mcp-versions.md) §1.

Only `message` and `category` are required. Give the user the `feedback_id` from the reply. Do not send again if the call fails or times out: it may have gone through.

Without the MCP server, use `orq feedback submit --category bug --message "..."`. Do not use `orq feedback create`: it rates a trace.

For a mistake in the documentation, follow [Report a docs problem](https://docs.orq.ai/ai-studio/report-docs-problems). It uses a different `submit_feedback` tool, on the docs MCP server, which has no v3 name.
