---
name: orq-shared
description: >
  Reference bundle shared by the other orq skills — the verified `orq` CLI trace
  query contract, the run-key preflight that resolves an agent or deployment
  key before any call, the Studio route table for linking to an entity, and the
  rubrics an agent is built, reviewed and improved against. Read the file
  another skill points you at; do not invoke this skill on its own. Use when a
  skill tells you to read
  `../orq-shared/resources/<file>.md`, or when you need the CLI trace filter,
  projection, and write-path rules verbatim. Do NOT use to run CLI commands (use
  orq-cli), to analyze traces (use orq-analyze-traces), or to fix an agent (use
  orq-improve-agent).
allowed-tools: Read, Grep, Glob
---

# orq Shared Reference

This skill holds no procedure. It exists so the references several other skills
depend on ship with them.

Skills install as sibling directories, so a link to
`../orq-shared/resources/<file>.md` resolves after `npx skills add`, after a
plugin install, and in a repo checkout. A link out of the skill tree
(`../../docs/...`) resolves only in a checkout — every other install copies the
skill folder and nothing else.

## Contents

| File | What it holds | Skills that require it |
|------|---------------|------------------------|
| [`resources/trace-queries.md`](resources/trace-queries.md) | The verified `orq` CLI trace contract: runtime field resolution, the layered read, invocation details that fail loudly or silently, projections, where config knobs live, the full `orq reporting query` metrics contract (§5), and what does not work. | `orq-analyze-traces`, `orq-cli`, `orq-improve-agent`, `orq-recommend-evaluators`, `orq-review-agent` |
| [`resources/run-key-preflight.md`](resources/run-key-preflight.md) | Resolving and verifying the run key before invoking or sweeping, the `ORQ_API_KEY` export pattern, the MCP-vs-run-key caveat, and HTTP 000. | `evaluatorq`, `orq-analyze-traces`, `orq-improve-agent`, `orq-invoke-deployment`, `orq-recommend-evaluators`, `orq-red-team`, `orq-review-agent`, `orq-run-experiment`, `orq-simulate-agent` |
| [`resources/doc-resolution.md`](resources/doc-resolution.md) | The lookup order when a platform detail is needed: live queries, then the documentation MCP, then docs.orq.ai, then the skill file — and which source wins on a conflict. | `orq-analyze-traces`, `orq-build-agent`, `orq-build-evaluator`, `orq-generate-synthetic-dataset`, `orq-improve-agent`, `orq-recommend-evaluators`, `orq-review-agent`, `orq-run-experiment` |
| [`resources/config-context.md`](resources/config-context.md) | The list of mechanical facts to read about an agent before judging it: terminal states, declared config with referenced entities resolved, observed behaviour, and the `unobservable` rule. | `orq-analyze-traces` (Phase 0), `orq-review-agent` (run health) |
| [`resources/prompting-guidelines.md`](resources/prompting-guidelines.md) | The 11 prompting guidelines an agent's `instructions` are checked against, and the evidence-backed vs best-practice labelling rule. | `orq-improve-agent` (rewrite), `orq-review-agent` (instructions check) | <!-- requires: orq-improve-agent -->
| [`resources/model-slugs.md`](resources/model-slugs.md) | Which catalogue field names a model (`id`, `refId`, `model_id`) and the four-step rule for resolving an agent's model id to one row. | `orq-cli`, `orq-evaluator-alignment`, `orq-recommend-evaluators`, `orq-review-agent` |
| [`resources/studio-routes.md`](resources/studio-routes.md) | The Studio URL for each entity the CLI can list (agents, datasets, deployments, experiments and more), which CLI field holds the id, the list pages for API keys, management keys and provider keys (BYOK), and the provider page. | `orq-admin`, `orq-link`, `orq-provider-credentials` | <!-- requires: orq-admin -->
| [`resources/tool-description-guide.md`](resources/tool-description-guide.md) | The 5 rules of tool descriptions, a template, common mistakes and a pre-deploy checklist. | `orq-build-agent` (writing tools), `orq-review-agent` (tools check) | <!-- requires: orq-build-agent -->
| [`resources/report-a-problem.md`](resources/report-a-problem.md) | When and how to send a bug, feature request or confusing behaviour to orq.ai with the `submit_feedback` (v3: `feedback_submit`) MCP tool, with an example. | Every skill that uses the orq MCP tools |
| [`resources/mcp-versions.md`](resources/mcp-versions.md) | The two orq MCP servers (legacy and v3): how to tell from the offered tool names which one a session has, the mapping of all 53 legacy tools to their v3 names with the argument differences, what `orq mcp` lacks and the fallback for each, and the calls that became several. | Every skill that uses the orq MCP tools |

`resources/trace-queries.md` also holds the `orq agents update` write path with its parameter bounds. <!-- requires: managed_agents.agents -->
`resources/run-key-preflight.md` also checks that an agent key exists in the run key's project. <!-- requires: managed_agents.agents -->
`resources/run-key-preflight.md` also checks that a deployment key exists and has a published version. <!-- requires: managed_agents.deployments -->

## Rules for editing these files

- Correct a rule here once. A skill that restates a rule instead of linking it
  will drift; keep the restatements in skills down to the fallback minimum each
  one already declares.
- `resources/trace-queries.md` requires every capability claim to carry the
  command that produced it. Honour that when adding one, or mark it `untested`.
- The canonical source for CLI behaviour outside these two files is
  [`orq-cli`](../orq-cli/SKILL.md). Fix a CLI rule there first, then mirror only
  what a trace query actually needs. <!-- requires: orq-cli -->
