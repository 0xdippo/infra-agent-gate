import { spawn } from "node:child_process";
import path from "node:path";
import type { DeterministicHandler } from "../gate.js";
import { hasAnyPhrase } from "../utils/normalize.js";

type ShellAction = {
  display: string;
  command: "ls" | "df" | "du" | "ps" | "netstat" | "lsof";
  args: string[];
};

const BLOCKED_TERMS = ["rm", "sudo", "kill", "shutdown", "reboot"];

function cleanValue(value: string): string {
  return value.trim().replace(/^["'`]|["'`]$/g, "");
}

function resolvePathFromMessage(message: string, workingDirectory: string): string | null {
  const match = message.match(
    /(?:for|of|in)\s+(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([~./a-zA-Z0-9_-][^\s]*))/i,
  );
  const value = [match?.[1], match?.[2], match?.[3], match?.[4]].find(Boolean);
  if (!value) {
    return null;
  }

  const cleaned = cleanValue(value);
  return path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(workingDirectory, cleaned);
}

function parseAction(message: string, workingDirectory: string): ShellAction | null {
  const lowered = message.toLowerCase();
  if (BLOCKED_TERMS.some((term) => lowered.includes(term))) {
    return null;
  }

  const portMatch = lowered.match(/\b(\d{2,5})\b/);
  const pathTarget = resolvePathFromMessage(message, workingDirectory);

  if (lowered.includes("open files") || lowered.includes("which process uses")) {
    if (portMatch?.[1]) {
      return {
        display: `lsof -nP -iTCP:${portMatch[1]}`,
        command: "lsof",
        args: ["-nP", `-iTCP:${portMatch[1]}`],
      };
    }

    return {
      display: "lsof",
      command: "lsof",
      args: [],
    };
  }

  if (lowered.includes("port") || lowered.includes("listening") || lowered.includes("network")) {
    if (portMatch?.[1]) {
      return {
        display: `lsof -nP -iTCP:${portMatch[1]}`,
        command: "lsof",
        args: ["-nP", `-iTCP:${portMatch[1]}`],
      };
    }

    return {
      display: "netstat -an",
      command: "netstat",
      args: ["-an"],
    };
  }

  if (lowered.includes("disk usage") && pathTarget) {
    return {
      display: `du -sh ${pathTarget}`,
      command: "du",
      args: ["-sh", pathTarget],
    };
  }

  if (lowered.includes("disk") || lowered.includes("filesystem") || lowered.includes("space")) {
    return {
      display: "df -h",
      command: "df",
      args: ["-h"],
    };
  }

  if (lowered.includes("memory")) {
    return {
      display: "ps -ax -o pid,ppid,%mem,%cpu,comm",
      command: "ps",
      args: ["-ax", "-o", "pid,ppid,%mem,%cpu,comm"],
    };
  }

  if (lowered.includes("process")) {
    return {
      display: "ps aux",
      command: "ps",
      args: ["aux"],
    };
  }

  if (/(^|\s)ls(\s|$)/.test(lowered)) {
    const target = pathTarget ?? workingDirectory;
    return {
      display: `ls -la ${target}`,
      command: "ls",
      args: ["-la", target],
    };
  }

  return null;
}

function runCommand(action: ShellAction): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(action.command, action.args, {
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
      reject(new Error(stderr.trim() || `${action.command} exited with code ${code}`));
    });
  });
}

export const shellCheckHandler: DeterministicHandler = {
  name: "shell_check",
  matches(normalized, originalMessage) {
    if (BLOCKED_TERMS.some((term) => normalized.tokens.has(term))) {
      return false;
    }
    if (
      !(
        hasAnyPhrase(normalized, ["port", "process", "disk", "memory", "filesystem", "space"]) ||
        normalized.tokens.has("netstat") ||
        normalized.tokens.has("lsof") ||
        normalized.tokens.has("ls")
      )
    ) {
      return false;
    }
    return parseAction(originalMessage, process.cwd()) !== null;
  },
  async execute(context) {
    const action = parseAction(context.originalMessage, context.workingDirectory);
    if (!action) {
      return "Shell check skipped: the request was not specific enough or was not safe.";
    }

    const output = await runCommand(action);
    return `Command: ${action.display}\n${output}`;
  },
};
