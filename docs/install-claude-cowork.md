# Claude Cowork (Desktop) install

> **Status:** The orq plugin is pending OAuth approval for the Claude Cowork marketplace. Once published, install via **Settings → Plugins → Browse** inside the Desktop app and search for "orq".

This document explains how the plugin works with Claude Cowork and how it differs from the Claude Code (CLI) install.

---

## How paths are resolved

The plugin manifest lives at `.claude-plugin/plugin.json` and declares:

```json
"skills": "./skills/",
"mcpServers": { "orq-workspace": { "type": "http", "url": "https://my.orq.ai/v2/mcp" } }
```

Paths resolve from the plugin root, which is the repository root, so `./skills/` is `<repo-root>/skills/`. The MCP server is declared inline with a fixed URL and no API key, so you sign in with your orq.ai account (OAuth). Cowork ignores a plugin MCP server that needs a setting with no default, so a key setting would stop it loading there. The inline server replaces the same-named server in `<repo-root>/.mcp.json`, which Codex and Cursor still use with `ORQ_API_KEY`. No symlinks inside `.claude-plugin/` are needed (Anthropic's plugin directory validator rejects them).

---

## What the plugin provides (Claude Cowork)

| Component | Delivered via |
|-----------|--------------|
| Skills | `./skills/` → orq agent skills loaded automatically |
| MCP server | inline in `plugin.json` → `orq-workspace` HTTP MCP server registered |

The separate `orq-trace` plugin (session tracing) needs an API key, and Cowork never asks for plugin settings. Its hooks load in Cowork but find no key, so tracing stays off there without any message. Use it from Claude Code, where `/plugin configure` sets the key.

Sign in once after installing:

- **Cowork:** open the plugin's page and connect `orq-workspace` under **Connectors**.
- **Claude Code:** run `/mcp`, pick `orq-workspace` (it shows "Needs authentication") and finish the sign-in in your browser.

The sign-in connects the workspace that is active in [my.orq.ai](https://my.orq.ai) at that moment; there is no workspace picker. If you belong to several workspaces, switch to the right one in the web app first. To change it later, switch there and sign in again.

For CI or a machine without a browser, add the server yourself with an API key instead:

```bash
claude mcp add --transport http orq https://my.orq.ai/v2/mcp --header "Authorization: Bearer $ORQ_API_KEY"
```

The v3 orq MCP server in the orq CLI (`orq mcp`, tools named like `agents_retrieve`) works with the skills too, alone or next to this server: see [`orq mcp` in MANUAL_INSTALL.md](../MANUAL_INSTALL.md#v3-server-from-the-orq-cli-orq-mcp). In Claude Code: `claude mcp add orq-cli -- orq mcp`.

---

## Verify

Once the plugin is installed and signed in, ask in chat:

> List my orq.ai agents.

If the MCP server is reachable you'll see a live response from your workspace.
