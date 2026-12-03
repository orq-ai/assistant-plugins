const COMMIT_COMMAND = /\bgit\b[^|;&\n]*?\bcommit\b/;
const PUSH_COMMAND = /\bgit\b[^|;&\n]*?\bpush\b/;
const PULL_REQUEST_COMMAND = /\bgh\s+pr\s+create\b/;
const COMMIT_SUMMARY_LINE = /^\[[^\]\n]* ([0-9a-f]{7,64})\]/gm;
const PULL_REQUEST_URL = /https?:\/\/[^\s/"'<>]+\/[\w.-]+\/[\w.-]+\/pull\/\d+/;
// Codex hands PostToolUse only the command's output, with no exit code, so a
// failed push is recognised by git's own failure lines.
const GIT_FAILURE_LINE = /^(?:fatal|error): /m;
const TICKET_IDENTIFIER = /^[A-Z][A-Z0-9]+-\d+$/;
const LINEAR_TOOL = /^mcp__.*linear/i;
const MAX_TICKETS_PER_CALL = 5;
const MAX_COMMITS_PER_CALL = 5;

export function commandMatchesKind(kind, command) {
  if (typeof command !== "string") return false;
  if (kind === "commit") return COMMIT_COMMAND.test(command);
  if (kind === "push") return PUSH_COMMAND.test(command);
  if (kind === "pr") return PULL_REQUEST_COMMAND.test(command);
  return false;
}

export function isLinearTool(toolName) {
  return typeof toolName === "string" && LINEAR_TOOL.test(toolName);
}

export function bashOutput(toolResponse) {
  if (typeof toolResponse === "string") return toolResponse;
  if (!toolResponse || typeof toolResponse !== "object") return "";
  return [toolResponse.stdout, toolResponse.stderr, toolResponse.output]
    .filter((part) => typeof part === "string")
    .join("\n");
}

export function commitShortShas(output) {
  const found = [];
  for (const match of output.matchAll(COMMIT_SUMMARY_LINE)) {
    if (!found.includes(match[1])) found.push(match[1]);
  }
  return found.slice(0, MAX_COMMITS_PER_CALL);
}

export function gitCommandFailed(output) {
  return GIT_FAILURE_LINE.test(output);
}

export function pullRequestUrl(output) {
  return PULL_REQUEST_URL.exec(output)?.[0] ?? null;
}

function parseJsonText(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function structuredResponses(toolResponse) {
  if (typeof toolResponse === "string") return [parseJsonText(toolResponse)];
  if (Array.isArray(toolResponse)) {
    return toolResponse.flatMap((block) => structuredResponses(block?.type === "text" ? block.text : block));
  }
  if (toolResponse && typeof toolResponse === "object") {
    return toolResponse.content !== undefined && Array.isArray(toolResponse.content)
      ? structuredResponses(toolResponse.content)
      : [toolResponse];
  }
  return [];
}

function identifierFields(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return [];
  return [record.identifier, record.id, record.issueId, record.issue?.identifier, record.issue?.id];
}

export function linearTicketIds(toolInput, toolResponse) {
  const candidates = [
    ...identifierFields(toolInput),
    ...structuredResponses(toolResponse).flatMap(identifierFields),
  ];
  const ids = [];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && TICKET_IDENTIFIER.test(candidate) && !ids.includes(candidate)) {
      ids.push(candidate);
    }
  }
  return ids.slice(0, MAX_TICKETS_PER_CALL);
}
