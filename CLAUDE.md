# orq-skills — Maintainer Notes

## No internal tickets

This repo is public. **Never mention an internal ticket anywhere**: not an id (a tracker prefix and a number), not a tracker link, not "tracked in …" or "see ticket …". That covers skills, scripts, tests, comments, workflows, docs, `CHANGELOG.md` and this file, and also commit messages, branch names, PR titles and PR descriptions. Name the change or the reason, not the ticket. A reader of a public repo cannot open the ticket, and the text is copied into every distribution built from here.

`validate-skills.mjs` check 16 fails CI on an id with one of the prefixes it lists in any tracked text file. It cannot see commit messages, branch names or PR text, nor an id with another prefix: those are on the author and the reviewer. When a new tracker prefix appears, add it to check 16 and its negative test.

## Versioning

This repo follows [Semantic Versioning](https://semver.org/). Version is tracked in **4 plugin manifests that must stay in sync**:

- `plugin.json` — portable [Agent Plugins 1.0.0](https://github.com/agentplugins/agent-plugins-spec) manifest
- `.claude-plugin/plugin.json`
- `.codex-plugin/plugin.json`
- `.cursor-plugin/plugin.json`

### When to bump

| Change | Bump |
|--------|------|
| Bug fix, typo, small doc tweak | **PATCH** (0.0.x) |
| New skill, new command, backward-compatible capability | **MINOR** (0.x.0) |
| Skill removed/renamed, breaking frontmatter change, MCP server URL change | **MAJOR** (x.0.0) |

Exception: removing shipped content that was never the canonical surface (e.g. stale duplicates tracked outside `skills/`) is a **PATCH**, not MAJOR — cleanup is not a breaking change.

### How to bump

1. Run `tests/scripts/set-version.sh X.Y.Z` — it updates `version` in all 4 plugin.json files (same value). This is the only place a version is edited; the git tag/release is created from it on merge.
2. Add an entry to `CHANGELOG.md` under a new `## [X.Y.Z] - YYYY-MM-DD` heading. Use `### Added / Changed / Fixed / Removed` sections.
3. Run `tests/scripts/validate-plugin-manifests.sh` — passes.
4. Commit with message: `chore: bump version to X.Y.Z`.

### Releases

Merging to `main` runs `.github/workflows/release.yml`: it creates GitHub release `v<version>` from root `plugin.json`, with the matching `CHANGELOG.md` section as notes. No version bump means no release. The CHANGELOG entry (step 2 above) is therefore required, and `skills-ci` fails a PR without one. `orq-trace` (marketplace.json) is not released separately.

**When to bump:** in the same PR as the change, whenever it alters shipped content (`skills/`, manifests, `.mcp.json`, commands). Merging that PR is the release, so bump once per PR, never in a follow-up commit on `main`. Skip the bump for changes that ship nothing (CI, `tests/`, maintainer docs like this file); they merge without a release.

**Changelog section:** add it in the same PR, as `## [X.Y.Z] - YYYY-MM-DD` directly under the intro (newest first) with `### Added / Changed / Fixed / Removed` bullets. Exactly that heading format matters: the release job copies everything under it, up to the next `## ` heading, into the release notes, and `skills-ci` fails when the section is missing or empty. Check it with `tests/scripts/changelog-section.sh X.Y.Z`.

**How:** follow "How to bump" above. If a release goes wrong (workflow failed, wrong commit), fix forward with the next PATCH, or re-run the `release` workflow from the Actions tab (`workflow_dispatch`) after fixing the cause. Never move or delete a published tag; the workflow refuses to release over a tag that has no release.

## Plugin manifest rules

- All 4 plugin.json `version` fields must match — `validate-skills.mjs` enforces this in CI.
- Root `plugin.json` is a **closed** Agent Plugins 1.0.0 manifest: only `$schema`, `name`, `version`, `description`, `author`, `homepage`, `repository`, `license`, `keywords`, `extensions` are permitted. Never add `skills`/`mcpServers` to it — the spec fixes those locations (`skills/`, `mcp.json`). There is deliberately no root `mcp.json`: our server config does not meet the spec's MCP schema, so conformant clients load skills only. CI validates it with `ajv` against `tests/schemas/agent-plugins-1.0.0.plugin.schema.json`, a vendored copy of the published schema; re-vendor it if the spec revs.
- **The per-harness manifests cannot be removed yet, and this is not just a scheduling matter.** The Codex `interface` blob (displayName, logo, brandColor, category, privacy/ToS URLs) and Cursor's `displayName` have nowhere to go in the portable manifest: they belong under `extensions["<reverse.domain>"]`, and no client has published a namespace — the spec defines no registry. Until one does, dropping `.codex-plugin/` or `.cursor-plugin/` loses store-listing metadata. Do not "finish the migration" without checking that first.
- Only the repo root may be an Agent Plugins root. A nested `plugin.json` carrying the 1.0.0 `$schema` is rejected by CI — it would re-create the `plugins/orq` escape (symlinks that stayed inside the repo but left their own plugin root). Client-specific manifests (`.claude-plugin/`, `.codex-plugin/`, `.cursor-plugin/`) are unaffected; they are matched by `$schema`, not filename.
- **No tracked symlinks anywhere.** The orq platform imports this repo from GitHub as an agent plugin and its repository reader rejects the whole import on any symlink; Anthropic's directory validator also blocks them under `.claude-plugin/` (`ARCHIVE_SYMLINK_EXEC_SURFACE`). `validate-plugin-manifests.sh` fails on any tracked symlink. `.claude-plugin/plugin.json` paths (`./skills/`) resolve from the repo root, which is the plugin root; Codex and Cursor read MCP from `./.mcp.json`.
- New skill = add to: `skills/<name>/SKILL.md`, `agents/AGENTS.md` (path list + `<available_skills>` block), `README.md` skills table, `tests/skills.md` (smoke tests + Critical Files), and `skills-lock.json` (see below). All five are enforced by `validate-skills.mjs`: each surface is diffed against `skills/` in both directions, each must list a skill exactly once, and where the surface carries a target path (the `AGENTS.md` path list, the `README.md` table's `[SKILL.md](…)` link) the label and the target must agree — a registration pointing at another skill's file passes a name diff while every harness loads the wrong file. A missing surface file, or a `README.md` that has lost its table markers, is an error rather than a skipped check. One half is deliberately **not** covered: `tests/skills.md` is checked for a `## \`<name>\`` smoke-test section per skill, but its "Critical Files" list is free prose and nothing verifies a skill appears there — add it by hand.
- New skill also ships `tests/factual/<name>.csv`: the drift checks for the MCP tools, CLI commands, SDK calls and URLs it names. Generate it with `uv run --no-project python tests/scripts/bootstrap_factual_tests.py --skill <name>`, prune false positives, and run `uv run tests/scripts/run_factual_tests.py --skill <name>`. A header-only CSV means "reviewed, nothing to check". `validate-skills.mjs` warns when it is missing (not yet blocking).
- New skill also ships `tests/evals/<name>/` with at least one hand-written `*-fires` invocation case (format: any existing case; runner: `tests/scripts/run_evals.py`). `validate-skills.mjs` check 14 fails a new skill without one; skills that predate the evals are grandfathered in `EVALS_GRANDFATHERED` there, and an entry must be removed once the skill has cases.

## Skills shipped as a subset elsewhere

Rebranded subsets of these skills ship as other plugins, for deployments that run only part of the platform. A private repo (named by `secrets.SKILLS_SYNC_REPO`, falling back to `vars.SKILLS_SYNC_REPO` until the secret exists; a secret keeps the name out of this public repo's logs) pulls them from `main` and owns which skills go where and how they are rebranded. `.github/workflows/notify-skills-sync.yml` here only pings it after a merge that touches skills. **This repo is public: never name a distribution, its brand or its repo here**, in skills, docs, the changelog or commit messages. Two conventions keep the result clean:

- **One handoff per line.** Name another skill as a bullet that opens with it (`` - `orq-x` — … ``), a bullet that points to it (`- Need X? → `orq-x``), or a table row whose cell holds only skill names. The sync drops those when the skill is not in the subset; a handoff buried in a paragraph survives and dangles.
- **Mark what needs a capability.** `<!-- requires: managed_agents.agents -->` alone on a line opens a block that `<!-- /requires -->` closes; at the end of a line it gates just that line (with a bullet's continuation). A deployment without the capability gets the part removed; here the comment renders as nothing. Names: the license id from the 403 body where there is one (`managed_agents.agents`, `managed_agents.deployments`, `managed_agents.skills`, `ai_gateway.decisions`), else `experiments`, `knowledge_bases`, `memory_stores`, `annotations`, and `evaluatorq` (the evaluatorq package: mark each clause that recommends or requires it, on its own line). A marker may also name a skill (`<!-- requires: orq-improve-agent -->`): use it for a handoff inside a paragraph, by putting that sentence on its own source line, which renders the same. `validate-skills.mjs` check 15 fails an unbalanced marker, an unknown name, or a marker with text after it on the same line (a marker is alone on its line or the last thing on it); add a new name to its `CAPABILITIES` list deliberately. Markers inside a code fence are not markers: split the fence and mark the part outside it.

Separately, markdown under `skills/` may not name a legacy orq `{{log.*}}` template variable unless the line also says "legacy". orq still resolves the old names, so a skill left on them fails nothing at runtime and just keeps teaching the pre-v4.14 spelling. Python and test fixtures are exempt — they reference `{{log.*}}` to describe past bugs and to pin backward compatibility.

## SKILL.md frontmatter is a closed field set

Only `name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools` are permitted — that is the [Agent Skills](https://agentskills.io/specification) field set, and `validate-skills.mjs` enforces it. Do **not** add a field a harness happens to read: Agent Plugins §7.1 requires a conformant client to *skip the whole skill* if it fails the Agent Skills spec, so one extra frontmatter line silently costs the skill everywhere. This is not theoretical — `disallowed-tools` shipped in 2.2.3 and made 14 of 15 skills skippable until 2.3.0 removed it. Harness-specific data belongs in `metadata` (a string→string map), which the spec reserves for exactly that.

**One exception, outside `skills/`:** maintainer-only skills in `.claude/skills/` (the `skill-tests` runner) set `metadata: internal: true` as a YAML boolean. `npx skills` scans that directory and skips a skill only on a literal `true`, so the string form would ship it to every consumer; `validate-skills.mjs` check 5 requires the flag. The boolean is what keeps them out of installs, so the string-map rule is deliberately broken here.

**Values are checked too, not just field names.** A permitted name with a wrong value type makes a skill skippable exactly as an unknown field does, so `validate-skills.mjs` also enforces each value's shape: `metadata` must be a map whose entries are all `key: value` pairs (`metadata: [a, b]` is a list and is rejected), and `name`, `description`, `license`, `compatibility` and `allowed-tools` must each be a string. `allowed-tools` is a **comma-separated string**, not a YAML sequence — that is the form every skill here uses and the form Claude Code's own reader expects.

CI cross-checks all 15 skills against the reference validator on every run, so a divergence between our reading of the spec and the spec's own implementation fails the build rather than waiting for a consumer to hit it. To run it against one skill locally:

```bash
uvx --from "git+https://github.com/agentskills/agentskills.git#subdirectory=skills-ref" skills-ref validate skills/<name>
```

On Windows this aborts with a `UnicodeDecodeError` on any skill containing non-ASCII: `skills-ref` reads `SKILL.md` with the locale encoding, which is cp1252 there. Set `PYTHONUTF8=1` (CI does).

A typo'd field name is the realistic version of this mistake. The validator catches it in two ways: the widened key pattern reads identifier-ish keys like `allowed_tools:` as fields, and the closed-field-set check then rejects them as unknown; anything still unreadable (quoted or non-ASCII keys) is reported separately. Either way, `allowed_tools:` is not a harmless annotation — it is `allowed-tools` costing the skill.

**Skill names** additionally must not contain `anthropic` or `claude` as a whole segment. That is Anthropic's naming rule rather than a spec constraint, so `skills-ref` will not tell you; `validate-skills.mjs` does.

**SKILL.md length:** the spec *recommends* under 500 lines and the validator warns above it, deliberately short of an error — several skills here are over it because their procedures don't survive being split across `resources/`, and §7.1 does not make a long skill skippable. Other suites (e.g. `opper-ai/opper-skills`) do treat 500 as a hard limit; that is a real divergence, not an oversight.

## skills-lock.json

Lock file for the [`vercel-labs/skills`](https://github.com/vercel-labs/skills) CLI (`npx skills`) — the tool people use to install this suite into Claude Code, Cursor, Codex, Copilot, Gemini, etc. It is **not** an npm/Claude-Code-core standard; only `npx skills` reads it.

**What the hash is for.** Each entry stores a `computedHash` of the skill folder. `npx skills sync` / `npx skills install` recompute the folder hash and compare: match → skill is up-to-date, skip; differ → reinstall. It is a **skip-cache key, not an integrity or security check** — a wrong hash only causes an unnecessary reinstall, never a failure. So keeping it correct is a courtesy to consumers, not a hard gate.

**Invariant:** every `skills/<dir>` must have exactly one entry in `skills-lock.json`, keyed by the dir name, with `source: "orq-ai/assistant-plugins"`, `sourceType: "github"`, and a current `computedHash`. Keys sorted alphabetically.

**To install / use the CLI:** Node ≥ 18. No global install needed — `npx skills …` downloads the `skills` package (npm) on demand.

**How `computedHash` is computed** (after upstream `computeSkillFolderHash`, deterministic): SHA-256 over every **tracked** file in the skill folder, read from the **git index** — sort by `/`-normalized relative path, then for each file `update(relativePath)` then `update(blobBytes)`, output hex. Relative path is relative to the skill folder (the folder name itself is not hashed), so editing `SKILL.md` or any resource changes the hash; renaming the folder does not.

Reading the index rather than the disk is a deliberate divergence from upstream, and the reason the hashes are reproducible at all:

- **Line endings.** Under `core.autocrlf=true` the checkout is CRLF while the blobs are LF. Hashing the disk made all 15 skills report stale on Windows — the validator could not pass there — and `--fix` wrote CRLF hashes that CI then rejected. The repo deliberately has no `.gitattributes`: Anthropic's plugin directory validator refuses the repo ("Couldn't validate that repository") when it carries `* text=auto eol=lf` (a file holding only `*.png binary` passes), so line endings are not pinned and the index-based hash is what keeps the lock reproducible. Do not re-add an `eol`/`text` rule.
- **Ignored artifacts.** The disk walk picked up `.pytest_cache/`, `__pycache__/` and `runs/`, so running a skill's own pytest suite changed its hash. This is what forced the hand-corrected hash in `23406d3`.
- **Cost of the divergence.** `npx skills add <local path>` still hashes the folder on disk, so installing from a dirty or CRLF checkout sees a different hash than the lock records. That costs one needless reinstall and nothing else — the hash is a skip-cache key, never an integrity check. Installing from GitHub, which is how consumers get this repo, matches exactly.

**How to update after changing skills:**
- **Added a skill** → add an entry. **Removed** → delete its entry (`npx skills remove` does *not* clean the lock — do it by hand). **Edited/renamed** → recompute that skill's `computedHash`.
- Regenerate every entry with the validator, which is the only implementation of the algorithm — there is deliberately no second copy here to drift out of sync with it:

```bash
git add skills/                                  # hashes come from the index
node tests/scripts/validate-skills.mjs --fix
```

> `--fix` hashes **staged** content. An unstaged edit is not reflected; the validator warns when it finds one.

## Claude plugin directory build (parked)

Anthropic's plugin directory refused 6.4.0 when it was submitted from the repo root. The organization is not Verified, and for such organizations the directory accepts only Markdown, text, JSON, YAML and images. It accepts no `allowed-tools` beyond `Read`, `Grep`, `Glob` and `LS`, no hooks, no MCP server that reads a credential from the environment, at most 512 files, and at most 500 KiB of text. The full suite cannot meet that: its skill markdown alone is about 1.4 MB.

A generated subset, `directory/orq/`, was built for this in 6.5.0 and later removed because nobody has time to maintain it. `tests/scripts/build-directory-plugin.mjs` still generates it, but nothing runs it: not CI, not `set-version.sh`. To pick this up again:

- Run the script, commit `directory/orq/`, and add its `--check` run back to `skills-ci.yml` and a plain run to `set-version.sh`. `validate-skills.mjs` check 5 still exempts `directory/orq/skills/`.
- Start from the closed PR #134, which closes the gaps left by skills that hand off to skills outside the subset.
- If the organization is Verified by then, scripts and narrow `Bash(...)` grants become acceptable. Re-check the limits first; the full suite may need less cutting.

## Pi package manifest (root `package.json`)

The root `package.json` is not an npm package. It is the Pi package manifest: `pi install git:github.com/orq-ai/assistant-plugins`, which `orq connect pi capture` runs, clones this repo and loads what its `pi` key lists.

- Keep the `pi` key, and keep it to `extensions` only. Without a `pi` key Pi falls back to its conventional directories and loads every skill under `skills/` into the user's Pi.
- `pi.extensions` must point at `plugins/orq-trace-pi/index.js`. Moving or renaming that file without updating the manifest installs cleanly and captures nothing.
- Keep the `pi-package` keyword; Pi's package gallery finds the repo by it.
- `tests/orq-trace-pi/test-package-manifest.mjs` checks all three in CI.

## Sub-plugin versioning

`plugins/trace-hooks` has its own independent version, in the `orq-trace` entry of `.claude-plugin/marketplace.json`. It deliberately has no `plugins/trace-hooks/.claude-plugin/plugin.json`: that entry is `strict: false` and carries the manifest inline, because Claude Desktop's marketplace sync skips the `./`-sourced plugins (`orq-skills`, `orq-mcp`) when it finds a nested `.claude-plugin/plugin.json` under their root. Do not re-add the nested file. Bump it whenever files under `plugins/trace-hooks/` are touched in a commit — same semver rules apply. Do **not** bump the root 4-manifest version for trace-hooks-only changes.
