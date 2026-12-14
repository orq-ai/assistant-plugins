#!/usr/bin/env node
// Builds directory/orq/: the cut-down copy of this plugin that is submitted to
// Anthropic's Claude plugin directory. That directory refuses, for an
// organization that is not Verified, anything beyond plain text and images:
//   - allowed-tools other than Read, Grep, Glob and LS
//   - scripts, programs, hooks, settings, CLAUDE.md / AGENTS.md
//   - MCP servers that read a credential from the environment
//   - more than 512 files, or more than 500 KiB of non-image files
// The full suite (about 1.4 MB of skill markdown, Python helpers, trace hooks)
// cannot meet that, so this script copies a subset and strips the rest.
//
//   node tests/scripts/build-directory-plugin.mjs           # rewrite directory/orq/
//   node tests/scripts/build-directory-plugin.mjs --check   # CI: fail if stale
//
// Source files are read from the git index, like the skills-lock hashes, so
// untracked caches never leak into the build. Never edit directory/orq/ by hand.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = "directory/orq";
const REPO_URL = "https://github.com/orq-ai/assistant-plugins/blob/main";

// Skills that run on MCP tools and prompts alone. Skills built around Python
// helpers or the evaluatorq package (orq-evaluator-alignment, orq-grade-skill,
// orq-instrumentation-health, orq-build-benchmark, orq-simulate-agent, evaluatorq)
// are left out: their scripts cannot ship here. orq-improve-agent and
// orq-generate-synthetic-dataset are in because the others hand off to them.
// orq-shared is included because the others link into its resources.
export const SKILLS = [
  "orq-analyze-traces",
  "orq-build-agent",
  "orq-build-evaluator",
  "orq-generate-synthetic-dataset",
  "orq-improve-agent",
  "orq-invoke-deployment",
  "orq-link",
  "orq-manage-skills",
  "orq-quickstart",
  "orq-run-experiment",
  "orq-setup-observability",
  "orq-shared",
  "orq-trace-format",
];
// eq-dashboard is left out: it runs a local Python dashboard.
export const COMMANDS = ["analytics", "models", "orq-manage-skills", "traces", "workspace"];

const TEXT_EXT = /\.(md|txt|json|ya?ml)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
const ALLOWED_TOOLS = new Set(["Read", "Grep", "Glob", "LS"]);
// Claude Code reads only these in a command file; `name` is ours, not its.
const COMMAND_FIELDS = new Set(["description", "argument-hint", "allowed-tools", "model"]);
// Test fixtures, helper code and dotfiles never ship; package-manager file
// names (requirements.txt, package.json, ...) are refused even as plain text.
const SKIP_DIR = new Set(["tests", "scripts", "lib", "annotation", "runs"]);
const SKIP_NAME = /^(\.|requirements.*\.txt$|package(-lock)?\.json$|pyproject|uv\.lock$|Pipfile|poetry\.lock$|yarn\.lock$|pnpm-)/i;
const MAX_FILES = 512;
const MAX_TEXT_BYTES = 500 * 1024;

const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "buffer", maxBuffer: 64 << 20 });
const tracked = git("ls-files", "-z", "--", "skills", "commands", "assets")
  .toString("utf8").split("\0").filter(Boolean);
const allTracked = new Set(git("ls-files", "-z").toString("utf8").split("\0").filter(Boolean));
const blob = (path) => git("show", `:${path}`);

const errors = [];

// Frontmatter: keep only the permitted tool names, drop the line if none are left.
function filterAllowedTools(text, where) {
  return text.replace(/^---\r?\n([\s\S]*?)\r?\n---/, (_fm, body) => {
    const lines = body.split(/\r?\n/).flatMap((line) => {
      const m = line.match(/^allowed-tools:\s*(.*)$/);
      if (!m) return [line];
      if (!m[1].trim() || /^[>|[]/.test(m[1].trim()))
        errors.push(`${where}: allowed-tools must be a one-line comma-separated string to be filtered`);
      const kept = m[1].split(",").map((s) => s.trim()).filter((t) => ALLOWED_TOOLS.has(t));
      return kept.length ? [`allowed-tools: ${kept.join(", ")}`] : [];
    });
    return `---\n${lines.join("\n")}\n---`;
  });
}

function filterCommandFields(text, where) {
  return text.replace(/^---\r?\n([\s\S]*?)\r?\n---/, (_fm, body) => {
    const lines = body.split(/\r?\n/).filter((line) => {
      const key = line.match(/^([A-Za-z0-9_-]+):/)?.[1];
      if (!key) {
        if (line.trim()) errors.push(`${where}: unexpected frontmatter line '${line}'`);
        return Boolean(line.trim());
      }
      return COMMAND_FIELDS.has(key);
    });
    return `---\n${lines.join("\n")}\n---`;
  });
}

// A relative link to a file this build does not ship would dangle, so point it
// at the same file on GitHub instead.
function rewriteLinks(text, src, shipped) {
  return text.replace(/\]\(([^)\s]+)\)/g, (whole, target) => {
    if (/^([a-z]+:|#|\/|<)/i.test(target)) return whole;
    const [path, anchor = ""] = target.split(/(?=#)/);
    const resolved = posix.normalize(posix.join(posix.dirname(src), path));
    if (resolved.startsWith("..")) return whole;
    const isDir = !allTracked.has(resolved) && [...allTracked].some((f) => f.startsWith(`${resolved.replace(/\/$/, "")}/`));
    // Not a repo file (a placeholder such as `<url>` or an example path): leave it.
    if (!isDir && !allTracked.has(resolved)) return whole;
    const ok = isDir
      ? [...shipped].some((f) => f.startsWith(`${resolved.replace(/\/$/, "")}/`))
      : shipped.has(resolved);
    if (ok) return whole;
    const kind = isDir ? "tree" : "blob";
    return `](${REPO_URL.replace("/blob/", `/${kind}/`)}/${resolved.replace(/\/$/, "")}${anchor})`;
  });
}

// Skills a shipped skill or command names but this build leaves out. Without a
// note, Claude looks for a skill that is not installed and improvises.
const allSkills = [...new Set([...allTracked].filter((f) => /^skills\/[^/]+\/SKILL\.md$/.test(f)).map((f) => f.split("/")[1]))];
function missingSkillsNote(f, shipped) {
  const scope = f.startsWith("commands/") ? [f] : [...shipped].filter((s) => s.startsWith(`${posix.dirname(f)}/`) && s.endsWith(".md"));
  const text = scope.map((s) => blob(s).toString("utf8")).join("\n");
  const missing = allSkills.filter((s) => !SKILLS.includes(s) && new RegExp(`(?<![\\w-])${s}(?![\\w-])`).test(text)).sort();
  if (!missing.length) return "";
  return `\n## Skills not in this install\n\nThis copy of the orq.ai plugin comes from Claude's plugin directory and leaves out skills this ${f.startsWith("commands/") ? "command" : "skill"} names: ${missing.map((s) => `\`${s}\``).join(", ")}. When a step hands off to one of them, tell the user it is not installed and do that step yourself only if it needs no script. The full suite is at https://github.com/orq-ai/assistant-plugins.\n`;
}

function build(outDir) {
  const version = JSON.parse(readFileSync(join(root, "plugin.json"), "utf8")).version;
  const files = new Map(); // relative path in outDir -> Buffer

  const shipped = new Set(tracked.filter((f) => {
    const [top, name, ...rest] = f.split("/");
    if (top === "skills") {
      if (!SKILLS.includes(name) || !rest.length) return false;
      if (rest.slice(0, -1).some((d) => SKIP_DIR.has(d)) || SKIP_NAME.test(rest.at(-1))) return false;
      return TEXT_EXT.test(f) || IMAGE_EXT.test(f);
    }
    if (top === "commands") return COMMANDS.includes(name.replace(/\.md$/, ""));
    return f === "assets/logo.png";
  }));
  for (const s of SKILLS)
    if (!tracked.includes(`skills/${s}/SKILL.md`)) errors.push(`skills/${s}/SKILL.md is not tracked`);
  for (const c of COMMANDS)
    if (!tracked.includes(`commands/${c}.md`)) errors.push(`commands/${c}.md is not tracked`);

  for (const f of [...shipped].sort()) {
    let data = blob(f);
    if (TEXT_EXT.test(f)) {
      let text = data.toString("utf8");
      if (f.endsWith(".md")) text = rewriteLinks(text, f, shipped);
      if (f.endsWith("/SKILL.md")) text = filterAllowedTools(text, f);
      if (f.startsWith("commands/")) text = filterAllowedTools(filterCommandFields(text, f), f);
      if (f.endsWith("/SKILL.md") || f.startsWith("commands/")) text += missingSkillsNote(f, shipped);
      data = Buffer.from(text, "utf8");
    }
    files.set(f, data);
  }

  const manifest = {
    name: "orq",
    version,
    description: "Agent skills for building, deploying, evaluating, and monitoring LLM pipelines on the orq.ai platform.",
    author: { name: "orq.ai", url: "https://orq.ai" },
    homepage: "https://orq.ai",
    privacyPolicyUrl: "https://orq.ai/legal/privacy",
    repository: "https://github.com/orq-ai/assistant-plugins",
    license: "MIT",
    keywords: ["orq", "llm", "agents", "prompts", "deployments", "evaluation", "monitoring", "rag", "experiments", "traces"],
    // No credential: Claude Code signs the user in to the server over OAuth.
    mcpServers: { "orq-workspace": { type: "http", url: "https://my.orq.ai/v2/mcp" } },
  };
  files.set(".claude-plugin/plugin.json", Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
  files.set("README.md", Buffer.from(
    `# orq.ai plugin (Claude plugin directory build)\n\n` +
    `Generated by \`tests/scripts/build-directory-plugin.mjs\` from the repository root. Do not edit it here.\n\n` +
    `This is the copy of the [orq.ai plugin](https://github.com/orq-ai/assistant-plugins) that is listed in ` +
    `Claude's plugin directory. It carries ${SKILLS.length} of the suite's skills and ${COMMANDS.length} commands, ` +
    `pre-approves no shell or MCP tools (Claude asks before each one), and signs in to the orq.ai MCP server ` +
    `with your orq.ai account. For the full suite, the trace hooks, or Codex and Cursor, install from the ` +
    `repository root as its README describes.\n`));

  // Directory limits.
  let textBytes = 0;
  for (const [f, data] of files) {
    if (!TEXT_EXT.test(f) && !IMAGE_EXT.test(f)) errors.push(`${f}: file type the directory does not accept`);
    if (SKIP_NAME.test(posix.basename(f))) errors.push(`${f}: a package-manager or dotfile name the directory refuses`);
    if (!IMAGE_EXT.test(f)) textBytes += data.length;
    if (TEXT_EXT.test(f)) {
      const text = data.toString("utf8");
      if (/\$\{(CLAUDE_|user_config)/.test(text)) errors.push(`${f}: contains a \${CLAUDE_*} or \${user_config.*} placeholder`);
    }
  }
  if (files.size > MAX_FILES) errors.push(`${files.size} files, limit ${MAX_FILES}`);
  if (textBytes > MAX_TEXT_BYTES)
    errors.push(`${(textBytes / 1024).toFixed(1)} KiB of text, limit ${MAX_TEXT_BYTES / 1024} KiB — drop a skill from SKILLS`);

  for (const [f, data] of files) {
    mkdirSync(dirname(join(outDir, f)), { recursive: true });
    writeFileSync(join(outDir, f), data);
  }
  return { count: files.size, textBytes };
}

function walk(dir, base = dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p, base) : [posix.normalize(p.slice(base.length + 1).split("\\").join("/"))];
  });
}

const check = process.argv.includes("--check");
const target = check ? mkdtempSync(join(tmpdir(), "orq-directory-")) : join(root, OUT);
if (!check) rmSync(target, { recursive: true, force: true });
const { count, textBytes } = build(target);

if (check) {
  const committed = git("ls-files", "-z", "--", OUT).toString("utf8").split("\0").filter(Boolean)
    .map((f) => f.slice(OUT.length + 1));
  const built = walk(target);
  for (const f of new Set([...committed, ...built])) {
    if (!built.includes(f)) errors.push(`${OUT}/${f} is tracked but no longer generated`);
    else if (!committed.includes(f)) errors.push(`${OUT}/${f} is generated but not committed`);
    else if (!blob(`${OUT}/${f}`).equals(readFileSync(join(target, f))))
      errors.push(`${OUT}/${f} is stale`);
  }
  rmSync(target, { recursive: true, force: true });
}

if (errors.length) {
  for (const e of errors) console.error(`ERROR: ${e}`);
  if (check) console.error(`Regenerate with: node tests/scripts/build-directory-plugin.mjs && git add ${OUT}`);
  process.exit(1);
}
console.log(
  `${check ? "ok" : "wrote"} ${OUT}: ${count} files, ${(textBytes / 1024).toFixed(1)} KiB of text ` +
    `(${((MAX_TEXT_BYTES - textBytes) / 1024).toFixed(1)} KiB and ${MAX_FILES - count} files left)`,
);
