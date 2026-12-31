#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["orq-ai-sdk", "evaluatorq", "jsonschema"]
# ///
"""Factual test runner for orq skills.

Reads CSV test fixtures from tests/factual/<skill>.csv and executes
deterministic checks against the live environment. Outputs structured
JSON for CI integration.

Phase 1 test types (the mcp_* types need ORQ_API_KEY and skip without it):
  mcp_tool_exists    MCP server lists the named tool
  mcp_tool_param     MCP tool schema includes the named parameter
  mcp_tool_args      The arguments the skill shows (assertion = JSON object, blank
                     for none) validate against the tool's input schema, and every
                     key is a declared parameter
  mcp_v3_tool_exists The v3 orq MCP server lists the named tool. Checked against
                     `orq mcp list` (free, no key) plus the hosted-only tools in
                     V3_HOSTED_ONLY; skips when the orq CLI is missing or has no `orq mcp`
  mcp_v3_tool_param  The v3 tool's schema in `orq mcp list` includes the named
                     parameter. Skips for a hosted-only tool: its schema is not in the CLI
  sdk_import         Python import succeeds
  sdk_method         Python object has the named attribute
  sdk_signature      target is module.Class.method; the method's signature has the
                     named keyword parameter (assertion)
  cli_subcommand     `orq <subcommand> --help` resolves to that subcommand
  cli_flag           `orq <subcommand> --help` output mentions the flag
  cli_exit_code      `orq <target words>` exits with the code in the assertion. Only
                     for invocations that fail before any request is sent (unknown
                     command or flag), so no credentials are involved
  doc_url            curl returns 2xx/3xx (non-gating: reported, never fails the run)
  github_repo        The repo is public, so users of the skill can open it
  pypi_package       PyPI JSON API returns 200
  pypi_extra         PyPI metadata lists the extra (target package, assertion extra)
  npm_package        npm registry returns 200

For github_repo and the package types only "not found" is drift and fails the
run; an outage, rate limit or auth error skips the row with its reason.
github_repo also fails a repo that exists but is not public.

Usage (uv installs the latest orq-ai-sdk and evaluatorq, so SDK checks run against the
current release rather than whatever the caller's environment holds):
    uv run tests/scripts/run_factual_tests.py                    # all skills
    uv run tests/scripts/run_factual_tests.py --skill orq-cli    # one skill
    uv run tests/scripts/run_factual_tests.py --type sdk_import  # one type
    uv run tests/scripts/run_factual_tests.py --json             # CI output
"""

from __future__ import annotations

import argparse
import contextlib
import csv
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict, dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
FACTUAL_DIR = REPO_ROOT / "tests" / "factual"
MCP_URL = "https://my.orq.ai/v2/mcp"

PHASE1_TYPES = frozenset(
    {
        "mcp_tool_exists",
        "mcp_tool_param",
        "mcp_tool_args",
        "mcp_v3_tool_exists",
        "mcp_v3_tool_param",
        "sdk_import",
        "sdk_method",
        "sdk_signature",
        "cli_subcommand",
        "cli_flag",
        "cli_exit_code",
        "doc_url",
        "github_repo",
        "pypi_package",
        "pypi_extra",
        "npm_package",
    }
)

# Docs pages move and rate-limit too often for any failure to count as drift.
# The other third-party checks gate on "not found" only (see SkipCheck).
NON_GATING_TYPES = frozenset({"doc_url"})
# Types whose check reads the assertion; a blank one would pass vacuously.
ASSERTION_TYPES = frozenset(
    {"cli_exit_code", "cli_flag", "mcp_tool_param", "mcp_v3_tool_param", "pypi_extra", "sdk_method", "sdk_signature"}
)
# v3 tools only the hosted v3 server has: they are not API operations, so `orq mcp list`
# does not print them and their schemas cannot be checked here.
V3_HOSTED_ONLY = frozenset(
    {
        "finder_search_entities",
        "finder_list_directories",
        "finder_delete_entity",
        "deployments_retrieve",
        "deployments_create",
        "models_list_by_type",
        "analytics_query",
        "search_docs",
        "get_analytics_overview",
    }
)
NETWORK_RETRIES = 2
REQUIRED_COLUMNS = ("test_type", "target", "assertion", "description")


# One v3 tool under two names. `orq mcp` lists the key from CLI 12.29 on; hosted v3 and
# earlier CLI releases list the value. A row naming either passes when either is listed.
V3_RENAMED = {"evals_list": "evals_all"}
_V3_OTHER_NAME = V3_RENAMED | {v: k for k, v in V3_RENAMED.items()}


class SkipCheck(Exception):
    """The check could not run (no ORQ_API_KEY on a fork PR, a host outage), not drift."""


@dataclass
class TestCase:
    skill: str
    test_type: str
    target: str
    assertion: str
    description: str


@dataclass
class TestResult:
    skill: str
    test_type: str
    target: str
    assertion: str
    description: str
    status: str  # passed | failed | skipped | error
    duration_ms: float = 0.0
    error: str | None = None


# ---------------------------------------------------------------------------
# Minimal MCP client (Streamable HTTP)
# ---------------------------------------------------------------------------


class MCPClient:
    """List tools from an MCP server over Streamable HTTP.

    Uses curl subprocess to avoid OpenSSL DLL conflicts on some Windows
    environments.
    """

    def __init__(self, url: str, api_key: str) -> None:
        self.url = url
        self.api_key = api_key
        self.session_id: str | None = None
        self._tools: dict[str, dict] | None = None

    def _post(self, body: dict) -> dict | None:
        data = json.dumps(body)
        cmd = [
            "curl", "-s", "-X", "POST", self.url,
            "-H", "Content-Type: application/json",
            "-H", "Accept: application/json, text/event-stream",
            # The key goes in a config read from stdin, so it never shows in the process list.
            "-K", "-",
            "-D", "-",
            "-d", data,
        ]
        if self.session_id:
            cmd.extend(["-H", f"Mcp-Session-Id: {self.session_id}"])
        if os.environ.get("SSL_VERIFY", "1") == "0":
            cmd.append("-k")

        config = f'header = "Authorization: Bearer {self.api_key}"\n'
        result = subprocess.run(cmd, input=config, capture_output=True, timeout=30, text=True)
        if result.returncode != 0:
            raise RuntimeError(f"curl failed: {result.stderr.strip()[:200]}")

        raw = result.stdout
        headers_end = raw.find("\r\n\r\n")
        if headers_end == -1:
            headers_end = raw.find("\n\n")
        if headers_end == -1:
            return None

        headers_block = raw[:headers_end]
        body_text = raw[headers_end:].strip()

        for line in headers_block.split("\n"):
            if line.lower().startswith("mcp-session-id:"):
                self.session_id = line.split(":", 1)[1].strip()

        status_parts = headers_block.split("\n", 1)[0].split()
        status = status_parts[1] if len(status_parts) > 1 else "?"
        if not status.startswith("2"):
            raise RuntimeError(f"MCP HTTP {status}: {body_text[:200]}")

        if not body_text:
            return None

        if "text/event-stream" in headers_block.lower():
            payload = None
            for line in reversed(body_text.split("\n")):
                if line.startswith("data:"):
                    payload = json.loads(line[5:].strip())
                    break
        else:
            payload = json.loads(body_text)

        if isinstance(payload, dict) and payload.get("error"):
            raise RuntimeError(f"MCP error: {payload['error']}")
        return payload

    def list_tools(self) -> dict[str, dict]:
        if self._tools is not None:
            return self._tools

        self._post(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "capabilities": {},
                    "clientInfo": {"name": "factual-test-runner", "version": "1.0.0"},
                },
            }
        )
        self._post({"jsonrpc": "2.0", "method": "notifications/initialized"})

        # Follow nextCursor: a tool past the first page is not drift.
        tools: list[dict] = []
        params: dict = {}
        for request_id in range(2, 102):
            resp = self._post({"jsonrpc": "2.0", "id": request_id, "method": "tools/list", "params": params})
            result = (resp or {}).get("result", {})
            tools.extend(result.get("tools", []))
            cursor = result.get("nextCursor")
            if not cursor:
                break
            params = {"cursor": cursor}
        self._tools = {t["name"]: t for t in tools}
        return self._tools


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------


def _usage_token_accepts(usage_tok: str, word: str, first: bool) -> bool:
    """Does one Usage-line token accept the word the skill wrote in that position?

    Exact name; a fixed choice (`[json|yaml|table]`); or, past the first word, a
    positional placeholder (`trace-id`, `<id>`) that takes a literal value. The
    placeholders `[command]` and `[flags]` mean the CLI did not resolve the word.
    """
    if usage_tok == word:
        return True
    if "|" in usage_tok:
        return word in usage_tok.strip("[]<>").split("|")
    return not first and usage_tok not in ("[command]", "[flags]") and not usage_tok.startswith("[")


# argv: module, name. Exits 0 if the module's source defines or imports the name at
# top level, without executing the module.
_STATIC_NAME_CHECK = """
import ast, importlib.util, sys
module, name = sys.argv[1:3]
spec = importlib.util.find_spec(module)
if spec is None or not spec.origin or not spec.origin.endswith(".py"):
    sys.exit(f"module {module} not found")
tree = ast.parse(open(spec.origin, encoding="utf-8").read())
names = set()
for node in tree.body:
    if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
        names.add(node.name)
    elif isinstance(node, (ast.Import, ast.ImportFrom)):
        names.update(a.asname or a.name.split(".")[0] for a in node.names)
    elif isinstance(node, ast.Assign):
        names.update(t.id for t in node.targets if isinstance(t, ast.Name))
sys.exit(0 if name in names else f"{name} not defined in {module}")
"""


def _which(name: str) -> str | None:
    """Resolve a command name to its full path (handles .cmd/.bat on Windows)."""
    return shutil.which(name)


class FactualTestRunner:
    def __init__(self) -> None:
        self._mcp: MCPClient | None = None
        self._mcp_err: str | None = None
        self._tool_cache: dict[str, str | None] = {}
        self._v3: dict[str, dict] | None = None
        self._v3_err: str | None = None

    @property
    def mcp(self) -> MCPClient | None:
        if self._mcp is not None:
            return self._mcp
        if self._mcp_err is not None:
            return None
        api_key = os.environ.get("ORQ_API_KEY")
        if not api_key:
            self._mcp_err = "ORQ_API_KEY not set"
            return None
        try:
            client = MCPClient(MCP_URL, api_key)
            client.list_tools()
            self._mcp = client
            return client
        except Exception as e:
            self._mcp_err = str(e)
            return None

    # -- loading --

    def load_tests(self, skill: str | None = None) -> list[TestCase]:
        pattern = f"{skill}.csv" if skill else "*.csv"
        tests: list[TestCase] = []
        for csv_path in sorted(FACTUAL_DIR.glob(pattern)):
            skill_name = csv_path.stem
            with open(csv_path, newline="", encoding="utf-8") as f:
                reader = csv.DictReader(f)
                missing = [c for c in REQUIRED_COLUMNS if c not in (reader.fieldnames or [])]
                if missing:
                    raise ValueError(f"{csv_path.name}: missing column(s) {', '.join(missing)}")
                for row in reader:
                    tests.append(
                        TestCase(
                            skill=skill_name,
                            test_type=row["test_type"],
                            target=row["target"],
                            assertion=row.get("assertion", ""),
                            description=row.get("description", ""),
                        )
                    )
        return tests

    # -- dispatcher --

    def run_test(self, tc: TestCase) -> TestResult:
        start = time.monotonic()
        # A mistyped test_type is a broken reviewed row: report it rather than drop it.
        if tc.test_type not in PHASE1_TYPES:
            return TestResult(**vars(tc), status="error", error=f"unknown test_type '{tc.test_type}'")
        if tc.test_type in ASSERTION_TYPES and not tc.assertion.strip():
            return TestResult(**vars(tc), status="error", error=f"{tc.test_type} row has an empty assertion")
        handler = getattr(self, f"_check_{tc.test_type}")
        try:
            passed, error = handler(tc.target, tc.assertion)
            status = "passed" if passed else "failed"
        except SkipCheck as e:
            status, error = "skipped", str(e)
        except Exception as e:
            status, error = "error", str(e)
        duration = (time.monotonic() - start) * 1000
        return TestResult(**vars(tc), status=status, duration_ms=round(duration, 1), error=error if status != "passed" else None)

    # -- test type implementations --

    def _mcp_tools(self) -> dict[str, dict]:
        client = self.mcp
        if client is None:
            if not os.environ.get("ORQ_API_KEY"):
                raise SkipCheck("ORQ_API_KEY not set")
            raise RuntimeError(f"MCP unavailable: {self._mcp_err}")
        return client.list_tools()

    def _check_mcp_tool_exists(self, target: str, _assertion: str) -> tuple[bool, str | None]:
        tools = self._mcp_tools()
        if target in tools:
            return True, None
        available = ", ".join(sorted(tools)[:15])
        return False, f"tool '{target}' not found (have: {available})"

    def _check_mcp_tool_param(self, target: str, assertion: str) -> tuple[bool, str | None]:
        tools = self._mcp_tools()
        if target not in tools:
            return False, f"tool '{target}' not found"
        schema = tools[target].get("inputSchema")
        if not isinstance(schema, dict):
            return False, f"{target} declares no inputSchema"
        props = schema.get("properties", {})
        if assertion in props:
            return True, None
        return False, f"param '{assertion}' not in {target} (have: {', '.join(sorted(props))})"

    def _check_mcp_tool_args(self, target: str, assertion: str) -> tuple[bool, str | None]:
        import jsonschema  # not at top level: bootstrap imports this module without the script's deps

        arguments = json.loads(assertion or "{}")
        if not isinstance(arguments, dict):
            raise TypeError(f"assertion must be a JSON object, got {type(arguments).__name__}")
        tools = self._mcp_tools()
        if target not in tools:
            return False, f"tool '{target}' not found"
        schema = tools[target].get("inputSchema")
        # MCP requires inputSchema; without one an empty schema would pass any blank row.
        # An empty `properties` is fine: that is a tool that takes no arguments.
        if not isinstance(schema, dict):
            return False, f"{target} declares no inputSchema"
        # The server ignores keys it does not declare, so a live call would accept them.
        unknown = sorted(set(arguments) - set(schema.get("properties", {})))
        if unknown:
            return False, f"{target} has no parameter {', '.join(unknown)}"
        errors = sorted(jsonschema.Draft202012Validator(schema).iter_errors(arguments), key=str)
        if errors:
            return False, "; ".join(e.message for e in errors)[:300]
        return True, None

    def v3_tools(self) -> dict[str, dict]:
        """The v3 tool manifest from `orq mcp list`, read once.

        Skips without a CLI that has it. A CLI that has it and fails is drift, so that raises
        RuntimeError and the rows become errors.
        """
        if self._v3 is None and self._v3_err is None:
            try:
                result = self._run_orq(["mcp", "list"])
            except (subprocess.TimeoutExpired, OSError) as exc:
                self._v3_err = RuntimeError(f"`orq mcp list` did not run: {exc}")
            else:
                if isinstance(result, str):
                    self._v3_err = SkipCheck(result)
                elif result.returncode != 0 and re.search(r'unknown command "?mcp\b', result.stderr):
                    self._v3_err = SkipCheck("this orq CLI has no `orq mcp`; update it")
                else:
                    try:
                        if result.returncode != 0:
                            raise ValueError
                        self._v3 = {t["name"]: t for t in json.loads(result.stdout)}
                    except (ValueError, KeyError, TypeError):
                        self._v3_err = RuntimeError(
                            f"`orq mcp list` printed no tool manifest (exit {result.returncode}): {result.stderr.strip()[:200]}"
                        )
        if self._v3 is None:
            raise self._v3_err
        return self._v3

    def _check_mcp_v3_tool_exists(self, target: str, _assertion: str) -> tuple[bool, str | None]:
        tools = self.v3_tools()
        if target in V3_HOSTED_ONLY or target in tools or _V3_OTHER_NAME.get(target) in tools:
            return True, None
        return False, f"v3 tool '{target}' not in `orq mcp list` nor a hosted-only tool"

    def _check_mcp_v3_tool_param(self, target: str, assertion: str) -> tuple[bool, str | None]:
        tools = self.v3_tools()
        if target not in tools and _V3_OTHER_NAME.get(target) in tools:
            target = _V3_OTHER_NAME[target]
        if target not in tools:
            if target in V3_HOSTED_ONLY:
                raise SkipCheck("hosted-only v3 tool: its schema is not in `orq mcp list`")
            return False, f"v3 tool '{target}' not in `orq mcp list`"
        props = (tools[target].get("inputSchema") or {}).get("properties", {})
        if assertion in props:
            return True, None
        return False, f"param '{assertion}' not in {target} (have: {', '.join(sorted(props))})"

    def _check_sdk_import(self, target: str, _assertion: str) -> tuple[bool, str | None]:
        parts = target.rsplit(".", 1)
        stmt = f"from {parts[0]} import {parts[1]}" if len(parts) == 2 else f"import {parts[0]}"
        result = subprocess.run([sys.executable, "-c", stmt], capture_output=True, timeout=30, text=True)
        if result.returncode == 0:
            return True, None
        last_line = result.stderr.strip().split("\n")[-1] if result.stderr else "unknown error"
        if len(parts) == 2 and ("ModuleNotFoundError" in last_line or "ImportError" in last_line):
            # An integration module behind an extra (`evaluatorq[langgraph]`) imports a
            # framework we do not install; read its source instead of importing it.
            static = subprocess.run([sys.executable, "-c", _STATIC_NAME_CHECK, *parts], capture_output=True, timeout=30, text=True)
            if static.returncode == 0:
                return True, None
            return False, f"{last_line} (static check: {static.stderr.strip().splitlines()[-1] if static.stderr else 'failed'})"
        return False, last_line

    def _check_sdk_method(self, target: str, assertion: str) -> tuple[bool, str | None]:
        parts = target.rsplit(".", 1)
        if len(parts) != 2:
            return False, f"bad target '{target}' (want module.Class)"
        module, cls = parts
        # Lazy SDK sub-clients exist only as annotations. inspect.get_annotations, not
        # vars(c)['__annotations__'], which Python 3.14 (PEP 649) no longer populates.
        stmt = (
            "import inspect; "
            f"from {module} import {cls}; "
            f"ok = hasattr({cls}, '{assertion}') or any("
            f"'{assertion}' in inspect.get_annotations(c) for c in {cls}.__mro__); "
            f"raise SystemExit(0 if ok else 'no attribute {assertion} on {cls}')"
        )
        result = subprocess.run([sys.executable, "-c", stmt], capture_output=True, timeout=30, text=True)
        if result.returncode == 0:
            return True, None
        last_line = result.stderr.strip().split("\n")[-1] if result.stderr else "unknown error"
        return False, last_line

    def _check_sdk_signature(self, target: str, assertion: str) -> tuple[bool, str | None]:
        parts = target.rsplit(".", 2)
        if len(parts) != 3:
            return False, f"bad target '{target}' (want module.Class.method)"
        module, cls, method = parts
        stmt = (
            "import inspect; "
            f"from {module} import {cls}; "
            f"m = getattr({cls}, '{method}', None); "
            f"m is None and exit('no method {method} on {cls}'); "
            f"params = inspect.signature(m).parameters; "
            f"'{assertion}' in params or exit("
            f"'{assertion} not a parameter of {method} (have: ' + ', '.join(params) + ')')"
        )
        result = subprocess.run([sys.executable, "-c", stmt], capture_output=True, timeout=30, text=True)
        if result.returncode == 0:
            return True, None
        last_line = result.stderr.strip().split("\n")[-1] if result.stderr else "unknown error"
        return False, last_line

    def _resolve(self, name: str) -> str | None:
        if name not in self._tool_cache:
            self._tool_cache[name] = _which(name)
        return self._tool_cache[name]

    def _run_orq(self, args: list[str]) -> subprocess.CompletedProcess[str] | str:
        """Run `orq <args>` under an empty home, so no profile or session is read.

        Returns the finished process, or an error string when orq is not on PATH.
        """
        orq = self._resolve("orq")
        if orq is None:
            return "orq CLI not on PATH"
        with tempfile.TemporaryDirectory() as home:
            env = {**os.environ, "HOME": home, "USERPROFILE": home}
            for key in ("ORQ_API_KEY", "ORQ_TOKEN", "ORQ_PROFILE"):
                env.pop(key, None)
            return subprocess.run(
                [orq, *args], stdin=subprocess.DEVNULL, capture_output=True, timeout=30, text=True, env=env
            )

    def _orq_help(self, target: str) -> tuple[str | None, str | None]:
        """Return (help text, None) if `orq <target>` resolves, else (None, error).

        The CLI prints the parent's help and exits 0 for an unknown child
        (`orq traces bogus --help`), so the exit code proves nothing. The
        Usage line (`orq traces get trace-id [flags]`) starts with the path
        that actually resolved, under its canonical name; the target may use
        an alias listed under `Aliases:` for its last word.
        """
        words = target.split()
        result = self._run_orq([*words, "--help"])
        if isinstance(result, str):
            return None, result
        if result.returncode != 0:
            return None, f"exit {result.returncode}: {result.stderr.strip()[:200]}"
        lines = result.stdout.splitlines()
        usage = next((lines[i + 1].split() for i, line in enumerate(lines[:-1]) if line.strip() == "Usage:"), None)
        if not usage:
            return None, "no Usage line in help output"
        resolved = usage[1 : 1 + len(words)]
        if len(resolved) == len(words) and all(
            _usage_token_accepts(u, w, first=i == 0) for i, (u, w) in enumerate(zip(resolved, words))
        ):
            return result.stdout, None
        aliases = next(
            (lines[i + 1].replace(",", " ").split() for i, line in enumerate(lines[:-1]) if line.strip() == "Aliases:"),
            [],
        )
        if resolved[:-1] == words[:-1] and words[-1] in aliases:
            return result.stdout, None
        return None, f"not a subcommand, CLI resolved `{' '.join(usage[1:])}`"

    def _check_cli_subcommand(self, target: str, _assertion: str) -> tuple[bool, str | None]:
        help_text, error = self._orq_help(target)
        return help_text is not None, error

    def _check_cli_flag(self, target: str, assertion: str) -> tuple[bool, str | None]:
        help_text, error = self._orq_help(target)
        if help_text is None:
            return False, error
        if re.search(rf"(?<![\w-]){re.escape(assertion)}(?![\w-])", help_text):
            return True, None
        return False, f"'{assertion}' not in help output"

    def _check_cli_exit_code(self, target: str, assertion: str) -> tuple[bool, str | None]:
        want = int(assertion)
        result = self._run_orq(target.split())
        if isinstance(result, str):
            return False, result
        if result.returncode == want:
            return True, None
        return False, f"exit {result.returncode}, want {want}: {result.stderr.strip()[:200]}"

    def _check_doc_url(self, target: str, _assertion: str) -> tuple[bool, str | None]:
        cmd = ["curl", "-sL", "--retry", str(NETWORK_RETRIES), "--max-time", "10", "-o", os.devnull, "-w", "%{http_code}", target]
        if os.environ.get("SSL_VERIFY", "1") == "0":
            cmd.insert(1, "-k")
        try:
            result = subprocess.run(cmd, capture_output=True, timeout=45, text=True)
            if result.returncode != 0:
                return False, f"curl exit {result.returncode}: {result.stderr.strip()[:200]}"
            code = int(result.stdout.strip())
            if code < 400:
                return True, None
            return False, f"HTTP {code}"
        except FileNotFoundError:
            return False, "curl not on PATH"
        except ValueError:
            return False, f"unexpected curl output: {result.stdout.strip()[:50]}"

    def _check_github_repo(self, target: str, _assertion: str) -> tuple[bool, str | None]:
        gh = self._resolve("gh")
        if gh is None:
            raise SkipCheck("gh CLI not on PATH")
        result = subprocess.run(
            [gh, "repo", "view", target, "--json", "visibility", "-q", ".visibility"],
            capture_output=True,
            timeout=30,
            text=True,
        )
        # The skill ships to users, so the repo must be public, whatever this token can read.
        if result.returncode == 0:
            visibility = result.stdout.strip()
            return (True, None) if visibility == "PUBLIC" else (False, f"{target} is {visibility.lower()}")
        error = result.stderr.strip()[:200]
        if "Could not resolve to a Repository" in error:
            # gh says this for an absent repo and for one the token cannot read;
            # an anonymous request tells them apart.
            code, _ = self._registry_get(f"https://api.github.com/repos/{target}")
            return (True, None) if code == 200 else (False, error)
        raise SkipCheck(error)

    def _registry_get(self, url: str, read_body: bool = False) -> tuple[int, str]:
        """GET a public URL: (status, body). Anything but 200 or 404 is not an
        answer about the target, so it skips the row instead of failing it.
        The body is discarded (empty string) unless read_body is set."""
        cmd = ["curl", "-s", "--retry", str(NETWORK_RETRIES), "--max-time", "10", "-w", "\n%{http_code}", url]
        if not read_body:
            cmd[1:1] = ["-o", os.devnull]
        if os.environ.get("SSL_VERIFY", "1") == "0":
            cmd.insert(1, "-k")
        try:
            result = subprocess.run(cmd, capture_output=True, timeout=45, text=True, encoding="utf-8")
        except FileNotFoundError:
            raise SkipCheck("curl not on PATH") from None
        if result.returncode != 0:
            raise SkipCheck(f"curl exit {result.returncode}: {result.stderr.strip()[:200]}")
        body, _, code = result.stdout.rpartition("\n")
        if code not in ("200", "404"):
            raise SkipCheck(f"{url}: HTTP {code}")
        return int(code), body

    def _check_pypi_extra(self, target: str, assertion: str) -> tuple[bool, str | None]:
        code, body = self._registry_get(f"https://pypi.org/pypi/{target}/json", read_body=True)
        if code == 404:
            return False, f"'{target}' not on PyPI"
        try:
            extras = json.loads(body)["info"].get("provides_extra") or []
        except (ValueError, KeyError) as e:
            raise SkipCheck(f"unreadable PyPI metadata for {target}: {e!r}") from None
        if assertion in extras:
            return True, None
        return False, f"extra '{assertion}' not in {target} (have: {', '.join(extras)})"

    def _check_npm_package(self, target: str, _assertion: str) -> tuple[bool, str | None]:
        code, _ = self._registry_get(f"https://registry.npmjs.org/{target}")
        return (True, None) if code == 200 else (False, f"'{target}' not on npm")

    def _check_pypi_package(self, target: str, _assertion: str) -> tuple[bool, str | None]:
        code, _ = self._registry_get(f"https://pypi.org/pypi/{target}/json")
        return (True, None) if code == 200 else (False, f"'{target}' not on PyPI")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def main() -> None:
    parser = argparse.ArgumentParser(description="Run factual tests for orq skills")
    parser.add_argument("--skill", help="Test one skill only")
    parser.add_argument("--type", dest="test_type", choices=sorted(PHASE1_TYPES), help="Run one test type only")
    parser.add_argument("--json", dest="json_output", action="store_true", help="JSON output")
    parser.add_argument("--parallel", type=int, default=4, help="Max parallel workers")
    args = parser.parse_args()

    runner = FactualTestRunner()
    # A header-only CSV is a reviewed "nothing to check" and passes; only a
    # skill with no CSV at all (or a typo in --skill) is an error.
    if args.skill and not (FACTUAL_DIR / f"{args.skill}.csv").exists():
        print(f"No tests/factual/{args.skill}.csv.", file=sys.stderr)
        sys.exit(1)
    tests = runner.load_tests(skill=args.skill)
    if args.test_type:
        tests = [t for t in tests if t.test_type == args.test_type]
    # Connect once before fanning out, so worker threads share one client
    # instead of racing to create it.
    if any(t.test_type.startswith("mcp_tool") for t in tests):
        _ = runner.mcp
    if any(t.test_type.startswith("mcp_v3_") for t in tests):
        with contextlib.suppress(SkipCheck, RuntimeError):
            runner.v3_tools()

    results: list[TestResult] = []
    with ThreadPoolExecutor(max_workers=args.parallel) as pool:
        futures = {pool.submit(runner.run_test, tc): tc for tc in tests}
        for fut in as_completed(futures):
            results.append(fut.result())

    results.sort(key=lambda r: (r.skill, r.test_type, r.target))

    gating = [r for r in results if r.test_type not in NON_GATING_TYPES]
    summary = {
        "total": len(results),
        "passed": sum(1 for r in results if r.status == "passed"),
        "failed": sum(1 for r in gating if r.status == "failed"),
        "errors": sum(1 for r in gating if r.status == "error"),
        "non_gating_failed": sum(
            1 for r in results if r.test_type in NON_GATING_TYPES and r.status in ("failed", "error")
        ),
        "skipped": sum(1 for r in results if r.status == "skipped"),
    }

    if args.json_output:
        print(json.dumps({"summary": summary, "results": [asdict(r) for r in results]}, indent=2))
    else:
        cur_skill = None
        for r in results:
            if r.skill != cur_skill:
                cur_skill = r.skill
                print(f"\n{cur_skill}")
            icon = {"passed": "+", "failed": "x", "skipped": "o", "error": "!"}[r.status]
            label = r.description
            if r.target and r.target not in label:
                label = f"{label} [{r.target}]"
            print(f"  [{icon}] {r.test_type}: {label} ({r.duration_ms:.0f}ms)")
            if r.error:
                print(f"      {r.error}")
        print(f"\n{summary['passed']}/{summary['total']} passed", end="")
        if summary["failed"]:
            print(f", {summary['failed']} failed", end="")
        if summary["skipped"]:
            print(f", {summary['skipped']} skipped", end="")
        if summary["errors"]:
            print(f", {summary['errors']} errors", end="")
        if summary["non_gating_failed"]:
            print(f", {summary['non_gating_failed']} non-gating ({', '.join(sorted(NON_GATING_TYPES))})", end="")
        print()

    # Skipped rows measured nothing: say so loudly, so a missing secret or a
    # host outage does not hide behind a green run.
    if summary["skipped"]:
        reasons: dict[str, int] = {}
        for r in results:
            if r.status == "skipped":
                reasons[r.error or "?"] = reasons.get(r.error or "?", 0) + 1
        print(f"warning: {summary['skipped']} of {summary['total']} rows skipped, not checked:", file=sys.stderr)
        for reason, n in sorted(reasons.items(), key=lambda kv: -kv[1]):
            print(f"  {n:4d}  {reason}", file=sys.stderr)

    # A full run that loads nothing means tests/factual/ is gone or unreadable.
    if not results and not args.skill and not args.test_type:
        print("error: no factual rows loaded from tests/factual/", file=sys.stderr)
        sys.exit(1)
    sys.exit(1 if summary["failed"] or summary["errors"] else 0)


if __name__ == "__main__":
    main()
