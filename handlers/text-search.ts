import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import type { DeterministicHandler } from "../gate.js";
import { hasAnyPhrase } from "../utils/normalize.js";

const MAX_MATCHES = 200;

type SearchAction = {
  pattern: string;
  target: string;
};

function cleanValue(value: string): string {
  return value.trim().replace(/^["'`]|["'`]$/g, "");
}

function resolveInputPath(value: string, workingDirectory: string): string {
  const cleaned = cleanValue(value);
  return path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(workingDirectory, cleaned);
}

function parsePattern(message: string): string | null {
  const quotedMatch = message.match(/(?:search|find|grep|look for|locate)\s+(?:for\s+)?["'`]([^"'`]+)["'`]/i);
  if (quotedMatch?.[1]) {
    return quotedMatch[1];
  }

  const todoMatch = message.match(/\bfind\s+(TODO)(?:\s+comments?)?/i);
  if (todoMatch?.[1]) {
    return todoMatch[1];
  }

  const tokenMatch = message.match(
    /\b(?:search|grep|look for|locate)\s+(?:for\s+)?([a-zA-Z0-9_.:-]+)(?:\s+(?:in|under|within)\b|$)/i,
  );
  if (tokenMatch?.[1]) {
    return tokenMatch[1];
  }

  return null;
}

function parseTarget(message: string): string {
  const targetMatch = message.match(
    /(?:in|under|within)\s+(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([~./a-zA-Z0-9_-][^\s]*))/i,
  );
  const value = [targetMatch?.[1], targetMatch?.[2], targetMatch?.[3], targetMatch?.[4]].find(Boolean);
  return value ? cleanValue(value) : ".";
}

function parseAction(message: string): SearchAction | null {
  const lowered = message.toLowerCase();
  if (lowered.includes("find files") || lowered.includes("files in folder")) {
    return null;
  }

  const pattern = parsePattern(message);
  if (!pattern) {
    return null;
  }

  return {
    pattern,
    target: parseTarget(message),
  };
}

function looksBinary(content: Buffer): boolean {
  const sample = content.subarray(0, 1024);
  for (const byte of sample) {
    if (byte === 0) {
      return true;
    }
  }
  return false;
}

async function collectFiles(targetPath: string): Promise<string[]> {
  const entries = await readdir(targetPath, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const absolute = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFiles(absolute)));
    } else {
      results.push(absolute);
    }
  }

  return results;
}

export const textSearchHandler: DeterministicHandler = {
  name: "text_search",
  matches(normalized, originalMessage) {
    if (!hasAnyPhrase(normalized, ["search", "find", "grep", "look for", "locate"])) {
      return false;
    }
    return parseAction(originalMessage) !== null;
  },
  async execute(context) {
    const action = parseAction(context.originalMessage);
    if (!action) {
      return "Text search skipped: the request was not specific enough.";
    }

    const targetPath = resolveInputPath(action.target, context.workingDirectory);
    const pattern = action.pattern.toLowerCase();
    const matches: string[] = [];

    const files = await collectFiles(targetPath).catch(async () => [targetPath]);

    for (const filePath of files) {
      if (matches.length >= MAX_MATCHES) {
        break;
      }

      const buffer = await readFile(filePath).catch(() => null);
      if (!buffer || looksBinary(buffer)) {
        continue;
      }

      const lines = buffer.toString("utf8").split(/\r?\n/);
      for (let index = 0; index < lines.length; index += 1) {
        if (matches.length >= MAX_MATCHES) {
          break;
        }
        const line = lines[index] ?? "";
        if (line.toLowerCase().includes(pattern)) {
          matches.push(`${filePath}:${index + 1}: ${line}`);
        }
      }
    }

    if (matches.length === 0) {
      return `Pattern: ${action.pattern}\nNo matches found in ${targetPath}.`;
    }

    const suffix = matches.length >= MAX_MATCHES ? "\n... truncated output" : "";
    return `Pattern: ${action.pattern}\nMatches:\n${matches.join("\n")}${suffix}`;
  },
};
