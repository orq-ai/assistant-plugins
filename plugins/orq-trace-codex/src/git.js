import { execFileSync } from "node:child_process";
import path from "node:path";

export function getGitInfo(args, cwd, quietStatuses = [128]) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch (err) {
    if (quietStatuses.includes(err?.status) || err?.code === "ENOENT") return null;
    process.stderr.write(`[orq-trace] WARN: git ${args[0]} failed (cwd=${cwd}): ${err?.message}\n`);
    return null;
  }
}

export function getGitBranch(cwd) {
  return getGitInfo(["rev-parse", "--abbrev-ref", "HEAD"], cwd);
}

export function getRepoRelativeCwd(cwd) {
  const prefix = getGitInfo(["rev-parse", "--show-prefix"], cwd);
  if (prefix == null) return null;
  return prefix.replace(/\/$/, "") || ".";
}

export function getGitCommit(cwd) {
  return getGitInfo(["rev-parse", "HEAD"], cwd);
}

export function getUserIdentity(cwd) {
  if (process.env.ORQ_TRACE_USER) return process.env.ORQ_TRACE_USER;
  return getGitInfo(["config", "user.email"], cwd, [1, 128]);
}

export function getGitDirectory(cwd) {
  if (!cwd) return null;
  const gitDir = getGitInfo(["rev-parse", "--git-dir"], cwd);
  return gitDir ? path.resolve(cwd, gitDir) : null;
}

export function resolveCommitSha(cwd, ref) {
  const sha = getGitInfo(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], cwd, [1, 128]);
  return sha && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha) ? sha : null;
}

export function stripUrlCredentials(raw) {
  const value = (raw || "").trim();
  if (!value) return null;
  if (value.includes("://")) {
    try {
      const url = new URL(value);
      if (url.protocol === "file:") return null;
      // Rebuilt from the parts that name the repository: user info, query and
      // fragment can all carry a token.
      return `${url.protocol}//${url.host}${url.pathname}`.replace(/\/$/, "");
    } catch {
      return null;
    }
  }
  const scpLike = /^(?:[^@/\s]+@)?([^:/\s]{2,}):(?!\/\/)(.+)$/.exec(value);
  if (!scpLike) return null;
  return `ssh://${scpLike[1]}/${scpLike[2].replace(/^\/+/, "")}`;
}

export function getRemoteUrl(cwd) {
  return stripUrlCredentials(getGitInfo(["config", "--get", "remote.origin.url"], cwd, [1, 128]));
}

export function getCheckedOutBranch(cwd) {
  const branch = getGitBranch(cwd);
  return branch && branch !== "HEAD" ? branch : null;
}
