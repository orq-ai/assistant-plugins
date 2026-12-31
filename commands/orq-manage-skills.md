---
name: orq-manage-skills
description: Manage orq.ai Skills — list, get, create, update, retire (tag as retired), or delete Skills (the platform entity, formerly Snippets) and find the prompts/agents that reference them
argument-hint: "[list|get|create|update|retire|delete] [name-or-id]"
allowed-tools: AskUserQuestion, Read, Grep, Glob, mcp__orq-workspace__list_skills, mcp__orq-workspace__get_skill, mcp__orq-workspace__create_skill, mcp__orq-workspace__update_skill, mcp__orq-workspace__delete_skill, mcp__orq-workspace__search_entities, mcp__orq-workspace__get_deployment, mcp__orq-workspace__get_agent, mcp__orq-workspace__skills_list, mcp__orq-workspace__skills_get, mcp__orq-workspace__skills_create, mcp__orq-workspace__skills_update, mcp__orq-workspace__skills_delete, mcp__orq-workspace__finder_search_entities, mcp__orq-workspace__deployments_retrieve, mcp__orq-workspace__agents_retrieve
---

# Manage Skills

Quick entry point into the `orq-manage-skills` skill. Routes to the right phase based on the first argument, or asks if no argument is given.

## Instructions

**Legacy or v3 MCP?** `get_agent` (v3: `agents_retrieve`): call the name the session offers, whatever the server is called; with both, v3 first, legacy for what v3 lacks. `orq mcp` is v3 without `finder_search_entities`. Detection and arguments: `skills/orq-shared/resources/mcp-versions.md`.

### 1. Parse arguments

`$ARGUMENTS` may contain an action and optionally a Skill `display_name` or `skill_id`:

- `list` — Phase 1 (list / audit)
- `get <name-or-id>` — Phase 2 (inspect a Skill)
- `create` — Phase 3 (create a new Skill)
- `update <name-or-id>` — Phase 4 (edit `display_name`, `description`, `tags`, `instructions`, `project_id`, `path`)
- `retire <name-or-id>` — Phase 4 shortcut: tag with `retired` (soft-retire — reversible, no `enabled` field exists)
- `delete <name-or-id>` — Phase 5 (reference scan + delete)

If `$ARGUMENTS` is empty, ask the user which action they want via `AskUserQuestion` and offer the six choices above.

If `$ARGUMENTS` contains an action that requires a name/id but none was provided (e.g., `get`, `update`, `retire`, `delete`), call `list_skills` (v3: `skills_list`) first and ask the user to pick.

### 2. Delegate to `orq-manage-skills`

Read `skills/orq-manage-skills/SKILL.md` and execute the matching phase. Pass the parsed name/id along.

### 3. Safety rails

- **Never** auto-execute `delete_skill` (v3: `skills_delete`) from this command — always route through Phase 5's reference-scan + warn-then-confirm flow.
- **Always** offer tagging with `retired` (soft-retire via `update_skill` (v3: `skills_update`)) as the default first step when the reference scan finds consumers. There is no `enabled` field on a Skill.
- **Always** confirm project scope before `create_skill` (v3: `skills_create`).
- **Always** warn before sending a `display_name` rename — it silently breaks every `{{skill.<old-name>}}` and `{{snippet.<old-name>}}` reference.

### 4. Error handling

- **Auth errors** — "Authentication failed. Check that your `ORQ_API_KEY` is valid."
- **`AlreadyExists` on create** — surface the conflicting Skill (paginate `list_skills` (v3: `skills_list`), find by `display_name`; with legacy next to `orq mcp` use `list_skills`, since `skills_list` sees only the CLI key's project) and offer either a renamed create or `update_skill` (v3: `skills_update`) against the existing one.
- **Skill-tool unavailable** — "The orq MCP server doesn't expose `*_skill` (v3: `skills_*`) tools in this workspace. Falling back to REST `/v2/skills` — confirm before proceeding."
- **MCP unreachable** — "Could not reach the orq.ai MCP server. Make sure it's configured: `claude mcp add --transport http orq-workspace https://my.orq.ai/v2/mcp --header 'Authorization: Bearer ${ORQ_API_KEY}'`"
