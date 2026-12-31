# orq.ai API Reference for Experiments

MCP tools and HTTP API endpoints used by the orq-run-experiment skill.

> **Official documentation:** [Run Experiments via the API](https://docs.orq.ai/docs/experiments/api#run-experiments-via-the-api)

## Contents
- MCP tools
- Experiments API (v3): create, configure, run and read experiments with `orq experiments`
- HTTP API fallback (evaluators, agents, tools, memory, knowledge)

## MCP Tools

Use the orq MCP server as the primary interface: legacy (`https://my.orq.ai/v2/mcp`) or v3 (hosted, or `orq mcp`). For operations not yet available via MCP, use the HTTP API as fallback.

Which one is connected, argument differences and the fallback for the v3 tools `orq mcp` lacks: [mcp-versions.md](../../orq-shared/resources/mcp-versions.md).

| Legacy tool | v3 tool | Purpose |
|------|------|---------|
| `create_llm_eval` | `evals_create` (`body.type: "llm_eval"`) | Create an LLM evaluator |
| `create_python_eval` | `evals_create` (`body.type: "python_eval"`) | Create a Python evaluator for code-based checks |
| `get_llm_eval` / `get_python_eval` | `evals_get` (`id` only, no key) | Retrieve an evaluator by ID |
| `list_traces` | `traces_search` (`from` and `to` required) | List and filter traces for error analysis |
| `list_spans` | `traces_list_spans` | List spans within a trace |
| `get_span` | `traces_get_span` (`trace_id` and `span_id`) | Get detailed span information |
| `get_agent` | `agents_retrieve` (`agent_key`) | Get agent configuration and details |
| `create_agent` | `agents_create` | Create a new agent |
| `create_experiment` | `experiments_create`, `experiments_create_task`, `experiments_create_eval`, `experiments_execute_run` | Create and run an experiment |
| `list_experiment_runs` | `experiments_list_runs` (`experiment_id`) | List experiment runs |
| `get_experiment_run` | `experiments_get_run`, then `experiments_query_run` for rows | Get experiment run details |
| `list_models` | `models_list_by_type` (hosted v3 only; on `orq mcp` without legacy: `models_list`) | List available models (including embedding models) |
| `get_analytics_overview` | `get_analytics_overview` (hosted v3 only; on `orq mcp` without legacy: `reporting_query`) | Quick health check — error rate, request volume before experiments |
| `query_analytics` | `analytics_query` (hosted v3 only; on `orq mcp` without legacy: `reporting_query`) | Drill-down analytics — correlate experiment results with production metrics |

## Experiments API (v3)

Create, run, re-run and compare experiments with `orq experiments`: see [experiments-api.md](../../orq-shared/resources/experiments-api.md).

## HTTP API Fallback

For operations not yet in MCP.

### Evaluators

```bash
# List evaluators (paginate with starting_after=<last _id> while has_more is true; `after=` is ignored)
curl -s "https://api.orq.ai/v2/evaluators?limit=50" \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" | jq

# Get evaluator details
curl -s https://api.orq.ai/v2/evaluators/<ID> \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" | jq

# Invoke an evaluator
curl -s https://api.orq.ai/v3/evaluators/<ID>/invoke \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"output": "LLM output", "query": "Original input", "reference": "Expected answer"}' | jq
```

### Agents

```bash
# List agents
curl -s https://api.orq.ai/v2/agents \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" | jq

# Invoke an agent (for generating test traces)
orq responses create --model "agent/<AGENT_KEY>" --input "Test input" -o json

# Continue with the response id
orq responses create --model "agent/<AGENT_KEY>" --input "Step 2" \
  --previous-response-id "<response_id>" -o json
```

### Tools

```bash
# List tools
curl -s https://api.orq.ai/v2/tools \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" | jq

# Get tool details
curl -s https://api.orq.ai/v2/tools/<ID> \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" | jq

# Create a tool
curl -s https://api.orq.ai/v2/tools \
  -X POST \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"key": "get-weather", "description": "Get weather", "type": "function", "function": {"name": "get_weather", "parameters": {"type": "object", "properties": {"city": {"type": "string"}}}}}' | jq
```

### Memory Stores

```bash
# List memory stores
curl -s https://api.orq.ai/v2/memory-stores \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" | jq

# Create a memory store (key, description, path, embedding_config required)
curl -s https://api.orq.ai/v2/memory-stores \
  -X POST \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"key": "conversation-memory", "description": "Stores conversation context", "path": "Default/agents", "embedding_config": {"model": "openai/text-embedding-3-small"}}' | jq

# Create a memory (sub-resource of memory store)
curl -s https://api.orq.ai/v2/memory-stores/<STORE_KEY>/memories \
  -X POST \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"entity_id": "user_123"}' | jq

# List memories in a store
curl -s https://api.orq.ai/v2/memory-stores/<STORE_KEY>/memories \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" | jq
```

### Knowledge Bases

```bash
# List knowledge bases
curl -s https://api.orq.ai/v2/knowledge \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" | jq

# Get knowledge base details
curl -s https://api.orq.ai/v2/knowledge/<ID> \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" | jq

# Create a knowledge base
curl -s https://api.orq.ai/v2/knowledge \
  -X POST \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"key": "product-docs", "type": "internal", "path": "Default/knowledge", "embedding_model": "openai/text-embedding-3-small"}' | jq

# Search a knowledge base (retrieval-only evaluation)
curl -s https://api.orq.ai/v2/knowledge/<ID>/search \
  -X POST \
  -H "Authorization: Bearer $ORQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query": "How do I reset my password?", "top_k": 10, "threshold": 0.8}' | jq
```
