"""Offline tests for the factual tester: which CLI flags the bootstrap attributes
to which command, that the MCP schema checks fail when they should, and that
--new only previews rows a CSV lacks.

    uv run --no-project --with pytest --with jsonschema pytest tests/scripts -q
"""

from __future__ import annotations

import csv
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bootstrap_factual_tests as bootstrap
import run_factual_tests as runner

FENCE = "```"


def cli_flags(body: str) -> set[tuple[str, str]]:
    rows = bootstrap.Rows()
    bootstrap.extract_cli(body, rows)
    return {(target, flag) for kind, target, flag, _ in rows.as_list() if kind == "cli_flag"}


# --- flag attribution ---


def test_bullet_flag_belongs_to_the_sections_one_command() -> None:
    body = f"## Thread\n\n{FENCE}sh\norq traces conversation <id>\n{FENCE}\n\n- `--reasoning=false` drops reasoning.\n"
    assert ("traces conversation", "--reasoning") in cli_flags(body)


def test_command_below_the_flag_still_owns_it() -> None:
    body = "## Thread\n\n- `--max-chars` cuts each block.\n\nRun `orq traces conversation <id>`.\n"
    assert ("traces conversation", "--max-chars") in cli_flags(body)


def test_short_and_long_form_both_become_rows() -> None:
    body = "## Thread\n\n`orq traces conversation <id>`\n\n- `-i/--include` renders only these parts.\n"
    assert {("traces conversation", "-i"), ("traces conversation", "--include")} <= cli_flags(body)


def test_section_with_two_commands_attributes_no_bare_flag() -> None:
    body = "## Traces\n\n`orq traces conversation <id>` and `orq traces search`.\n\n- `--max-chars` cuts each block.\n"
    assert not any(flag == "--max-chars" for _, flag in cli_flags(body))


def test_bare_flag_does_not_cross_a_heading() -> None:
    body = "## Thread\n\n`orq traces conversation <id>`\n\n## Other\n\n- `--max-chars` cuts each block.\n"
    assert not any(flag == "--max-chars" for _, flag in cli_flags(body))


def test_hash_comment_in_a_code_fence_is_not_a_heading() -> None:
    body = f"## Thread\n\n{FENCE}sh\norq traces conversation <id>\n# a shell comment\n{FENCE}\n\n- `--max-chars` cuts each block.\n"
    assert ("traces conversation", "--max-chars") in cli_flags(body)


def test_negated_flag_is_skipped() -> None:
    body = "## Search\n\n`orq traces search`\n\nThere is no `-q` flag.\n"
    assert ("traces search", "-q") not in cli_flags(body)


# --- MCP schema checks ---


TOOLS = {
    "no_schema": {"name": "no_schema"},
    "null_schema": {"name": "null_schema", "inputSchema": None},
    "list_skills": {"inputSchema": {"type": "object", "properties": {"limit": {"type": "integer"}}}},
}


def run(monkeypatch: pytest.MonkeyPatch, test_type: str, target: str, assertion: str) -> runner.TestResult:
    factual = runner.FactualTestRunner()
    monkeypatch.setattr(factual, "_mcp_tools", lambda: TOOLS)
    return factual.run_test(runner.TestCase(skill="t", test_type=test_type, target=target, assertion=assertion, description=""))


# --- sdk_method: annotation-only attributes (lazy SDK sub-clients) ---


@pytest.mark.parametrize(("assertion", "status"), [("responses", "passed"), ("real_method", "passed"), ("missing", "failed")])
def test_sdk_method_sees_annotation_only_attributes(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, assertion: str, status: str
) -> None:
    # orq_ai_sdk.Orq declares sub-clients like `responses` as bare annotations and
    # loads them lazily, so hasattr on the class is False; the check must still pass.
    (tmp_path / "fake_sdk.py").write_text("class Base:\n    responses: int\n\nclass Orq(Base):\n    def real_method(self): ...\n")
    monkeypatch.setenv("PYTHONPATH", str(tmp_path))
    assert run(monkeypatch, "sdk_method", "fake_sdk.Orq", assertion).status == status


@pytest.mark.parametrize("test_type", ["mcp_tool_param", "mcp_tool_args"])
@pytest.mark.parametrize("target", ["no_schema", "null_schema"])
def test_missing_or_null_schema_fails_as_drift(monkeypatch: pytest.MonkeyPatch, test_type: str, target: str) -> None:
    assertion = "limit" if test_type == "mcp_tool_param" else "{}"
    result = run(monkeypatch, test_type, target, assertion)
    assert (result.status, result.error) == ("failed", f"{target} declares no inputSchema")


def test_tool_args_with_an_undeclared_name_fail(monkeypatch: pytest.MonkeyPatch) -> None:
    result = run(monkeypatch, "mcp_tool_args", "list_skills", '{"paginated": true}')
    assert (result.status, result.error) == ("failed", "list_skills has no parameter paginated")


def test_tool_args_with_a_wrong_type_fail(monkeypatch: pytest.MonkeyPatch) -> None:
    result = run(monkeypatch, "mcp_tool_args", "list_skills", '{"limit": "ten"}')
    assert (result.status, result.error) == ("failed", "'ten' is not of type 'integer'")


def test_valid_tool_args_pass(monkeypatch: pytest.MonkeyPatch) -> None:
    assert run(monkeypatch, "mcp_tool_args", "list_skills", '{"limit": 10}').status == "passed"


# --- v3 MCP checks (`orq mcp list` manifest plus the hosted-only tools) ---


V3_TOOLS = {
    "agents_retrieve": {"inputSchema": {"type": "object", "properties": {"agent_key": {"type": "string"}}}},
    "evals_all": {"inputSchema": {"type": "object", "properties": {"search": {"type": "string"}}}},  # a CLI before 12.29
}


@pytest.mark.parametrize(
    ("test_type", "target", "assertion", "status"),
    [
        ("mcp_v3_tool_exists", "agents_retrieve", "", "passed"),
        ("mcp_v3_tool_exists", "finder_search_entities", "", "passed"),  # hosted-only: not in the manifest
        ("mcp_v3_tool_exists", "get_agent", "", "failed"),
        ("mcp_v3_tool_param", "agents_retrieve", "agent_key", "passed"),
        ("mcp_v3_tool_param", "agents_retrieve", "key", "failed"),
        ("mcp_v3_tool_param", "get_agent", "key", "failed"),
        ("mcp_v3_tool_param", "finder_search_entities", "type", "skipped"),
        ("mcp_v3_tool_param", "agents_retrieve", "", "error"),
        ("mcp_v3_tool_exists", "evals_list", "", "passed"),  # listed under its other name
        ("mcp_v3_tool_param", "evals_list", "search", "passed"),
        ("mcp_v3_tool_param", "evals_list", "key", "failed"),
    ],
)
def test_v3_checks(monkeypatch: pytest.MonkeyPatch, test_type: str, target: str, assertion: str, status: str) -> None:
    factual = runner.FactualTestRunner()
    monkeypatch.setattr(factual, "v3_tools", lambda: V3_TOOLS)
    tc = runner.TestCase(skill="t", test_type=test_type, target=target, assertion=assertion, description="")
    assert factual.run_test(tc).status == status


@pytest.mark.parametrize("fake_orq", [None, "import sys\nsys.exit('unknown command mcp')\n"])
def test_v3_checks_skip_without_a_cli_that_has_orq_mcp(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, fake_orq: str | None) -> None:
    fake = tmp_path / "orq"
    if fake_orq:
        fake.write_text(f"#!{sys.executable}\n{fake_orq}")
        fake.chmod(0o755)
    monkeypatch.setattr(runner.FactualTestRunner, "_resolve", lambda self, name: str(fake) if fake_orq else None)
    factual = runner.FactualTestRunner()
    for test_type, assertion in (("mcp_v3_tool_exists", ""), ("mcp_v3_tool_param", "agent_key")):
        tc = runner.TestCase(skill="t", test_type=test_type, target="agents_retrieve", assertion=assertion, description="")
        assert factual.run_test(tc).status == "skipped"


@pytest.mark.parametrize("fake_orq", ["import sys\nsys.exit('boom')\n", "print('not a manifest')\n", None])
def test_v3_checks_error_when_orq_mcp_list_fails(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, fake_orq: str | None) -> None:
    fake = tmp_path / "orq"
    fake.write_text(f"#!{sys.executable}\n{fake_orq or ''}")
    fake.chmod(0o755)
    monkeypatch.setattr(runner.FactualTestRunner, "_resolve", lambda self, name: str(fake))
    if fake_orq is None:

        def hang(self: object, args: list[str]) -> None:
            raise subprocess.TimeoutExpired(args, 30)

        monkeypatch.setattr(runner.FactualTestRunner, "_run_orq", hang)
    tc = runner.TestCase(skill="t", test_type="mcp_v3_tool_exists", target="agents_retrieve", assertion="", description="")
    assert runner.FactualTestRunner().run_test(tc).status == "error"


def v3_rows(frontmatter: dict[str, str], body: str, v3: set[str] | None) -> tuple[set[tuple[str, str]], set[str]]:
    rows, unknown = bootstrap.Rows(), set()
    bootstrap.extract_mcp(frontmatter, body, rows, None, set())
    bootstrap.extract_mcp_v3(frontmatter, body, rows, v3, unknown)
    return {(kind, target) for kind, target, _, _ in rows.as_list()}, unknown


def test_bootstrap_splits_legacy_and_v3_tool_names() -> None:
    frontmatter = {"allowed-tools": "Bash, mcp__orq-workspace__get_agent, mcp__orq-workspace__agents_retrieve"}
    body = (
        "Read it with `get_agent` (v3: `agents_retrieve`, takes `agent_key`).\n"
        "Then `get_x` (v3: `gone_tool`). List evaluators with `evals_list`; set `display_name`.\n"
    )
    v3 = {"agents_retrieve", "evals_list"}
    rows, unknown = v3_rows(frontmatter, body, v3)
    assert rows == {("mcp_tool_exists", "get_agent"), ("mcp_v3_tool_exists", "agents_retrieve"), ("mcp_v3_tool_exists", "evals_list")}
    assert unknown == {"gone_tool"}
    # Without the manifest only the mcp__ name and the first name in each (v3: ...) count.
    rows, _ = v3_rows(frontmatter, body, None)
    assert {t for kind, t in rows if kind == "mcp_v3_tool_exists"} == {"agents_retrieve", "gone_tool"}


# --- cli_exit_code ---


@pytest.mark.parametrize(("assertion", "status"), [("2", "passed"), ("0", "failed"), ("", "error"), ("two", "error")])
def test_cli_exit_code_compares_the_exit_status(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, assertion: str, status: str
) -> None:
    fake = tmp_path / "orq"
    fake.write_text(f"#!{sys.executable}\nimport sys\nsys.exit(2 if sys.argv[1:] == ['bogus'] else 0)\n")
    fake.chmod(0o755)
    monkeypatch.setattr(runner.FactualTestRunner, "_resolve", lambda self, name: str(fake))
    assert run(monkeypatch, "cli_exit_code", "bogus", assertion).status == status


# --- bootstrap --new ---


def test_new_dry_run_lists_only_rows_the_csv_lacks(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    skill = tmp_path / "skills" / "demo"
    skill.mkdir(parents=True)
    (skill / "SKILL.md").write_text("## Search\n\n`orq traces search`\n\n- `--limit` caps rows.\n- `--json` prints JSON.\n", encoding="utf-8")
    monkeypatch.setattr(bootstrap, "SKILLS_DIR", tmp_path / "skills")
    monkeypatch.setattr(bootstrap, "FACTUAL_DIR", tmp_path / "factual")
    monkeypatch.delenv("ORQ_API_KEY", raising=False)
    rows = bootstrap.process_skill(skill, None, set())
    assert len(rows) >= 2
    (tmp_path / "factual").mkdir()
    with open(tmp_path / "factual" / "demo.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(bootstrap.REQUIRED_COLUMNS)
        w.writerow(rows[0])

    monkeypatch.setattr(sys, "argv", ["bootstrap", "--new", "--dry-run", "--skill", "demo"])
    bootstrap.main()

    out = capsys.readouterr().out
    assert f"demo: {len(rows) - 1} new tests" in out
    lines = set(out.splitlines())
    listed = [f"  {r[0]:20s} {r[1]}" + (f"  [{r[2]}]" if r[2] else "") for r in rows]
    assert listed[0] not in lines
    assert set(listed[1:]) <= lines
