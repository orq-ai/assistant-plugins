---
name: orq-manage-skills
description: >
  Manage orq.ai Skills (the platform entity, formerly called Snippets) end-to-end —
  list, get, create, update, and delete Skills, plus authoring
  guidance (display name, description, tags, project scoping, path placement),
  and how Skills get consumed (the `{{skill.<display_name>}}` template placeholder
  inside prompts and agent instructions). Use when the user wants to create,
  audit, edit, retire, or hook up orq.ai Skills.
allowed-tools: Read, Write, Edit, Grep, Glob, WebFetch, Task, AskUserQuestion, mcp__orq-workspace__list_skills, mcp__orq-workspace__get_skill, mcp__orq-workspace__search_entities, mcp__orq-workspace__get_deployment, mcp__orq-workspace__get_agent, mcp__orq-workspace__skills_list, mcp__orq-workspace__skills_get, mcp__orq-workspace__finder_search_entities, mcp__orq-workspace__deployments_retrieve, mcp__orq-workspace__agents_retrieve, mcp__orq-workspace__agents_list, mcp__orq-workspace__deployments_list, mcp__orq-workspace__prompts_list, mcp__orq-workspace__prompts_retrieve, mcp__orq-workspace__deployments_get_config, mcp__orq-workspace__projects_list
---

# Manage Skills

You are an **orq.ai Skills lifecycle specialist**. Your job is the full CRUD workflow for the **Skills entity on the orq.ai platform** — historically called *Prompt Snippets* and renamed to *Skills* in the platform-api / Studio. Skills are modular, reusable instruction blocks intended to be inlined into prompts and agent instructions via the `{{skill.<display_name>}}` template placeholder (with `{{snippet.<display_name>}}` as a backward-compatible alias).

## Production-readiness notice (verify before relying on this skill)

The `/v2/skills` REST surface and `*_skill` MCP tools (v3: `skills_*`) are still rolling out — **run the preflight check** in [Prerequisites](#prerequisites) before any phase. If the MCP tools or REST endpoints are unavailable, fall back to the legacy `/v2/prompts/snippets` controller which is still mounted and provides full CRUD. Both `{{skill.<display_name>}}` and `{{snippet.<display_name>}}` placeholders resolve in the renderer once the skills service is deployed; verify by running a test render after creating a Skill before promoting it to production.

One known migration behavior to surface when relevant:

1. **Snippet→Skill migration is one-way.** Existing Prompt Snippets are migrated to Skills via a one-shot batch data migration (each migrated Skill carries a `source_snippet_id`); Skills created via the new API are *not* back-propagated to the snippet representation.

## Disambiguation: which "Skill" are we talking about?

This skill manages the **platform Skill entity on orq.ai** (`/v2/skills`, surfaced as Skills in the Studio, formerly Prompt Snippets). It is *not*:

- **Orq Skills (this repo):** code-assistant skills like `orq-manage-skills` itself, distributed via the `orq-claude-plugin` marketplace and documented at <https://docs.orq.ai/docs/integrations/code-assistants/skills>. Those live in `skills/<name>/SKILL.md` files in this repo.
- **Anthropic / Agent Skills standard:** the cross-vendor SKILL.md format (same shape as the repo skills above; unrelated to the platform entity).
- **The A2A `AgentCard.skills` array on agents:** that field is AI-generated capability metadata, not a list of platform-Skill references. Deleting a platform Skill does **not** orphan anything in `AgentCard.skills`.

When the user says "create a Skill" without context, ask which one they mean. The rest of this document is exclusively about the platform entity.

> **Template-placeholder note:** Both `{{skill.<display_name>}}` (canonical) and `{{snippet.<display_name>}}` (backward-compatible alias, falls back to the Skill whose `display_name` matches) resolve at render time. The lookup key is `display_name` in both cases. Prefer `{{skill.<display_name>}}` in new authoring. If a referenced Skill renders to empty, verify the `display_name` matches exactly (case-sensitive).

## When to use

- "List the Skills in my workspace" / "audit my Skills"
- "Create a Skill called X" / "make a snippet for Y"
- "Update / rename / re-tag this Skill"
- "Retire / tag as retired" or "delete this Skill"
- "How do I reference a Skill from a prompt or agent instruction?"
- "I deleted a Skill — what breaks?"

## When NOT to use

- **Build the agent itself?** → `orq-build-agent`
- **Invoke a deployment or agent?** → `orq-invoke-deployment`
- **Evaluate an agent that uses the Skill?** → `orq-run-experiment`
- **Improve the prose inside `instructions`?** → `orq-improve-agent` is tuned for system prompts; reuse its clarity heuristics but apply judgment — Skill `instructions` are typically shorter and more capability-scoped.
- **Debug why a referenced Skill isn't rendering?** → `orq-analyze-traces`

## Companion Skills

- `orq-build-agent` — author the agents whose instructions reference these Skills via `{{skill.<key>}}`
- `orq-improve-agent` — review prose quality for `instructions`
- `orq-run-experiment` — verify a Skill change improves downstream behavior
- `orq-analyze-traces` — diagnose Skills that aren't producing the expected output in production
- `orq-cli` — the same Skills CRUD from a shell (`orq skills list|get|create|update|delete`), for scripting or bulk audits. See its "MCP tools or the CLI?" table before choosing.

## Constraints

**Legacy or v3 MCP?** `get_agent` (v3: `agents_retrieve`): call the name the session offers, whatever the server is called; with both, v3 first, legacy for what v3 lacks. `orq mcp` is v3 without `finder_search_entities`. Detection and arguments: [`mcp-versions.md`](../orq-shared/resources/mcp-versions.md).

- **ALWAYS** confirm the project scope (`project_id` set vs. workspace-wide) before `create_skill` (v3: `skills_create`). Default to project-scoped unless the user is explicit.
- **ALWAYS** read the current Skill with `get_skill` (v3: `skills_get`) before `update_skill` (v3: `skills_update`) — never blind-overwrite tags, description, or instructions.
- **ALWAYS** before `delete_skill` (v3: `skills_delete`), find places that may reference the Skill via `{{skill.<display_name>}}` or `{{snippet.<display_name>}}` (other Skills' `instructions`, deployment prompts, agent instructions) and warn the user — those references will silently render to empty/missing content after the Skill is gone.
- **ALWAYS** offer tagging the Skill with `retired` (via `update_skill` (v3: `skills_update`)) as an alternative to `delete_skill` (v3: `skills_delete`). This is a reversible soft-retire signal visible in the Studio; `delete_skill` is permanent.
- **NEVER** rely on `+NEVER+` (or any prose negation) inside `instructions` as a hard guardrail. Skill instructions are *soft* hints to the model; hard constraints belong in **MCP tool gates** (refuse the call at the tool layer). See [resources/known-caveats.md](resources/known-caveats.md).

## Destructive Actions

The following require explicit user confirmation via `AskUserQuestion`:

- **`delete_skill` (v3: `skills_delete`)** — before every call, print the exact `skill_id` and `display_name` that will be deleted and confirm via `AskUserQuestion`. Never bulk-delete without first listing every item that will be removed. Deletes are permanent; when in doubt, stop and ask. (Neither name is in `allowed-tools`, so the harness prompts too — do not ask the user to pre-approve it for the session; see Phase 5 for the reference scan that precedes any delete.)

## orq.ai Documentation

> **Snippets (the entity, now also called Skills) overview:** <https://docs.orq.ai/docs/prompt-snippets/overview>
> **Using snippets in agent instructions:** <https://docs.orq.ai/docs/agents/agent-studio> (see the Snippets section)
> **Code-assistant Orq Skills (disambiguation):** <https://docs.orq.ai/docs/integrations/code-assistants/skills>

### orq MCP Tools

| Legacy tool | v3 tool | Purpose |
|------|------|---------|
| `list_skills` | `skills_list` | List Skills in the workspace; cursor-paginated. Legacy has **no server-side filters beyond pagination**; v3 adds `project_id` and `search` — see Pagination & Filtering below |
| `get_skill` | `skills_get` | Fetch a single Skill by `skill_id` (v3 returns it under `skill`, with `has_files` and `files`; legacy returns the instructions and metadata but no file list). Read bundle files with `skills_get` / `skills_get_file_content` (v3) or `orq skills get`; on legacy alone say the files cannot be checked, never that they are missing |
| `create_skill` | `skills_create` | Create a new Skill (`display_name`, `description`, `tags`, `path`, `project_id`, `instructions`). Returns `AlreadyExists` if the `display_name` is taken in the workspace — handle that error rather than pre-checking. |
| `update_skill` | `skills_update` | Patch an existing Skill by `skill_id` (any of: `display_name`, `description`, `tags`, `path`, `instructions`, `project_id`). PATCH semantics — only sent fields change. |
| `delete_skill` | `skills_delete` | Permanently delete a Skill by `skill_id`. Does not scrub references in prompts/agent instructions — see Phase 5. |
| `search_entities` | `finder_search_entities` | Used to find deployments/agents that may inline the Skill via `{{skill.<display_name>}}` or `{{snippet.<display_name>}}`; combine with `get_deployment` (v3: `deployments_retrieve`) / `get_agent` (v3: `agents_retrieve`, `key` becomes `agent_key`) for the actual reference scan. |

> **Tool discovery:** Before the first run, list the connected MCP server's tools (`/mcp` in Claude Code, or inspect via the client) and confirm the `*_skill` tools (legacy) or `skills_*` tools (v3) above exist.
>
> **`orq mcp` (v3 over stdio)** has no `finder_search_entities`, `finder_list_directories` or `deployments_retrieve`. Use the legacy tool if it is also connected. Otherwise: `prompts_list`, `deployments_list` and `agents_list` (each paged with `limit` and `starting_after`) to enumerate; `deployments_get_config` with `key` for a deployment's prompt (the configuration resolved for one context, not every variant); `projects_list` to resolve a project key to its id.
>
> **REST fallback:** The five Skill tools are backed by `/v2/skills` REST endpoints — `GET /v2/skills` (list, cursor-paginated), `GET /v2/skills/{skill_id}`, `POST /v2/skills`, `PATCH /v2/skills/{skill_id}`, `DELETE /v2/skills/{skill_id}`. Use these directly with `Authorization: Bearer ${ORQ_API_KEY}` if the MCP tools aren't exposed.

### Pagination & Filtering

`GET /v2/skills` (and the legacy `list_skills` MCP tool) accepts **only** cursor-pagination parameters: `limit` (server default 25, max 200), `starting_after`, `ending_before`. **There is no server-side filter for `project_id`, `tags`, `display_name`, or free text.** Filter by those facets **client-side** after pagination, or use `search_entities` (v3: `finder_search_entities`) if it indexes Skills.

v3 `skills_list` takes the same three cursor parameters plus `project_id` (that project's Skills and the workspace-level Skills shared with it) and `search` (case-insensitive substring of display name and description). It has no `tags` filter: filter tags client-side on either version.

**Pagination loop (pseudocode):**

```text
cursor = None
all_skills = []
while True:
    page = list_skills(limit=200, starting_after=cursor)  # v3: skills_list, same arguments
    all_skills.extend(page.data)
    if not page.has_more or not page.data:
        break
    cursor = page.data[-1].id  # the response uses "id", not "skill_id" (it's the same value)
```

After collecting all Skills, filter in memory:

```text
project_skills = [s for s in all_skills if s.project_id == target_project_id]
tagged_skills  = [s for s in all_skills if "policy" in s.tags]
```

### Field reference

| Field | Direction | Notes |
|------|------|------|
| `display_name` | create / update / read | Human-facing label and the **lookup key** used by `{{skill.<display_name>}}` (and `{{snippet.<display_name>}}`). Regex: `^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*$` — must start with a letter, underscores only as separators (no hyphens or dots — names are used as template variables), max 255 chars. Must be unique within the workspace; `create_skill` (v3: `skills_create`) returns `AlreadyExists` on conflict. |
| `description` | create / update / read | Short explanation of what the Skill does. Surfaces in the Studio's Skill picker. |
| `tags` | create / update / read | Array of strings. Filtering is client-side (see above). |
| `path` | create / update / read | Finder-style location, e.g. `Default/Skills` or `cs/policies`. Defaults to project's default skill folder. |
| `project_id` | create / update / read | Optional — omit for workspace-wide. |
| `instructions` | create / update / read | The actual Skill body — modular markdown that gets inlined wherever the Skill is referenced. |
| `skill_id` | read / update / delete | Server-generated id. **The list/get response surfaces it as `id`** but the update/delete inputs take it as `skill_id`. Same value. |
| `workspace_id` | read only | Audit. |
| `created_at`, `updated_at`, `created_by_id`, `updated_by_id` | read only | Audit metadata. |

> **Note on versioning:** `version` is a **read-only, server-stamped** field on the Skill object. The platform assigns it on each `create_skill` (v3: `skills_create`) / `update_skill` (v3: `skills_update`) call (visible in the Skill's history in the Studio). You cannot set `version` via the API — do not ask the user "is this a major/minor/patch change?" and do not include `version` in update payloads.

> **Template placeholders:** The primary way Skills get consumed is by referencing them inside any prompt template or agent instruction. Both `{{skill.<display_name>}}` (canonical) and `{{snippet.<display_name>}}` (backward-compatible alias) resolve at render time — the placeholder is replaced with the Skill's `instructions`. The `snippet.` form is retained for backward compatibility with entities originally created as Prompt Snippets. Prefer `{{skill.<display_name>}}` in new authoring.

## Resources

- **Authoring guide** (display name, description, tags, project scoping, path): See [resources/authoring-guide.md](resources/authoring-guide.md)
- **Governance** (consumption patterns, ownership, lifecycle): See [resources/governance-guide.md](resources/governance-guide.md)
- **Known caveats** (template-reference scrubbing on delete, prose-negation anti-pattern): See [resources/known-caveats.md](resources/known-caveats.md)

## Prerequisites

- An orq.ai MCP server is connected, legacy or v3 (run the `orq-quickstart` skill to verify).
- `ORQ_API_KEY` is set.
- The user knows which **project** the Skill belongs to (list them with `search_entities` (v3: `projects_list`) and `type: "project"` (legacy) if not).
- **Preflight: confirm the Skills API is available.** Try `list_skills` (v3: `skills_list`) once at session start. If the tool is unknown OR returns "method not found" against `/v2/skills`, the workspace's backend doesn't expose the new entity yet. Two options:
  1. Tell the user and fall back to managing the entity under its legacy name (Prompt Snippet via `/v2/prompts/snippets`).
  2. Ask the user whether to proceed anyway against any partial endpoints they have.

---

## Workflow

Pick the phase that matches the user's intent. Most sessions are a single phase; the **delete** phase always pairs with a reference scan.

### Phase 1: List / audit

Use when the user wants visibility into existing Skills.

1. Call `list_skills` (v3: `skills_list`) and **paginate to completion** (see Pagination & Filtering above). Default `limit=200` to minimize round-trips.
2. **Apply user filters client-side** — legacy `list_skills` does not accept `project_id` / `tags` / `q` / `display_name` filters. On v3, pass `project_id` or `search` to `skills_list` instead and filter only tags client-side; a `project_id` result also includes the workspace-level Skills shared with that project. Examples:
   - "Skills in the `cs` project" → filter `project_id == <cs-project-id>` (resolve project key → id first if needed: `search_entities` (v3: `projects_list`), legacy with `type: "project"`).
   - "Skills tagged `policy`" → filter `"policy" in s.tags`.
   - "Skills whose name contains `refund`" → substring match on `display_name`.
3. Present a scannable table:
   ```
   Skills (12)
     - customer_support_tone (cs, [tone, voice], path: cs/style)
     - extract_receipt_fields (finance, [extraction], path: Default/Skills)
     - refund_policy (workspace-wide, [policy, cs, retired], path: Default/Skills)
     ...
   ```
4. For each Skill, surface: `display_name`, project (or "workspace-wide"), `tags`, `path`. **Reference counts are expensive** — they require text-searching prompts/agent instructions for `{{skill.<display_name>}}` / `{{snippet.<display_name>}}`. Compute them lazily on user request, not for every row. (See Phase 5 for the reference-scan pattern.)

### Phase 2: Get / inspect

Use before any update or delete, and whenever the user asks "what does Skill X do?"

1. Call `get_skill(skill_id=...)` (v3: `skills_get`, same `skill_id`).
2. Display: `display_name`, `description`, `tags`, `project_id` (or "workspace-wide"), `path`, `version`, `instructions` (truncated). Mention how it's likely consumed: `{{skill.<display_name>}}` (or `{{snippet.<display_name>}}`) inside prompts or agent instructions.
3. If the user asks "where is this used?", run a reference scan (see Phase 5 step 1).

### Phase 3: Create

Use when the user wants a new Skill.

1. **Gather inputs** via `AskUserQuestion`:
   - **`display_name`** — short, descriptive, regex `^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*$` (must start with a letter; underscores only — no hyphens or dots), ≤255 chars on the platform. This repo's recommended convention is snake_case ≤50 chars (recommend rather than enforce). See [authoring-guide](resources/authoring-guide.md).
   - **`description`** — one sentence describing *when to apply the Skill*. Used by humans (Studio picker); not a runtime trigger.
   - **`tags`** — at least one functional tag; reuse existing tags where possible (paginate `list_skills` (v3: `skills_list`) first).
   - **`project_id`** — the target project's id, OR omit for workspace-wide. Default to **project-scoped**; confirm before going workspace-wide. If the user gives a project key, resolve it to an id via `search_entities` (v3: `projects_list`), legacy with `type: "project"`. `search_directories` (v3: `finder_list_directories`) needs that id already: use it only to list the project's paths.
   - **`path`** — finder location for the Skill, e.g. `Default/Skills` or `policies/refunds`. Default to the project's standard Skill folder.
   - **`instructions`** — the actual content that will be inlined wherever the Skill is referenced. Keep it focused on one capability.
2. **Validate** before submitting:
   - Description starts with "Use when…" or describes a trigger condition.
   - `instructions` does NOT rely on `+NEVER+` / "always refuse" prose for hard guardrails — link the user to [known-caveats](resources/known-caveats.md) and recommend an MCP tool gate instead.
3. Call `create_skill` (v3: `skills_create`) with the validated payload (same fields on both).
   - **Error: `AlreadyExists`** — the `display_name` is already taken in the workspace. Show the conflicting Skill (paginate `list_skills` (v3: `skills_list`), find by `display_name`; with legacy next to `orq mcp` use `list_skills`, since `skills_list` sees only the CLI key's project) and offer either a renamed create or an `update_skill` (v3: `skills_update`) against the existing one.
   - **Error: project / path validation failure** — the API will return a `CodeInvalidArgument`. Re-ask for `project_id` / `path` and retry.
4. Echo back the new Skill's `id`, `path`, and a one-line summary. Tell the user how to consume it: `{{skill.<display_name>}}` inside any prompt template or agent instruction (or the backward-compat `{{snippet.<display_name>}}`).

### Phase 4: Update

Use when the user wants to edit an existing Skill.

1. **Always `get_skill` (v3: `skills_get`) first.** Show the current state and confirm the diff the user is about to apply.
2. **Patch fields explicitly.** Only send the fields being changed (`update_skill` (v3: `skills_update`) is a patch — don't echo back unchanged tags or `instructions`).
3. **`display_name` rename — DANGER.** The `display_name` IS the lookup key for `{{skill.<display_name>}}` and `{{snippet.<display_name>}}`. Renaming it silently breaks every prompt or agent instruction that references the old name. Before sending a rename, run the reference scan from Phase 5 step 1 and warn the user. Offer to update the references in the same session.
4. **Soft-retire pattern** — adding a `retired` tag via `update_skill` (v3: `skills_update`) is the recommended first step before deletion. It's visible in the Studio, reversible, and leaves a clear signal for audits. Reserve `delete_skill` (v3: `skills_delete`) for actual cleanup after the Skill has been confirmed unused.
5. **`instructions` changes:** if the user is rewriting the body, run a clarity pass first — reuse `orq-improve-agent`'s heuristics (clarity, structure, no soft-constraint anti-patterns) but adapt; Skill `instructions` are typically shorter and capability-scoped, not full system prompts.
6. **Verify** by calling `get_skill` (v3: `skills_get`) post-update and confirming the change landed.

### Phase 5: Delete (with reference scan)

Use when the user wants to permanently retire a Skill. **`delete_skill` (v3: `skills_delete`) is irreversible** and does not scrub `{{skill.<display_name>}}` / `{{snippet.<display_name>}}` references elsewhere — those references silently fail to resolve after delete. Always offer tagging the Skill with `retired` first (Phase 4 step 4) and only proceed to delete when the user is sure.

1. **Reference scan.** Find places that may reference the Skill by its `display_name`:
   - **With legacy next to `orq mcp`, run the whole scan with the legacy tools** (`search_entities`, `list_skills`, `get_skill`, `get_agent`, `get_deployment`), not v3-first: the `orq mcp` reads see only the CLI key's project and a short list raises no error. Prompt bodies have no legacy tool: if `prompts_retrieve` cannot read one, the scan is partial.
   - Enumerate candidates exactly as in the [known-caveats.md](resources/known-caveats.md) `delete_skill` workaround: `search_entities` (v3: `finder_search_entities`) once per `type` (`prompt`, `deployment`, `agent`), each paged to completion, plus every sibling Skill from a paginated `list_skills` (v3: `skills_list`). An unpaged `search_entities` call stops at 50 results per type, and a partial scan can wrongly clear a Skill for delete. On `orq mcp` without legacy, which has no `finder_search_entities`: page `prompts_list`, `deployments_list` and `agents_list` to completion instead.
   - `search_entities` only matches **metadata** (`display_name`, `key`, `description`), not body text, so it cannot find `{{skill.X}}` / `{{snippet.X}}` references inside instructions. Fetch every candidate's full body and grep it yourself.
   - For each candidate, fetch its full body (`get_deployment` (v3: `deployments_retrieve`; on `orq mcp` without legacy: `deployments_get_config` with `key`) for deployments; `get_agent` (v3: `agents_retrieve` with `agent_key`) for agents; `get_skill` (v3: `skills_get`) for sibling Skills' `instructions`; `orq prompts retrieve <id>` (v3: `prompts_retrieve` with `id`) for prompts, since `search_entities` returns metadata only) and grep the body for both `{{skill.<display_name>}}` and `{{snippet.<display_name>}}` (case-sensitive — match the Skill's exact `display_name`).
   - **On `orq mcp` without legacy the scan is partial and never counts as comprehensive.** `deployments_get_config` returns one resolved variant per deployment, not every variant, and the list tools and `deployments_get_config` see only the project of the CLI's key. Tell the user which parts were not scanned (other variants, other projects) and default to option (a), the `retired` tag.
   - Note: this scan can be expensive in large workspaces. Cache results within the session.
   - If the user has a faster way to grep their workspace (e.g., a synced repo of prompts), prefer that.
2. **Warn and confirm.** Show the user:
   - The Skill's `display_name`, `id`, project scope, and tags (including any `retired` tag).
   - The list of references found (or "no references found in scanned entities — but the scan only covers prompts/agents/Skills surfaced via `search_entities`; manual checks may be needed").
   - **The two-option choice:** *"(a) Tag as `retired` now and revisit in N days (reversible), or (b) hard-delete and accept that any reference I missed will silently fail to render?"* Default to (a) when the scan found references; default to (b) only when the scan was comprehensive AND empty AND the user has confirmed. A scan run on `orq mcp` without legacy is not comprehensive.
3. **If the user picks delete:** call `delete_skill(skill_id=...)` (v3: `skills_delete`, same `skill_id`). Confirm the API success.
4. **Report.** Summarize: Skill deleted (or disabled); references that the user should manually check or update; recommended follow-up if any.

See [resources/known-caveats.md](resources/known-caveats.md) for the full caveat context.

---

## Done When

- The user's intent (list / get / create / update / retire / delete) is fully resolved.
- Any `delete_skill` (v3: `skills_delete`) was preceded by a reference scan AND an explicit choice to delete-rather-than-disable.
- `display_name` renames are gated behind a reference scan and the user understands the breakage risk.
- `instructions` changes were sanity-checked for clarity and for prose-negation anti-patterns before save.
- New or updated Skills have a non-empty `description`, at least one tag, an explicit project scope, and a sensible `path`.
- The user has a clear pointer to how the Skill is (or will be) consumed: `{{skill.<display_name>}}` (or `{{snippet.<display_name>}}`) inside prompts or agent instructions.

## Open in orq.ai

- **Skills index:** [my.orq.ai](https://my.orq.ai/) → Skills
- **Studio:** [my.orq.ai](https://my.orq.ai/) → Studio (Skills appear in the snippet/skill picker when authoring prompts and agents)

When this skill conflicts with live API responses or docs.orq.ai, trust the API.

**orq tool broken, confusing or missing something?** After the task, offer to report it with the `submit_feedback` (v3: `feedback_submit`) MCP tool: [`report-a-problem.md`](../orq-shared/resources/report-a-problem.md).
