#!/usr/bin/env bash
# Negative tests for validate-skills.mjs: every enforced invariant must fail
# the run when violated. Run: bash tests/scripts/validate-skills.test.sh
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
validator="$repo_root/tests/scripts/validate-skills.mjs"
tmp_root="$(mktemp -d)"
failures=0
skipped=0
run_count=0
# Derived from the script itself so adding a case can't silently desync.
expected_count=$(grep -cE '^\s*expect_(fail|pass|warn) ' "${BASH_SOURCE[0]}")

cleanup_and_report() {
  rm -rf "$tmp_root"
  if [ "$run_count" -lt "$((expected_count - skipped))" ]; then
    echo
    echo "ABORT: only $run_count of $((expected_count - skipped)) expected cases ran (harness died early)"
    exit 1
  fi
}
trap cleanup_and_report EXIT

# A fixture that passes clean: one skill, a lock, four manifests, a git checkout.
build_fixture() {
  local d="$tmp_root/$1"
  mkdir -p "$d/skills/example-skill"
  cat > "$d/skills/example-skill/SKILL.md" <<'EOF'
---
name: example-skill
description: Fixture skill used to prove the validator's checks fail loudly when violated.
---

Body text long enough to clear the minimum-length check that guards against a
skill shipping with frontmatter and no instructions at all. This fixture exists
only so the validator has a real skill folder to hash and a real tree to walk,
and it has to clear two hundred non-whitespace characters to do that, which is
rather more prose than a fixture would otherwise need to carry.
EOF

  local m
  for m in .claude-plugin .codex-plugin .cursor-plugin; do
    mkdir -p "$d/$m"
    printf '{\n  "name": "orq",\n  "version": "0.0.0"\n}\n' > "$d/$m/plugin.json"
  done
  printf '{\n  "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",\n  "name": "orq",\n  "version": "0.0.0"\n}\n' > "$d/plugin.json"

  mkdir -p "$d/agents"
  cat > "$d/agents/AGENTS.md" <<'AGENTS'
---
name: test-agent
description: test agent
---

<skills>

These skills are:
 - example-skill -> "skills/example-skill/SKILL.md"

<available_skills>

example-skill: `Fixture skill used for validation tests.`

</available_skills>

</skills>
AGENTS

  cat > "$d/README.md" <<'README'
# Test

<!-- BEGIN_SKILLS_TABLE -->
| Skill | What It Does | Documentation |
|-------|-------------|---------------|
| **example-skill** | Test skill | [SKILL.md](skills/example-skill/SKILL.md) |
<!-- END_SKILLS_TABLE -->
README

  mkdir -p "$d/tests/evals/example-skill"
  printf 'id: example-fires\n' > "$d/tests/evals/example-skill/example-fires.yaml"
  cat > "$d/tests/skills.md" <<'SMOKE'
# Skill Smoke Tests

## `example-skill`

### Scenario 1: it does the thing
- Ask: "do the thing"
- Verify: it did the thing
SMOKE

  # Pin core.autocrlf off so fixtures hash consistently across platforms.
  git -C "$d" init -q
  git -C "$d" -c core.autocrlf=false add -A

  # --fix regenerates the lock from staged files.
  node "$validator" "$d" --fix >/dev/null 2>&1

  echo "$d"
}

# Re-stage and re-lock after editing a skill.
relock() {
  git -C "$1" -c core.autocrlf=false add -A
  node "$validator" "$1" --fix >/dev/null 2>&1 || true
}

# expect_fail <label> <dir> <pattern> — non-zero exit AND matching message.
expect_fail() {
  local label="$1" dir="$2" pattern="$3" rc=0 out
  run_count=$((run_count + 1))
  out=$(node "$validator" "$dir" 2>&1) || rc=$?
  if [ "$rc" -eq 0 ]; then
    echo "FAIL [$label]: expected a non-zero exit, got 0"
    echo "$out" | sed 's/^/    /'
    failures=$((failures + 1))
    return
  fi
  if ! grep -q "$pattern" <<<"$out"; then
    echo "FAIL [$label]: expected a message matching '$pattern', got:"
    echo "$out" | sed 's/^/    /'
    failures=$((failures + 1))
    return
  fi
  echo "PASS [$label]"
}

expect_pass() {
  local label="$1" dir="$2" rc=0 out
  run_count=$((run_count + 1))
  out=$(node "$validator" "$dir" 2>&1) || rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "FAIL [$label]: expected exit 0, got $rc"
    echo "$out" | sed 's/^/    /'
    failures=$((failures + 1))
    return
  fi
  echo "PASS [$label]"
}

# expect_warn <label> <dir> <pattern> — exit 0 AND matching message (warning-only checks).
expect_warn() {
  local label="$1" dir="$2" pattern="$3" rc=0 out
  run_count=$((run_count + 1))
  out=$(node "$validator" "$dir" 2>&1) || rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "FAIL [$label]: expected exit 0 (warning only), got $rc"
    echo "$out" | sed 's/^/    /'
    failures=$((failures + 1))
    return
  fi
  if ! grep -q "$pattern" <<<"$out"; then
    echo "FAIL [$label]: expected a warning matching '$pattern', got:"
    echo "$out" | sed 's/^/    /'
    failures=$((failures + 1))
    return
  fi
  echo "PASS [$label]"
}

# --- the clean fixture must pass, or every case below proves nothing ---
d=$(build_fixture baseline)
expect_pass "clean fixture passes" "$d"

# This repo's own lock, against this checkout. Nothing pinned it, so the
# byte-order sort in 2.3.3 changed 13 hashes and the staleness surfaced as a red
# pipeline instead of a failing test — a fixture cannot catch a change to the
# algorithm the fixture itself uses, only the real tree can. Note the hashes come
# from the git index, so this reads staged content, not HEAD: mid-edit, `git add`
# your skill changes and re-run `--fix` before expecting it to pass.
expect_pass "this repo's skills-lock.json is fresh for the staged tree" "$repo_root"

# --- 1. lock <-> dirs ---
d=$(build_fixture stale-hash)
node -e 'const f=process.argv[1],j=JSON.parse(require("fs").readFileSync(f));
  j.skills["example-skill"].computedHash="0".repeat(64);
  require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "$d/skills-lock.json"
expect_fail "stale lock hash" "$d" "hash stale for 'example-skill'"

d=$(build_fixture unlocked-skill)
mkdir -p "$d/skills/second-skill"
cp "$d/skills/example-skill/SKILL.md" "$d/skills/second-skill/SKILL.md"
sed -i.bak 's/^name: example-skill/name: second-skill/' "$d/skills/second-skill/SKILL.md"
rm -f "$d/skills/second-skill/SKILL.md.bak"
git -C "$d" -c core.autocrlf=false add -A
expect_fail "skill missing from the lock" "$d" "skills/second-skill has no entry"

# Untracked skill: add it to the lock with a dummy hash so folderHash runs on it.
d=$(build_fixture untracked-skill)
mkdir -p "$d/skills/second-skill"
cp "$d/skills/example-skill/SKILL.md" "$d/skills/second-skill/SKILL.md"
sed -i.bak 's/^name: example-skill/name: second-skill/' "$d/skills/second-skill/SKILL.md"
rm -f "$d/skills/second-skill/SKILL.md.bak"
node -e 'const f=process.argv[1],j=JSON.parse(require("fs").readFileSync(f));
  j.skills["second-skill"]={source:"orq-ai/assistant-plugins",sourceType:"github",computedHash:"0".repeat(64)};
  require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "$d/skills-lock.json"
expect_fail "untracked skill folder" "$d" "has no tracked files"

# LF blobs with a CRLF checkout is what core.autocrlf=true produces.
d=$(build_fixture crlf-worktree)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f, fs.readFileSync(f,"utf8").replace(/\r?\n/g,"\r\n"))' "$d/skills/example-skill/SKILL.md"
git -C "$d" -c core.autocrlf=true add -A
expect_pass "CRLF working tree does not make hashes stale" "$d"

# --- 2. manifest version sync ---
d=$(build_fixture version-drift)
printf '{\n  "name": "orq",\n  "version": "9.9.9"\n}\n' > "$d/.codex-plugin/plugin.json"
expect_fail "manifest version drift" "$d" "manifest version drift"

# --- 2b. root plugin.json is a usable manifest ---
d=$(build_fixture null-manifest)
echo "null" > "$d/plugin.json"
expect_fail "root manifest is a bare null" "$d" "contains a bare null"

d=$(build_fixture array-manifest)
echo "[]" > "$d/plugin.json"
expect_fail "root manifest is an array" "$d" "top level must be a JSON object"

d=$(build_fixture string-manifest)
echo '"str"' > "$d/plugin.json"
expect_fail "root manifest is a string" "$d" "top level must be a JSON object, got string"

d=$(build_fixture missing-manifest)
rm "$d/plugin.json"
expect_fail "root manifest missing" "$d" "plugin.json: cannot read"

d=$(build_fixture unparseable-manifest)
echo "{ nope" > "$d/plugin.json"
expect_fail "root manifest is not JSON" "$d" "invalid JSON"

# --- 3. Agent Skills conformance ---
# Spec §7.1: a skill is a folder with a SKILL.md. A folder without one is listed in
# the lock, so it ships, and every client skips it.
d=$(build_fixture no-skill-md)
mkdir -p "$d/skills/second-skill"
printf 'notes\n' > "$d/skills/second-skill/README.md"
relock "$d"
expect_fail "skill folder without SKILL.md" "$d" "skills/second-skill: missing SKILL.md"

# `disallowed-tools` sat in 14 of 15 skills, making them skippable under §7.1.
d=$(build_fixture unknown-frontmatter-field)
sed -i.bak 's/^description: /disallowed-tools: Bash\ndescription: /' "$d/skills/example-skill/SKILL.md"
rm -f "$d/skills/example-skill/SKILL.md.bak"
relock "$d"
expect_fail "unknown frontmatter field" "$d" "unknown frontmatter field 'disallowed-tools'"

# `allowed_tools:` (underscore) was invisible to the old key regex.
d=$(build_fixture underscore-frontmatter-field)
sed -i.bak 's/^description: /allowed_tools: Bash\ndescription: /' "$d/skills/example-skill/SKILL.md"
rm -f "$d/skills/example-skill/SKILL.md.bak"
relock "$d"
expect_fail "frontmatter field with an underscore" "$d" "unknown frontmatter field 'allowed_tools'"

# Unindented non-key/comment/continuation lines must be reported.
d=$(build_fixture unreadable-frontmatter-line)
sed -i.bak 's/^description: /"quoted key": x\ndescription: /' "$d/skills/example-skill/SKILL.md"
rm -f "$d/skills/example-skill/SKILL.md.bak"
relock "$d"
expect_fail "unreadable frontmatter line" "$d" "unreadable frontmatter line"

# --- value shapes: a permitted field name with a wrong value type ---
# metadata is a string->string map; a flow sequence flattens to a plausible
# string and was accepted on the field name alone.
d=$(build_fixture metadata-is-a-list)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: /m,"metadata: [a, b]\ndescription: "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_fail "metadata as a flow list" "$d" "'metadata' is a list, but the spec defines it as a string->string map"

d=$(build_fixture metadata-is-a-block-list)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: /m,"metadata:\n  - a\n  - b\ndescription: "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_fail "metadata as a block list" "$d" "'metadata' is a list, but the spec defines it as a string->string map"

d=$(build_fixture metadata-entry-not-a-pair)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: /m,"metadata:\n  good: value\n  bare-scalar\ndescription: "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_fail "metadata entry that is not key: value" "$d" "is not a 'key: value' pair"

d=$(build_fixture metadata-is-a-map)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: /m,"metadata:\n  harness: claude-code\ndescription: "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_pass "metadata as a string->string map is allowed" "$d"

# Valid maps that the shape probe must not misread as scalars. Each of these
# reported "'metadata' is a scalar" before the probe was widened.
d=$(build_fixture metadata-map-with-comments)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: /m,"metadata:\n  # which harness\n  harness: claude-code\n  # trailing note\ndescription: "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_pass "metadata map with comment lines is allowed" "$d"

d=$(build_fixture metadata-map-quoted-and-numeric-keys)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: /m,"metadata:\n  \x27harness\x27: claude-code\n  2fa: enabled\ndescription: "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_pass "metadata map with a quoted and a digit-leading key is allowed" "$d"

# A nested block scalar is an entry's value, not a sibling entry.
d=$(build_fixture metadata-map-nested-block-scalar)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: /m,"metadata:\n  note: >-\n    a long note\n    continued\ndescription: "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_pass "metadata entry with a nested block scalar is allowed" "$d"

# Flow form got a shape and no entry check at all.
d=$(build_fixture metadata-flow-map-nested)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: /m,"metadata: {a: [1, 2], b: c}\ndescription: "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_fail "metadata flow map with a nested collection" "$d" "nests a collection"

d=$(build_fixture metadata-flow-map-ok)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: /m,"metadata: {harness: claude-code, tier: beta}\ndescription: "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_pass "metadata as a flow string->string map is allowed" "$d"

# A quoted value may hold the entry separator, and a quoted bracket nests
# nothing. Both used to be read as structure and rejected a conformant map.
d=$(build_fixture metadata-flow-map-with-a-quoted-comma)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: /m,"metadata: {note: \"a, b\", brace: \"a{b\"}\ndescription: "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_pass "metadata flow map with a quoted comma and brace is allowed" "$d"

# Every scalar field takes the same shape check; cover one beyond the two the
# suite already exercises, so the loop cannot lose a field unnoticed.
d=$(build_fixture license-is-a-list)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: /m,"license:\n  - MIT\n  - Apache-2.0\ndescription: "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_fail "license as a list" "$d" "'license' is a list, but the spec defines it as a string"

# allowed-tools is a comma-separated string here and in Claude Code's reader.
d=$(build_fixture allowed-tools-is-a-list)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: /m,"allowed-tools:\n  - Read\n  - Write\ndescription: "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_fail "allowed-tools as a list" "$d" "'allowed-tools' is a list, but the spec defines it as a string"

d=$(build_fixture description-is-a-list)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/^description: .*$/m,"description: [a, b]"))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_fail "description as a list" "$d" "'description' is a list, but the spec defines it as a string"

# node, not python3: the Windows python3 shim rejects heredoc stdin under set -e.
d=$(build_fixture long-description)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f, fs.readFileSync(f,"utf8")
    .replace("description: Fixture skill", "description: " + "x".repeat(1100) + " "))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_fail "description over 1024 chars" "$d" "description 1[0-9][0-9][0-9] chars"

# >- used to be treated as the value, adding 3 chars of syntax to the measurement.
d=$(build_fixture folded-description-at-limit)
node -e 'const fs=require("fs"),f=process.argv[1];
  // 10x100 + 14 chars + 10 joining spaces = exactly 1024.
  const lines = Array(10).fill("x".repeat(100)).concat("x".repeat(14));
  fs.writeFileSync(f, fs.readFileSync(f,"utf8")
    .replace(/^description: .*$/m, "description: >-\n" + lines.map(l => "  " + l).join("\n")))' \
  "$d/skills/example-skill/SKILL.md"
relock "$d"
expect_pass "folded description of exactly 1024 chars" "$d"

# Quoted name used to keep its quotes and fail the directory-match check.
d=$(build_fixture quoted-name)
sed -i.bak 's/^name: example-skill/name: "example-skill"/' "$d/skills/example-skill/SKILL.md"
rm -f "$d/skills/example-skill/SKILL.md.bak"
relock "$d"
expect_pass "quoted name matches the directory" "$d"

# Anthropic's naming rules reject reserved words on publish.
d=$(build_fixture reserved-name)
mv "$d/skills/example-skill" "$d/skills/claude-helper"
sed -i.bak 's/^name: example-skill/name: claude-helper/' "$d/skills/claude-helper/SKILL.md"
rm -f "$d/skills/claude-helper/SKILL.md.bak"
relock "$d"
expect_fail "reserved word in the skill name" "$d" "reserved word"

# --- 5. no stray tracked skills ---
d=$(build_fixture stray-skill)
mkdir -p "$d/.agents/skills/leftover"
cp "$d/skills/example-skill/SKILL.md" "$d/.agents/skills/leftover/SKILL.md"
git -C "$d" add -A
expect_fail "tracked SKILL.md outside skills/" "$d" "stray tracked skill outside skills/"

# .claude/skills/ may hold maintainer skills, but only with a boolean internal flag.
maintainer_skill() {
  local d
  d=$(build_fixture "$1")
  mkdir -p "$d/.claude/skills/runner"
  printf -- '---\nname: runner\ndescription: Maintainer-only fixture skill.\n%b---\n\nBody.\n' "$2" > "$d/.claude/skills/runner/SKILL.md"
  git -C "$d" add -A
  echo "$d"
}
d=$(maintainer_skill maintainer-no-flag '')
expect_fail "maintainer skill without internal: true" "$d" "lacks \`metadata: internal: true\`"
d=$(maintainer_skill maintainer-string-flag 'metadata:\n  internal: "true"\n')
expect_fail "maintainer skill with internal as a string" "$d" "lacks \`metadata: internal: true\`"
d=$(maintainer_skill maintainer-block-flag 'metadata:\n  # boolean on purpose\n  internal: true # keep\n')
expect_pass "maintainer skill with internal: true after a comment line" "$d"
d=$(maintainer_skill maintainer-flow-flag 'metadata: {internal: true}\n')
expect_pass "maintainer skill with flow-form internal: true" "$d"

# --- 6. spec §4.1 path containment ---
# Git Bash without developer mode copies instead of linking; skip on those platforms.
symlink_cases() {
  local d
  d=$(build_fixture escaping-symlink)
  ln -s /etc/hosts "$d/escape.json"
  git -C "$d" add -A
  expect_fail "symlink escaping the plugin root" "$d" "resolves outside the plugin root"

  # `..` parent traversal that string-prefix matching would accept.
  d=$(build_fixture dotdot-symlink)
  ln -s "skills/../.." "$d/escape"
  git -C "$d" add -A
  expect_fail "symlink to the root's parent via .." "$d" "resolves outside the plugin root"

  d=$(build_fixture dangling-symlink)
  ln -s ./nowhere.json "$d/dangling.json"
  git -C "$d" add -A
  expect_fail "dangling symlink" "$d" "does not resolve"

  # Without -z, git C-quotes non-ASCII paths and lstat silently misses them.
  d=$(build_fixture non-ascii-symlink)
  mkdir -p "$d/café"
  ln -s /etc/hosts "$d/café/escape.json"
  git -C "$d" add -A
  expect_fail "escaping symlink under a non-ASCII path" "$d" "resolves outside the plugin root"

  # A symlink inside the root is legal under §4.1.
  d=$(build_fixture contained-symlink)
  ln -s ./skills "$d/skills-alias"
  git -C "$d" add -A
  expect_pass "symlink contained in the plugin root is allowed" "$d"
}

if ln -s target "$tmp_root/.symlink-probe" 2>/dev/null && [ -L "$tmp_root/.symlink-probe" ]; then
  rm -f "$tmp_root/.symlink-probe"
  symlink_cases
else
  rm -f "$tmp_root/.symlink-probe"
  # Derive the skip count from symlink_cases itself.
  skipped=$(sed -n '/^symlink_cases/,/^}/p' "${BASH_SOURCE[0]}" | grep -cE '^\s*expect_(fail|pass) ')
  echo "SKIP [$skipped symlink containment cases]: this platform does not create real symlinks — run them on Linux/CI"
fi

# --- 7. one Agent Plugins root ---
d=$(build_fixture nested-spec-manifest)
mkdir -p "$d/nested"
cp "$d/plugin.json" "$d/nested/plugin.json"
git -C "$d" add -A
expect_fail "nested Agent Plugins manifest" "$d" "nested Agent Plugins manifest"

# Client-specific manifests nested anywhere are legal.
d=$(build_fixture nested-harness-manifest)
mkdir -p "$d/plugins/other-plugin/.claude-plugin"
printf '{\n  "name": "other",\n  "version": "1.0.0"\n}\n' > "$d/plugins/other-plugin/.claude-plugin/plugin.json"
git -C "$d" add -A
expect_pass "nested client-specific manifest is allowed" "$d"

# --- 8. AGENTS.md <-> skills/ ---
# Skill exists but isn't in AGENTS.md.
d=$(build_fixture skill-missing-from-agents)
mkdir -p "$d/skills/second-skill"
cp "$d/skills/example-skill/SKILL.md" "$d/skills/second-skill/SKILL.md"
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace(/^name: example-skill$/m,"name: second-skill"))' \
  "$d/skills/second-skill/SKILL.md"
relock "$d"
expect_fail "skill missing from AGENTS.md path list" "$d" "path list is missing 'second-skill'"

# Phantom entry in the path list.
d=$(build_fixture phantom-agents-pathlist)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/(example-skill.*SKILL\.md")/,"$1\n - phantom-skill -> \"skills/phantom-skill/SKILL.md\""))' \
  "$d/agents/AGENTS.md"
expect_fail "phantom in AGENTS.md path list" "$d" "path list references 'phantom-skill' but skills/phantom-skill does not exist"

# Phantom entry in <available_skills>.
d=$(build_fixture phantom-available-skills)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace("</available_skills>","phantom-skill: \x60Does not exist.\x60\n\n</available_skills>"))' \
  "$d/agents/AGENTS.md"
expect_fail "phantom in AGENTS.md available_skills" "$d" "<available_skills> references 'phantom-skill' but skills/phantom-skill does not exist"

# Path list label doesn't match the target directory.
d=$(build_fixture agents-label-target-mismatch)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace("example-skill -> \"skills/example-skill/SKILL.md\"",
             "example-skill -> \"skills/wrong-dir/SKILL.md\""))' \
  "$d/agents/AGENTS.md"
expect_fail "AGENTS.md label/target mismatch" "$d" "label 'example-skill' points to skills/wrong-dir/"

# Missing AGENTS.md entirely.
d=$(build_fixture missing-agents-md)
rm -rf "$d/agents"
expect_fail "missing AGENTS.md" "$d" "AGENTS.md is missing or unreadable"

# Missing <available_skills> block.
d=$(build_fixture missing-available-skills-block)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/<available_skills>[\s\S]*<\/available_skills>/,""))' \
  "$d/agents/AGENTS.md"
expect_fail "missing available_skills block" "$d" "has no <available_skills> block"

# --- 9. README.md skills table <-> skills/ ---
d=$(build_fixture skill-missing-from-readme)
mkdir -p "$d/skills/second-skill"
cp "$d/skills/example-skill/SKILL.md" "$d/skills/second-skill/SKILL.md"
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace(/^name: example-skill$/m,"name: second-skill"))' \
  "$d/skills/second-skill/SKILL.md"
# Add to AGENTS.md and the smoke tests so only the README check fires.
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/(example-skill.*SKILL\.md")/,"$1\n - second-skill -> \"skills/second-skill/SKILL.md\"")
    .replace("</available_skills>","second-skill: \x60Second test skill.\x60\n\n</available_skills>"))' \
  "$d/agents/AGENTS.md"
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")+"\n## \x60second-skill\x60\n\n### Scenario 1: it does the thing\n")' \
  "$d/tests/skills.md"
relock "$d"
expect_fail "skill missing from README table" "$d" "README.md skills table is missing 'second-skill'"

d=$(build_fixture phantom-readme-table)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace("<!-- END_SKILLS_TABLE -->","| **phantom-skill** | Does not exist | [SKILL.md](skills/phantom-skill/SKILL.md) |\n<!-- END_SKILLS_TABLE -->"))' \
  "$d/README.md"
expect_fail "phantom in README skills table" "$d" "README.md skills table references 'phantom-skill' but skills/phantom-skill does not exist"

# Row label and link target disagree — both name diffs pass, harnesses load the
# wrong file.
d=$(build_fixture readme-label-target-mismatch)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace("(skills/example-skill/SKILL.md)","(skills/wrong-dir/SKILL.md)"))' \
  "$d/README.md"
expect_fail "README row label/target mismatch" "$d" "row 'example-skill' links to skills/wrong-dir/"

# Row lost its link entirely — the target check must report that, not skip.
d=$(build_fixture readme-row-without-link)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(" [SKILL.md](skills/example-skill/SKILL.md) |"," |"))' \
  "$d/README.md"
expect_fail "README row without a SKILL.md link" "$d" "row 'example-skill' has no \[SKILL.md\]"

# Missing README.md entirely.
d=$(build_fixture missing-readme)
rm "$d/README.md"
git -C "$d" add -A
expect_fail "missing README.md" "$d" "README.md is missing or unreadable"

# Missing table markers.
d=$(build_fixture missing-table-markers)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/<!-- BEGIN_SKILLS_TABLE -->[\s\S]*<!-- END_SKILLS_TABLE -->/,""))' \
  "$d/README.md"
expect_fail "missing table markers" "$d" "has no <!-- BEGIN_SKILLS_TABLE -->"

# --- duplicate registrations (a Set would collapse these) ---
d=$(build_fixture duplicate-agents-pathlist)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/(example-skill.*SKILL\.md")/,"$1\n - example-skill -> \"skills/example-skill/SKILL.md\""))' \
  "$d/agents/AGENTS.md"
expect_fail "duplicate in AGENTS.md path list" "$d" "path list lists 'example-skill' more than once"

d=$(build_fixture duplicate-available-skills)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace("</available_skills>","example-skill: \x60Duplicate entry.\x60\n\n</available_skills>"))' \
  "$d/agents/AGENTS.md"
expect_fail "duplicate in AGENTS.md available_skills" "$d" "<available_skills> lists 'example-skill' more than once"

d=$(build_fixture duplicate-readme-table)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace("<!-- END_SKILLS_TABLE -->","| **example-skill** | Duplicate row | [SKILL.md](skills/example-skill/SKILL.md) |\n<!-- END_SKILLS_TABLE -->"))' \
  "$d/README.md"
expect_fail "duplicate row in README skills table" "$d" "README.md skills table lists 'example-skill' more than once"

# --- 10. tests/skills.md <-> skills/ ---
d=$(build_fixture skill-missing-from-smoke-tests)
mkdir -p "$d/skills/second-skill"
cp "$d/skills/example-skill/SKILL.md" "$d/skills/second-skill/SKILL.md"
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace(/^name: example-skill$/m,"name: second-skill"))' \
  "$d/skills/second-skill/SKILL.md"
# Register everywhere else so only the smoke-test check fires.
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace(/(example-skill.*SKILL\.md")/,"$1\n - second-skill -> \"skills/second-skill/SKILL.md\"")
    .replace("</available_skills>","second-skill: \x60Second test skill.\x60\n\n</available_skills>"))' \
  "$d/agents/AGENTS.md"
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace("<!-- END_SKILLS_TABLE -->","| **second-skill** | Second test skill | [SKILL.md](skills/second-skill/SKILL.md) |\n<!-- END_SKILLS_TABLE -->"))' \
  "$d/README.md"
relock "$d"
expect_fail "skill missing from tests/skills.md" "$d" "tests/skills.md is missing 'second-skill'"

d=$(build_fixture phantom-smoke-tests)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")+"\n## \x60phantom-skill\x60\n\n### Scenario 1: nope\n")' \
  "$d/tests/skills.md"
expect_fail "phantom in tests/skills.md" "$d" "tests/skills.md references 'phantom-skill' but skills/phantom-skill does not exist"

d=$(build_fixture duplicate-smoke-tests)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")+"\n## \x60example-skill\x60\n\n### Scenario 2: again\n")' \
  "$d/tests/skills.md"
expect_fail "duplicate heading in tests/skills.md" "$d" "tests/skills.md lists 'example-skill' more than once"

# A heading whose backtick is unclosed must be reported as that skill missing.
# When the name pattern spanned newlines it instead swallowed everything up to
# the next backtick, naming a multi-line blob as the phantom.
d=$(build_fixture smoke-tests-unclosed-backtick)
node -e 'const fs=require("fs"),f=process.argv[1];
  fs.writeFileSync(f,fs.readFileSync(f,"utf8")
    .replace("## \x60example-skill\x60","## \x60example-skill")
    +"\n## \x60later-heading\x60\n")' \
  "$d/tests/skills.md"
expect_fail "unclosed backtick in a tests/skills.md heading" "$d" "tests/skills.md is missing 'example-skill'"

d=$(build_fixture missing-smoke-tests)
rm "$d/tests/skills.md"
git -C "$d" add -A
expect_fail "missing tests/skills.md" "$d" "tests/skills.md is missing or unreadable"

# --- 11. legacy orq template variables ---
d=$(build_fixture legacy-template-var)
printf '\n- Available template variables: `{{log.input}}`, `{{log.output}}`\n' \
  >> "$d/skills/example-skill/SKILL.md"
git -C "$d" add -A
expect_fail "legacy orq template variable in skill markdown" "$d" "legacy orq template variable"

# A compatibility note is the one legitimate reason to name the old spelling.
d=$(build_fixture legacy-template-var-annotated)
printf '\n- Legacy `{{log.input}}` still resolves; write `{{input.user_query}}` in new evaluators.\n' \
  >> "$d/skills/example-skill/SKILL.md"
git -C "$d" add -A
node "$validator" "$d" --fix >/dev/null 2>&1
git -C "$d" add -A
expect_pass "legacy variable on a line marked legacy is allowed" "$d"

# Python keeps `{{log.*}}` on purpose — docstrings describing the bug that a
# legacy variable caused, and fixtures pinning backward compatibility.
d=$(build_fixture legacy-template-var-python)
printf '"""Judge reads {{log.output}}."""\n' > "$d/skills/example-skill/notes.py"
git -C "$d" add -A
node "$validator" "$d" --fix >/dev/null 2>&1
git -C "$d" add -A
expect_pass "legacy variable in a python file is not linted" "$d"

# --- 15. capability markers ---
req_case() { # <fixture-name> <text appended to the skill>
  local dd
  dd=$(build_fixture "$1")
  printf '%b' "$2" >> "$dd/skills/example-skill/SKILL.md"
  git -C "$dd" add -A
  node "$validator" "$dd" --fix >/dev/null 2>&1 || true
  git -C "$dd" add -A
  echo "$dd"
}
d=$(req_case req-ok '\n<!-- requires: experiments -->\nA block.\n<!-- /requires -->\n- A gated bullet. <!-- requires: evaluatorq -->\n')
expect_pass "balanced block and end-of-line marker pass" "$d"
d=$(req_case req-midline '\nGated text <!-- requires: experiments --> then more text.\n')
expect_fail "marker with text after it on the same line" "$d" "alone on its line or at the end"
d=$(req_case req-two '\nOne <!-- requires: experiments --> two <!-- requires: annotations -->\n')
expect_fail "two markers on one line" "$d" "alone on its line or at the end"
d=$(req_case req-open '\n<!-- requires: experiments -->\nNever closed.\n')
expect_fail "unbalanced open marker" "$d" "never closed"
d=$(req_case req-close '\nText.\n<!-- /requires -->\n')
expect_fail "stray close marker" "$d" "without an opening marker"
d=$(req_case req-close-mid '\nText <!-- /requires --> more.\n')
expect_fail "close marker mid-line" "$d" "must be alone on its line"
d=$(req_case req-unknown '\n- Gated. <!-- requires: not_a_capability -->\n')
expect_fail "unknown capability name" "$d" "unknown capability 'not_a_capability'"
d=$(req_case req-fence '\n```\n<!-- requires: not_a_capability -->\nmid <!-- requires: experiments --> line\n```\n')
expect_pass "markers inside a code fence are ignored" "$d"

# --- 16. internal ticket ids ---
# The id is spelled in two pieces so this file does not trip the check it tests.
d=$(req_case ticket-id "\nFixes RES""-123 for good.\n")
expect_fail "ticket id in skill markdown" "$d" "internal ticket id"
d=$(req_case ticket-bops "\nFixes BOPS""-123 for good.\n")
expect_fail "BOPS ticket id in skill markdown" "$d" "internal ticket id"
d=$(req_case ticket-none "\nMentions RESOLVE-12 and RES-x only.\n")
expect_pass "words that only look like a ticket id pass" "$d"

# --- 12. hardcoded reasoning-effort values ---
d=$(build_fixture hardcoded-effort)
printf '\n- Set `reasoning_effort="high"` on the judge.\n' \
  >> "$d/skills/example-skill/SKILL.md"
git -C "$d" add -A
expect_fail "hardcoded reasoning-effort value in skill markdown" "$d" "hardcoded reasoning-effort value"

# `none` / `off` are the documented way to send no reasoning parameter at all.
# That spelling is a sentinel, not a rung, so it does not rot and must pass.
d=$(build_fixture effort-sentinel)
printf '\n- Set `EVALUATORQ_REASONING_EFFORT` to `"none"` to omit the parameter.\n' \
  >> "$d/skills/example-skill/SKILL.md"
git -C "$d" add -A
node "$validator" "$d" --fix >/dev/null 2>&1
git -C "$d" add -A
expect_pass "the none/off opt-out spelling is allowed" "$d"

# The word alone is not the finding — only a quoted rung on a reasoning line is.
d=$(build_fixture effort-prose)
printf '\n- A `"high"` cardinality field is fine; so is high reasoning in prose.\n' \
  >> "$d/skills/example-skill/SKILL.md"
git -C "$d" add -A
node "$validator" "$d" --fix >/dev/null 2>&1
git -C "$d" add -A
expect_pass "a quoted value on a line that is not about reasoning effort is allowed" "$d"

# --- 13. tests/factual/<skill>.csv <-> skills/ (warning only) ---
d=$(build_fixture factual-missing)
expect_warn "skill with no factual CSV" "$d" "skills/example-skill has no tests/factual/example-skill.csv"

d=$(build_fixture factual-orphan)
mkdir -p "$d/tests/factual"
printf 'test_type,target,assertion,description\n' > "$d/tests/factual/example-skill.csv"
printf 'test_type,target,assertion,description\n' > "$d/tests/factual/gone-skill.csv"
expect_warn "factual CSV that names no skill" "$d" "tests/factual/gone-skill.csv names no skill"

# --- 14. eval cases per skill ---
d=$(build_fixture no-evals)
rm -rf "$d/tests/evals"
expect_fail "new skill without tests/evals/<skill>/" "$d" "a new skill ships with at least one"

# --- git-failure paths ---
d=$(build_fixture no-git)
rm -rf "$d/.git"
expect_pass "non-git tree skips the tracked-file checks" "$d"

d=$(build_fixture broken-git)
printf 'garbage' > "$d/.git/index"
expect_fail "broken git checkout" "$d" "sections 5-7 did not run"

if [ "$failures" -gt 0 ]; then
  echo
  echo "$failures test(s) failed"
  exit 1
fi
echo
if [ "$skipped" -gt 0 ]; then
  echo "all validate-skills.mjs negative tests passed ($skipped skipped on this platform)"
else
  echo "all validate-skills.mjs negative tests passed"
fi
