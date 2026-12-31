# Orq.ai Agent Skills

Agent Skills for the full **Build → Evaluate → Optimize** lifecycle of LLM pipelines on [orq.ai](https://orq.ai). 

**Skills** are multi-step workflows that require reasoning (e.g. build an agent, run an experiment); 

**Commands** are quick actions for immediate results (list traces, show analytics). 

Each skill encodes best practices from prompt engineering, agent design, evaluation methodology, and experimentation into repeatable workflows. From creating agents and writing prompts, through trace analysis and dataset generation, to running validated experiments and iterating on results. 

Built on the [Agent Skills](https://agentskills.io/home#adoption) standard format, so it works with any compatible agent (Claude Code, Cursor, Gemini CLI, and others).

## Setup

### Prerequisites

- An [orq.ai](https://orq.ai) account
- For CI, or an agent the orq CLI's `orq connect` does not support, an API key from [Settings → API Keys](https://my.orq.ai)

  ```bash
  export ORQ_API_KEY=your-key-here
  ```

  The Claude plugin does not use the key: you sign in to the `orq-workspace` MCP server with your orq.ai account (`/mcp` in Claude Code, **Connectors** in Cowork). For CI, add the server with a key instead; see [docs/install-claude-cowork.md](docs/install-claude-cowork.md). `orq connect` wires the server for Codex, Cursor and the other agents it supports the same way, with a sign-in and no key.

### Quick reference

| Tool | Recommended install |
|------|---------------------|
| Claude Code (CLI) | [Claude Code plugin](#claude-code-plugin) |
| Claude Cowork (Desktop) | [Claude Cowork install guide](docs/install-claude-cowork.md) |
| Cursor | [Cursor install guide](docs/install-cursor.md) |
| Codex | [Codex install](#codex) |
| Gemini CLI, Cline, Copilot, Windsurf | [Skills-only install (npx)](#skills-only-install) |
| Any [Agent Plugins 1.0.0](https://agent-plugins.org) client | [Agent Plugins install](#agent-plugins-100-clients) |
| Any MCP-capable client | [MCP-only install](#mcp-only-install) |

---

### Claude Code plugin

Use this if you want easy access to all components — skills, MCP tools, and trace hooks — in one install. Installed via the [orq-ai/assistant-plugins](https://github.com/orq-ai/assistant-plugins) marketplace.

```bash
# In Claude Code:
/plugin marketplace add orq-ai/assistant-plugins

# Install all 3 plugins
/plugin install orq-skills@orq-claude-plugin
/plugin install orq-mcp@orq-claude-plugin
/plugin install orq-trace@orq-claude-plugin
```

| Plugin | What it gives you |
|--------|-------------------|
| `orq-skills` | Skills, commands, and agents for the Build → Evaluate → Optimize lifecycle |
| `orq-mcp` | MCP server registration — Claude can call orq.ai APIs directly |
| `orq-trace` | OTLP tracing hooks that capture Claude Code sessions into orq.ai |

After installing `orq-mcp`, run `/mcp`, pick `orq-workspace` and sign in with your orq.ai account. `orq-trace` still asks for an API key when you enable it.

Verify with the onboarding skill: it checks the sign-in and proves the connection with a real workspace read. Ask:

```
Run the orq quickstart
```

---

### Codex

```bash
# Skills (writes to ~/.agents/skills/, which Codex scans by default)
npx skills add orq-ai/assistant-plugins --agent codex -g -y

# orq.ai MCP server with a key (writes [mcp_servers.orq-workspace] to ~/.codex/config.toml; needs ORQ_API_KEY)
codex mcp add orq-workspace \
  --url https://my.orq.ai/v2/mcp \
  --bearer-token-env-var ORQ_API_KEY
```

Without a key: `orq connect codex mcp` (from the [orq CLI](https://github.com/orq-ai/orq-cli)), then `codex mcp login orq-workspace`.

Restart Codex. Verify with `/mcp` (lists `orq-workspace`) or the prompt *"List my orq.ai agents"*.

Codex plugins don't support slash commands, so `/orq:*` shortcuts are Claude Code-only — in Codex, describe tasks in natural language to trigger skills.

---

### Skills-only install

Use this when you're on a non-Claude agent (Cursor, Gemini CLI, Cline, Copilot CLI, Codex, Windsurf, and [many others](https://www.npmjs.com/package/skills)), or when you only want the skills without MCP/trace hooks.

```bash
npx skills add orq-ai/assistant-plugins
```

Auto-detects your agent and writes skills to the correct location (e.g. `.claude/skills/`, `.cursor/rules/`). Run inside your project directory.

Agent-specific install guides:

- [Cursor plugin](docs/install-cursor.md)
- [Codex plugin](docs/install-codex.md)
- [Manual clone (Claude Code)](docs/install-manual.md)

---

### Agent Plugins 1.0.0 clients

The repo root is a portable [Agent Plugins 1.0.0](https://agent-plugins.org) plugin: `plugin.json` manifest, skills in `skills/`. Point any spec-conformant client at a clone of this repo:

```bash
git clone https://github.com/orq-ai/assistant-plugins.git
# then register the cloned directory as a plugin in your client
```

All `skills/*` skills are discovered per the spec.

> **MCP is not yet portable.** The repo ships no spec `mcp.json`: our server config declares `"type": "http"` and carries the API key in a header, neither of which 1.0.0 permits, so a conformant client loads skills only. Register the server separately via the [MCP-only install](#mcp-only-install). If your client reads the root `plugin.json` *and* you previously got MCP through the Claude Code or Codex plugin, expect to lose it on this path.

---

### MCP-only install

Use this when you want orq.ai MCP tools in a tool that isn't the Claude Code plugin (Claude Desktop, other MCP-capable clients, or manual Claude Code setup).

```bash
# Manual registration in Claude Code
claude mcp add --transport http orq-workspace https://my.orq.ai/v2/mcp \
  --header "Authorization: Bearer ${ORQ_API_KEY}"
```

For other clients, most accept a JSON block with `url` + `headers`:

```json
{
  "mcpServers": {
    "orq-workspace": {
      "type": "http",
      "url": "https://my.orq.ai/v2/mcp",
      "headers": { "Authorization": "Bearer ${ORQ_API_KEY}" }
    }
  }
}
```

The v3 orq MCP server in the orq CLI (`orq mcp`, tools named like `agents_retrieve`) works with the skills too, alone or next to this server: see [`orq mcp` in MANUAL_INSTALL.md](MANUAL_INSTALL.md#v3-server-from-the-orq-cli-orq-mcp). In Claude Code: `claude mcp add orq-cli -- orq mcp`.

---

### Manifest validation

```bash
tests/scripts/validate-plugin-manifests.sh
```

---

## Commands

Quick-action slash commands. Use `/orq:<command>` in Claude Code.

| Command | What It Does | Usage |
|---------|-------------|-------|
| **workspace** | Workspace overview — agents, deployments, prompts, datasets, experiments | `/orq:workspace [section]` |
| **traces** | Query and summarize traces with filters | `/orq:traces [--deployment name] [--status error] [--last 24h]` |
| **models** | List available AI models by provider | `/orq:models [search-term]` |
| **analytics** | Usage analytics — requests, cost, tokens, errors | `/orq:analytics [--last 24h] [--group-by model]` |
| **eq-dashboard** | Open the evaluatorq dashboard to browse local red-team, simulation and pairwise runs in the browser | `/orq:eq-dashboard [paths...] [--port 8080]` |

### Examples

```
/orq:workspace agents          # Show only agents
/orq:traces --status error --last 1h   # Recent errors
/orq:models gpt-4              # Search for GPT-4 variants
/orq:analytics --group-by deployment    # Cost per deployment
/orq:eq-dashboard               # Browse local evaluatorq runs
```

---

## Skills

Skills are triggered by describing what you need. Claude picks the right skill automatically.

<!-- BEGIN_SKILLS_TABLE -->
| Skill | What It Does | Documentation |
|-------|-------------|---------------|
| **orq-setup-observability** | Set up orq.ai observability for LLM applications — AI Router proxy, OpenTelemetry, tracing setup, and trace enrichment | [SKILL.md](skills/orq-setup-observability/SKILL.md) |
| **orq-instrumentation-health** | Audit the instrumentation of traces already in a workspace (model, tokens, cost, span tree, span types, session and user ids, sensitive data), per project and per agent | [SKILL.md](skills/orq-instrumentation-health/SKILL.md) |
| **orq-invoke-deployment** | Invoke orq.ai deployments, agents, and models via the Python SDK or HTTP API — pass prompt variables, stream responses, and generate integration code | [SKILL.md](skills/orq-invoke-deployment/SKILL.md) |
| **orq-build-agent** | Design, create, and configure an orq.ai Agent with tools, instructions, knowledge bases, and memory | [SKILL.md](skills/orq-build-agent/SKILL.md) |
| **orq-build-evaluator** | Create validated LLM-as-a-Judge evaluators following evaluation best practices | [SKILL.md](skills/orq-build-evaluator/SKILL.md) |
| **orq-recommend-evaluators** | Recommend the evaluators an agent is missing, from its traces or (with no traffic) its instructions and config, skip ones already attached, and create each only after approval | [SKILL.md](skills/orq-recommend-evaluators/SKILL.md) |
| **orq-review-agent** | Health-check an agent's setup without changing it, with or without traffic: instructions, tools, skill references, evaluators, model and run health checked against the suite's rubrics, with a suggestion per finding in one HTML report | [SKILL.md](skills/orq-review-agent/SKILL.md) |
| **orq-evaluator-alignment** | Align an existing LLM-judge (boolean, categorical, numeric) to human judgment — measure how often it changes its mind, group the least reliable cases and ask a few questions instead of labelling every row, rewrite the judge prompt, and recreate the evaluator after approval | [SKILL.md](skills/orq-evaluator-alignment/SKILL.md) |
| **orq-analyze-traces** | Analyze a live agent from its production traces — relay config and terminal states, build a failure taxonomy by open/axial coding, write an error-analysis file other skills read | [SKILL.md](skills/orq-analyze-traces/SKILL.md) |
| **orq-improve-agent** | Improve an underperforming agent — rewrite instructions against a prompting framework, or move a config knob, grounded in the error-analysis file orq-analyze-traces writes | [SKILL.md](skills/orq-improve-agent/SKILL.md) |
| **orq-run-experiment** | Create and run orq.ai experiments — compare configurations or agents head-to-head (orq.ai, LangGraph, CrewAI, OpenAI Agents SDK, and others) with specialized agent, conversation, and RAG evaluation | [SKILL.md](skills/orq-run-experiment/SKILL.md) |
| **evaluatorq** | Write and run evaluatorq evaluation scripts (Python or TypeScript) for one or more agents with framework job patterns and custom or built-in scorers; red teaming and simulation go to `orq-red-team` and `orq-simulate-agent` | [SKILL.md](skills/evaluatorq/SKILL.md) |
| **orq-generate-synthetic-dataset** | Generate and curate evaluation datasets — structured generation, quick from description, expansion, and dataset maintenance | [SKILL.md](skills/orq-generate-synthetic-dataset/SKILL.md) |
| **orq-red-team** | Run adversarial red teaming against deployed orq agents or static datasets using the orq red teaming library — adaptive attacks, OWASP coverage, ASR reporting | [SKILL.md](skills/orq-red-team/SKILL.md) |
| **orq-manage-skills** | Manage orq.ai Skills (the platform entity, formerly Snippets) — list/get/create/update/delete, authoring guidance, reference-scan before delete or rename, and the `{{snippet.<display_name>}}` consumption pattern | [SKILL.md](skills/orq-manage-skills/SKILL.md) |
| **orq-simulate-agent** | Run multi-turn agent simulations using evaluatorq's first-class primitives (`simulate()`, `generate_and_simulate()`, `wrap_simulation_agent()`) — drive an agent under test with a UserSimulatorAgent and built-in JudgeAgent, scored against criteria | [SKILL.md](skills/orq-simulate-agent/SKILL.md) |
| **orq-create-skill** | Build or update an agent skill from an API, CLI, or MCP surface — probe the surface, verify every claim, write a tested contract, and register it | [SKILL.md](skills/orq-create-skill/SKILL.md) |
| **orq-grade-skill** | Grade one agent skill from real sessions that loaded it (Orq traces tagged with metadata, Claude Code sessions, or ATIF files) — grader subagents score efficiency, quality and compliance, and a frozen baseline files evidence-backed issues with exact citations in an HTML report | [SKILL.md](skills/orq-grade-skill/SKILL.md) |
| **orq-shared** | Reference bundle the other skills read — the verified `orq` CLI trace query contract, the run-key preflight, the Studio route table, and the prompting, tool-description and config-context rubrics; not invoked on its own | [SKILL.md](skills/orq-shared/SKILL.md) |
| **orq-cli** | Drive the `orq` command-line interface — install check, auth, workspace selection, `orq doctor` troubleshooting, and read/write commands with JSON output and JMESPath queries | [SKILL.md](skills/orq-cli/SKILL.md) |
| **orq-build-benchmark** | Turn a team's own work into a custom orq benchmark — interview the user, stage real task instances, build an orq dataset and evaluators, and run candidate models with evaluatorq, graded against known answers | [SKILL.md](skills/orq-build-benchmark/SKILL.md) |
| **orq-quickstart** | Onboarding in any coding agent: the orq CLI's `orq connect` for MCP with no API key (a key only for CI and unsupported agents), a verified workspace read, a snapshot, and a first task | [SKILL.md](skills/orq-quickstart/SKILL.md) |
| **orq-trace-format** | Show traces and spans as clickable Studio links instead of raw trace ids — URL shape, workspace key and host, and the "opens empty" fix | [SKILL.md](skills/orq-trace-format/SKILL.md) |
| **orq-link** | Give the Studio link to an agent, dataset, experiment, evaluator or other workspace entity, built from the id the CLI lists | [SKILL.md](skills/orq-link/SKILL.md) |
| **orq-provider-credentials** | Connect provider credentials: the Studio page for main provider keys, and validated custom models for Azure, Bedrock, Vertex and OpenAI-compatible endpoints, with no secret in chat | [SKILL.md](skills/orq-provider-credentials/SKILL.md) |
| **orq-admin** | Workspace admin from the CLI: invite and remove members, mint scoped API keys, rotate, disable and delete keys, with every write confirmed and no token printed | [SKILL.md](skills/orq-admin/SKILL.md) |
| **orq-monitors** | Build monitors (custom dashboards), alerts and notifiers fast, and know what the platform cannot do — per-team and Claude Code views, the exact JSON, and the impossible requests to decline | [SKILL.md](skills/orq-monitors/SKILL.md) |
<!-- END_SKILLS_TABLE -->

---

## Workflows

### 1. Build a New Agent

```
"I need a customer support agent"             → orq-build-agent
"Which evaluators should it have?"            → orq-recommend-evaluators
"Create test cases for it"                     → orq-generate-synthetic-dataset
"Build an evaluator for response accuracy"     → orq-build-evaluator
"Run an experiment to get a baseline"          → orq-run-experiment
```

### 2. Debug Production Issues

```
/orq:traces --status error --last 24h          # Find errors
"Analyze these failures"                       → orq-analyze-traces
"Fix the prompt based on the failure analysis" → orq-improve-agent
"Re-run the experiment to verify the fix"      → orq-run-experiment
```

### 3. Improve an Existing Agent

```
/orq:analytics --group-by deployment           # Spot high error rates
"Review the checkout agent's setup"            → orq-review-agent
"Analyze traces for the checkout agent"        → orq-analyze-traces
"Build evaluators for the failure modes"       → orq-build-evaluator
"Generate a dataset covering edge cases"       → orq-generate-synthetic-dataset
"Run an experiment and compare"                → orq-run-experiment
"Optimize the prompt based on results"         → orq-improve-agent
```

### 4. Improve an existing Prompt

```
"My prompt isn't performing well, help me improve it" → orq-improve-agent
"Create test cases to compare before and after"       → orq-generate-synthetic-dataset
"Build an evaluator for [specific dimension]"         → orq-build-evaluator
"Run an experiment: current vs optimized prompt"     → orq-run-experiment
"Refine the prompt based on failure cases"            → orq-improve-agent
```

---

## Data & privacy

- **Skills and commands** run locally in your agent. They send nothing on their own.
- **MCP server (`orq-workspace`)** talks to `https://my.orq.ai/v2/mcp`. The Claude plugin and agents wired with `orq connect` sign in with your orq.ai account over OAuth; agents set up with a key send your `ORQ_API_KEY` as a bearer token. Tool calls you make (agents, deployments, datasets, experiments, traces) go to your orq.ai workspace.
- **`orq mcp`** (the v3 server in the orq CLI, if you add it) runs on your machine and calls the orq.ai API with the CLI's login or your `ORQ_API_KEY`.
- **`orq-trace`** (separate plugin, opt-in) sends session, tool-call and LLM-response spans to orq.ai over OTLP, with secrets redacted. See [plugins/trace-hooks/README.md](plugins/trace-hooks/README.md#privacy--content-control) to strip content entirely or disable it per session.

Privacy policy: <https://orq.ai/legal/privacy> · Terms: <https://orq.ai/legal/terms-of-service>

## Links

- [orq.ai Dashboard](https://my.orq.ai)
- [Documentation](https://docs.orq.ai)
- [GitHub Repository](https://github.com/orq-ai/assistant-plugins)
- [Agent Skills Standard](https://agentskills.io)
