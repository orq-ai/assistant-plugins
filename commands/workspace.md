---
name: workspace
description: Show a workspace overview — agents, deployments, prompts, datasets, experiments, projects, and knowledge bases
argument-hint: [section]
allowed-tools: AskUserQuestion, mcp__orq-workspace__search_entities, mcp__orq-workspace__get_analytics_overview, mcp__orq-workspace__finder_search_entities, mcp__orq-workspace__agents_list, mcp__orq-workspace__deployments_list, mcp__orq-workspace__prompts_list, mcp__orq-workspace__datasets_list, mcp__orq-workspace__experiments_list, mcp__orq-workspace__projects_list, mcp__orq-workspace__knowledge_bases_list, mcp__orq-workspace__evals_list, mcp__orq-workspace__evals_all, mcp__orq-workspace__reporting_query
---

# Workspace

Show a quick overview of the user's orq.ai workspace — agents, deployments, prompts, datasets, experiments, projects, and knowledge bases. Optionally filter to a specific section.

## Instructions

**Legacy or v3 MCP?** `get_agent` (v3: `agents_retrieve`): call the name the session offers, whatever the server is called; with both, v3 first, legacy for what v3 lacks. `orq mcp` is v3 without `finder_search_entities`. Detection and arguments: `skills/orq-shared/resources/mcp-versions.md`.

### 1. Parse arguments

`$ARGUMENTS` is optional. If provided, it narrows the output to a specific section:
- `agents` — show only agents
- `deployments` — show only deployments
- `prompts` — show only prompts
- `datasets` — show only datasets
- `experiments` — show only experiments
- `projects` — show only projects
- `knowledge` — show only knowledge bases
- `evaluator` — show only evaluators

If empty, show all sections.

### 2. Fetch data

Use the `search_entities` (v3: `finder_search_entities`, same `type`) MCP tool and `get_analytics_overview` (same name on hosted v3) MCP tool to fetch data. Run all applicable calls in parallel.

- **Analytics overview:** `get_analytics_overview` — fetches request volume, cost, error rate for the summary line
- **Agents:** `search_entities` with `type: "agent"`
- **Deployments:** `search_entities` with `type: "deployment"`
- **Prompts:** `search_entities` with `type: "prompt"`
- **Datasets:** `search_entities` with `type: "dataset"`
- **Experiments:** `search_entities` with `type: "experiment"`
- **Projects:** `search_entities` with `type: "project"`
- **Knowledge:** `search_entities` with `type: "knowledge"`
- **Evaluator:** `search_entities` with `type: "evaluator"`

On `orq mcp` without legacy, which has neither tool, call the list tool of each type instead: `agents_list`, `deployments_list`, `prompts_list`, `datasets_list`, `experiments_list`, `projects_list`, `knowledge_bases_list`, `evals_list` (named `evals_all` on hosted v3 and older CLIs). These lists are paged (some return 10 rows by default): pass `limit: 50` and page with `starting_after` while `has_more` is true, and show a count as `N+` if you stop early. Never present a page size as a total. For the summary line use `reporting_query` with `mode: "scalar"`, `from`, `to` and one `metric` per call: `genai.requests`, `genai.cost`, `genai.error_rate`.

`orq mcp` reads only the projects the CLI's key can reach: retry an empty or unexpectedly short result on the legacy tool if connected, else say the result covers only those projects.

Fetch only the sections needed based on arguments. Always fetch analytics overview regardless of section filter.

### 3. Display the overview

Present a clean summary using native markdown formatting (bold, headers, horizontal rules) — **not** inside a code block. This renders well in Claude Code's monospace terminal.

Output the overview in this format:

```markdown
# Orq.ai Workspace — Overview

**3** agents · **5** deployments · **8** prompts · **2** datasets · **1** experiment · **2** projects · **2** knowledge bases

**Last 24h:** 12,450 requests · $8.42 cost · 0.03% error rate

Manage your workspace at **[Workspace → my.orq.ai](https://my.orq.ai/)**.

---
### Projects (2)

- **customer-support** — 3 agents, 5 prompts
- **internal-tools** — 1 agent, 2 prompts

### Agents (3)

- **customer-support-bot** — gpt-5-mini · 2 tools · 1 KB
- **onboarding-agent** — claude-sonnet · 3 tools
- **internal-qa** — gpt-4.1-mini

### Deployments (5)

- **summarizer** v2.1 — active
- **classifier** v1.0 — active
- ... and 3 more

### Prompts (8)

- **support-response** — 4 versions, latest: v4
- **extract-entities** — 2 versions, latest: v2
- ... and 6 more

### Datasets (2)

- **eval-customer-queries** — 150 datapoints
- **edge-cases** — 42 datapoints

### Experiments (1)

- **prompt-comparison-mar** — completed · 3 evaluators


### Knowledge Bases (2)

- **product-docs** — 120 documents
- **faq-database** — 45 documents


### Evaluators (2)

- **coherence** — active
- **toxicity** — active
```

#### Formatting rules

- **Summary line** — a single line at the top with bold counts separated by ` · `, showing all section totals at a glance.
- **`---` separator** — a horizontal rule after the summary line to visually separate the overview from the detail sections.
- **`### Section (N)` headers** — each section gets a level-3 heading with its item count.
- **Bold item names** — use `**name**` to visually anchor each list entry.
- **`·` delimiters for metadata** — use ` · ` (middle dot) to separate secondary attributes within a list item (e.g., model · tools · size). Use ` — ` (em dash) to separate the name from its metadata.
- **No code block wrapper** — output raw markdown so bold, headers, and rules render natively.
- Adapt the fields based on what the API actually returns. Show the most useful attributes: name, model, version count, status, size. Keep it scannable.
- If a section is empty, show the header with `(none)` below it instead of omitting the section.
- Cap each section at 10 items. If there are more, show the count and say "... and N more".

### 4. Error handling

- **Auth errors** — "Authentication failed. Check that your `ORQ_API_KEY` is valid."
- **MCP errors** — "Could not reach the orq.ai MCP server. Make sure it's configured: `claude mcp add --transport http orq-workspace https://my.orq.ai/v2/mcp --header 'Authorization: Bearer ${ORQ_API_KEY}'`"
- **Partial failure** — If some calls fail but others succeed, show what you have and note which sections failed.
