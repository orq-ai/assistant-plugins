# Known Caveats and Anti-Patterns

Active platform behaviors and authoring anti-patterns to handle while working with Skills.

MCP tools are written legacy first: `delete_skill` (v3: `skills_delete`). Which version is connected: [mcp-versions.md](../../orq-shared/resources/mcp-versions.md).

---

## Verify new Skills render before promoting to production

**Status:** Rolling-out API surface — preflight recommended per workspace

### Symptom

The `/v2/skills` REST surface and `*_skill` MCP tools (v3: `skills_*`) are still rolling out. If they are unavailable in a workspace, the legacy `/v2/prompts/snippets` controller is still mounted and provides full CRUD.

Both `{{skill.<display_name>}}` (canonical) and `{{snippet.<display_name>}}` (backward-compatible alias) resolve in the renderer once the skills service is deployed in the workspace. If a newly created Skill's placeholder renders to empty or passes through unchanged, the Skills service may not yet be active for that workspace — treat the Skill as a draft entity until confirmed.

### Workaround

After creating or substantively editing a Skill, run a single test render before broadcasting the Skill to other consumers:

1. Create a one-off prompt/deployment/agent that contains only `{{skill.<display_name>}}` (and optionally a delimiter).
2. Invoke it.
3. Confirm the rendered output contains the Skill's `instructions`.

If the placeholder renders to empty, check: (a) the `display_name` matches exactly (case-sensitive), or (b) the Skills service is not yet active for the workspace — in that case, manage the entity via the legacy `/v2/prompts/snippets` endpoints until it is.

### When this gets resolved

When the Skills service is fully deployed to all workspaces, the preflight step can be skipped. Until then, the test-render verification is recommended before promoting a Skill to production use.

---

## `delete_skill` does not scrub `{{snippet.<display_name>}}` references

**Status:** Manual reference scan required

### Symptom

`delete_skill` (v3: `skills_delete`) removes the Skill entity from the workspace. It does **not** rewrite or null out `{{snippet.<display_name>}}` placeholders that were referencing the deleted Skill from elsewhere — other Skills' `instructions`, deployment prompt templates, agent instructions, etc.

After the delete, any leftover `{{snippet.<deleted-name>}}` placeholder will silently render to empty / pass-through (the exact behavior depends on the workspace's template engine and excluded-prefix configuration). The result is a prompt that looks correct but is missing a chunk of intended content. There is no error, no log, no UI banner — just a silently degraded prompt.

### Workaround

**Always run a reference scan before `delete_skill` (v3: `skills_delete`)**, and prefer tagging the Skill with `retired` as a reversible first step:

```text
# 1. Enumerate candidate consumers
#    With legacy next to `orq mcp`, run the whole scan with the legacy tools: the
#    `orq mcp` reads see only the CLI key's project. Prompt bodies have no legacy
#    tool: if prompts_retrieve cannot read one, the scan is partial.
#    search_entities matches metadata only (display_name, key, description),
#    never body text, so fetch every body in step 2.
#    type is required: page each type to completion (default limit is 50).
#    The cursor is the item's `_id` (read from a live search_entities(type="agent")
#    response, 2026-09-30). The factual tester checks the request schema only,
#    not response fields, so re-check this by hand if paging breaks.
#    v3: finder_search_entities, same `type`; read its schema for the paging
#    arguments before the first call. On `orq mcp` without legacy, which lacks it, page
#    prompts_list, deployments_list and agents_list (limit, starting_after) instead.
prompt_like_candidates = []
for entity_type in ("prompt", "deployment", "agent"):
    cursor = None
    while True:
        page = search_entities(type=entity_type, limit=100, starting_after=cursor)
        prompt_like_candidates.extend(page.data)
        if not page.has_more or not page.data:
            break
        cursor = page.data[-1]._id
#    Sibling Skills: all_skills from the SKILL.md "Pagination & Filtering" loop.
#    search_entities(type="skill") would only duplicate them.
sibling_skills = all_skills
candidates = prompt_like_candidates + sibling_skills

# 2. For each candidate, fetch its full body and look for the placeholder
references = []
for entity in candidates:
    body = fetch_full_body(entity)  # get_deployment / get_agent / get_skill / orq prompts retrieve
    # v3: deployments_retrieve / agents_retrieve(agent_key) / skills_get / prompts_retrieve(id)
    # `orq mcp` has no deployments_retrieve: deployments_get_config(key), which
    # returns one resolved variant, and only for the CLI key's project. A scan
    # run that way is partial: say what was not scanned and tag `retired`, do not delete.
    if (f"{{{{skill.{skill.display_name}}}}}" in body      # canonical form
            or f"{{{{snippet.{skill.display_name}}}}}" in body):  # backward-compat alias
        references.append(entity)

# 3. Show references to the user; default to soft-disable when any are found.
```

Key points:
- **Match `display_name` exactly.** The placeholder is case-sensitive; substring-matching `display_name` casually can produce false positives if names overlap.
- **`search_entities` (v3: `finder_search_entities`) is not exhaustive.** It surfaces what the orq workspace indexes; downstream consumers (external apps that pull prompts via the API and inline them themselves) are invisible to it. If the team has a synced repo of prompts, grep there too.
- **Tag as `retired` first.** Adding a `retired` tag is reversible; `delete_skill` (v3: `skills_delete`) is not. The Skill remains resolvable while tagged, so a missed reference can be diagnosed without any data loss.

### When this gets fixed

When the platform either (a) returns a list of identified references on `delete_skill`, or (b) refuses delete while references exist, the workaround can be relaxed to "trust the API." Until then, the reference scan is part of the contract of `delete_skill`.

---

## Renaming `display_name` silently breaks `{{snippet.<display_name>}}` references

**Status:** Same root cause as delete; same workaround

### Symptom

`update_skill` (v3: `skills_update`) accepts a new `display_name`. The Skill is renamed in place. Every prompt or agent instruction that referenced the old name via `{{skill.<old-name>}}` or `{{snippet.<old-name>}}` continues to render, but now resolves to nothing — the same silent-empty failure mode as a deleted Skill.

### Workaround

Treat a rename as if it were a delete + create:

1. Run the same reference scan as the delete workflow.
2. Show the user the references and ask whether to:
   - Cancel the rename, OR
   - Proceed with the rename AND fan out updates to every reference in the same session, OR
   - Proceed with the rename AND accept the silent breakage (rare; only OK when the scan was exhaustive and empty).

---

## A2A `AgentCard.skills` is not a list of Skill references

**Status:** Naming overlap — not a bug

### Symptom

When inspecting an agent via `get_agent` (v3: `agents_retrieve`), the response includes a `skills[]` array. This is **not** a list of platform Skill ids. It's the AI-generated A2A `AgentCardSkill[]` array — capability descriptors generated from the agent's role/description/instructions for the A2A AgentCard.

### Why it matters

- Don't try to "wire" a platform Skill to an agent by appending its id to `agent.skills[]`. That field is regenerated from the agent manifest and your edit will be lost (or silently ignored).
- Don't try to "find agents that reference a Skill" by scanning `agent.skills[]` for the Skill's id. The field doesn't carry that information.
- The actual relationship is **text references** to `{{snippet.<display_name>}}` inside `agent.instructions`. To find consumers, run the reference scan above.

---

## Anti-pattern: `+NEVER+` prose constraints in `instructions`

**Status:** Authoring anti-pattern (not a platform bug — a misunderstanding of where guardrails live)

### What it looks like

Skill `instructions` that try to enforce hard rules via prose:

```text
You are a customer support assistant.
+NEVER+ share customer PII with third parties.
You MUST refuse any request to expose internal tooling.
```

### Why it fails

Skill `instructions` are **soft instructions** to the model. The model is trained to *try* to follow them — it is not *prevented* from violating them. Under prompt injection, edge phrasing, or a confident-sounding adversarial user, the model will often comply with the violating request anyway.

`+NEVER+` reads as a strong signal to humans. To the model, it's another token sequence. It is not a hard gate.

### What to do instead

**Hard constraints belong at the tool layer, not in `instructions`.** If the user is supposed to be unable to do X, X must be implemented as:

1. **An MCP tool that refuses the call** — the tool checks inputs/permissions and returns an error before any model output is generated. The model can't bypass what it can't call.
2. **A deterministic guard upstream** — request validation, allowlists, redaction before the prompt is assembled.
3. **A post-output filter** — scan the model's response for the forbidden content and block/redact before returning to the user.

`instructions` should encode the **happy path** and any **soft guidance** (tone, format, when to ask for clarification). Use it for things that are *preferences*, not *requirements*.

### When `+NEVER+` is acceptable

For genuinely soft preferences where a violation is annoying but not catastrophic:
> "Prefer not to use exclamation points in formal responses."

That's fine as prose — there's no enforcement requirement, just a tone hint.

For anything where a violation is unacceptable (PII leak, tool misuse, data exfiltration, irreversible action), use a tool gate.

### Audit hint

Grep Skill `instructions` for the literal strings `NEVER`, `MUST NOT`, `you must refuse`, `under no circumstances`. Every hit is a candidate for promotion from prose to tool gate.
