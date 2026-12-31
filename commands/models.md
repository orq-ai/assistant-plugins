---
name: models
description: List available AI models and their capabilities
argument-hint: [search-term]
allowed-tools: AskUserQuestion, mcp__orq-workspace__list_models, mcp__orq-workspace__models_list_by_type, mcp__orq-workspace__models_list, mcp__orq-workspace__model_catalog_list
---

# Models

List the AI models available in the user's orq.ai workspace. Optionally filter by a search term.

## Instructions

**Legacy or v3 MCP?** `get_agent` (v3: `agents_retrieve`): call the name the session offers, whatever the server is called; with both, v3 first, legacy for what v3 lacks. `orq mcp` is v3 without `finder_search_entities`. Detection and arguments: `skills/orq-shared/resources/mcp-versions.md`.

### 1. Parse arguments

`$ARGUMENTS` is optional. If provided, use it as a search term to filter models (e.g., "gpt-4", "claude", "embedding", "anthropic").

The search should be case-insensitive and match against model name, provider, or capabilities.

If the search term matches a model type (e.g., "chat", "embedding", "image", "tts", "stt", "rerank", "ocr"), use it as the `modelType` parameter directly.

### 2. Fetch data

Use the `list_models` (v3: `models_list_by_type`) MCP tool to retrieve available models. **Important:** Always pass `modelType` (v3: `model_type`). Legacy accepts a call without it but then returns every model type.

- If a model type was identified from the search term, pass it as `modelType`.
- Otherwise, fetch the default types by calling `list_models` (v3: `models_list_by_type`) **three times in parallel** with: `modelType: "chat"`, `modelType: "completion"`, and `modelType: "embedding"`.
- On `orq mcp` without legacy, which has no `models_list_by_type`: keep the rows whose `model_type` matches from one of these. `models_list` takes no arguments and returns about 1 MB, more than some clients accept, so with a shell run `orq models list -o json -j "[?enabled].{refId: refId, model_type: model_type}"` instead. Without a shell call `models_list`, and if the client refuses the result, `model_catalog_list` with `endpoint` and `limit` (say then that it is the orq catalog, not what the workspace has enabled). `models_list` rows are under `result`; the slug to show and call is `refId` (`model_id` is a display alias shared across providers, see `skills/orq-shared/resources/model-slugs.md`).

### 3. Display models

Present a clean summary using native markdown formatting (bold, headers, horizontal rules) — **not** inside a code block. This renders well in Claude Code's monospace terminal.

Output the models in this format:

```markdown
# Orq.ai AI Router — Active Models

**12** chat · **3** embedding · **2** image

Models enabled in your workspace. Add providers or enable more models at **[AI Router → Models](https://my.orq.ai/)**.

---

### OpenAI (6)

- **gpt-5** — chat · 1M context
- **gpt-5-mini** — chat · 1M context
- **gpt-4.1** — chat · 1M context
- **text-embedding-3-large** — embedding · 3072 dims
- **text-embedding-3-small** — embedding · 1536 dims
- ... and 1 more

### Anthropic (3)

- **claude-sonnet-4-20250514** — chat · 200k context
- **claude-haiku-4-5-20251001** — chat · 200k context
- **claude-opus-4-1-20250805** — chat · 200k context

### Google (2)

- **gemini-2.5-pro** — chat · 1M context
- **gemini-2.5-flash** — chat · 1M context
```

If a **search term** was provided, filter and show only matching models:

```markdown
# Orq.ai AI Router — Active Models [search: "embed"]

**3** embedding

Models enabled in your workspace. Add providers or enable more models at **[AI Router → Models](https://my.orq.ai/)**.

---

### OpenAI (2)

- **text-embedding-3-large** — embedding · 3072 dims
- **text-embedding-3-small** — embedding · 1536 dims

### Google (1)

- **text-embedding-004** — embedding · 768 dims
```

#### Formatting rules

- **Summary line** — a single line at the top with bold counts separated by ` · `, showing totals per model type.
- **`---` separator** — a horizontal rule after the summary line to visually separate the overview from the detail sections.
- **`### Provider (N)` headers** — each provider gets a level-3 heading with its model count.
- **Bold model names** — use `**name**` to visually anchor each list entry.
- **`·` delimiters for metadata** — use ` · ` (middle dot) to separate secondary attributes within a list item (e.g., type · context window). Use ` — ` (em dash) to separate the name from its metadata.
- **No code block wrapper** — output raw markdown so bold, headers, and rules render natively.
- Adapt the fields based on what the API actually returns. Show the most useful attributes: model name, type, context window.
- If no models match the search term, say "No models found matching '<term>'. Try a broader search."
- Cap each provider at 10 models. If there are more, show the count and say "... and N more".

### 4. Error handling

- **Auth errors** — "Authentication failed. Check that your `ORQ_API_KEY` is valid."
- **MCP errors** — "Could not reach the orq.ai MCP server. Make sure it's configured: `claude mcp add --transport http orq-workspace https://my.orq.ai/v2/mcp --header 'Authorization: Bearer ${ORQ_API_KEY}'`"
