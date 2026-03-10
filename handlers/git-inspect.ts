import { spawn } from "node:child_process";
import path from "node:path";
import type { DeterministicHandler } from "../gate.js";
import { hasAnyPhrase } from "../utils/normalize.js";

type GitAction = "status" | "diff" | "changed_files";

function resolveRepoPath(message: string, workingDirectory: string): string {
  const quotedMatch = message.match(/["'`]([^"'`]+)["'`]/);
  const candidate = quotedMatch?.[1];
  if (!candidate) {
    return workingDirectory;
  }
  return path.isAbsolute(candidate) ? path.normalize(candidate) : path.resolve(workingDirectory, candidate);
}

function parseAction(message: string): GitAction | null {
  const lowered = message.toLowerCase();

  if (lowered.includes("changed files") || lowered.includes("files changed") || lowered.includes("return changed files")) {
    return "changed_files";
  }

  if (lowered.includes("git diff") || (lowered.includes("diff") && lowered.includes("git"))) {
    return "diff";
  }

  if (lowered.includes("git status") || (lowered.includes("status") && lowered.includes("git")) || lowered.includes("git changes")) {
    return "status";
  }

  return null;
}

function runGit(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout.trim());
        return;
      }
      reject(new Error(stderr.trim() || `git ${args.join(" ")} exited with code ${code}`));
    });
  });
}

function parseChangedFiles(statusOutput: string): string[] {
  return statusOutput
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^[A-Z?]{1,2}\s+/, ""))
    .map((line) => {
      const parts = line.split(" -> ");
      return parts[parts.length - 1] ?? line;
    });
}

export const gitInspectHandler: DeterministicHandler = {
  name: "git_inspect",
  matches(normalized, originalMessage) {
    if (!hasAnyPhrase(normalized, ["git", "diff", "status", "changes"])) {
      return false;
    }
    return parseAction(originalMessage) !== null;
  },
  async execute(context) {
    const action = parseAction(context.originalMessage);
    if (!action) {
      return "Git inspect skipped: the request was not specific enough.";
    }

    const repoPath = resolveRepoPath(context.originalMessage, context.workingDirectory);
    const repoRoot = await runGit(["rev-parse", "--show-toplevel"], repoPath);

    if (action === "status") {
      const output = await runGit(["status", "--short", "--branch"], repoRoot);
      return `Repository: ${repoRoot}\n${output}`;
    }

    if (action === "diff") {
      const output = await runGit(["diff", "--no-ext-diff", "--minimal"], repoRoot);
      return `Repository: ${repoRoot}\n${output || "No diff output."}`;
    }

    const statusOutput = await runGit(["status", "--short"], repoRoot);
    const files = parseChangedFiles(statusOutput);
    return files.length === 0
      ? `Repository: ${repoRoot}\nNo changed files.`
      : `Repository: ${repoRoot}\nChanged files:\n${files.join("\n")}`;
  },
};
