import { readdir } from "node:fs/promises";
import path from "node:path";
import type { DeterministicHandler } from "../gate.js";
import { hasAnyPhrase } from "../utils/normalize.js";

type FileInspectAction =
  | { kind: "list"; target: string }
  | { kind: "recursive"; target: string }
  | { kind: "tree"; target: string };

const MAX_ITEMS = 400;

function cleanValue(value: string): string {
  return value.trim().replace(/^["'`]|["'`]$/g, "");
}

function resolveInputPath(value: string, workingDirectory: string): string {
  const cleaned = cleanValue(value);
  return path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(workingDirectory, cleaned);
}

function extractTarget(message: string): string {
  const match = message.match(
    /(?:in|of|for)\s+(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([~./a-zA-Z0-9_-][^\s]*))/i,
  );
  const value = [match?.[1], match?.[2], match?.[3], match?.[4]].find(Boolean);
  return value ? cleanValue(value) : ".";
}

function parseAction(message: string): FileInspectAction | null {
  const lowered = message.toLowerCase();
  const target = extractTarget(message);

  if (lowered.includes("tree") || lowered.includes("directory structure")) {
    return { kind: "tree", target };
  }

  if (lowered.includes("recursive")) {
    return { kind: "recursive", target };
  }

  if (lowered.includes("list files") || lowered.includes("files in folder") || lowered.includes("files in")) {
    return { kind: "list", target };
  }

  return null;
}

async function listRecursive(targetPath: string): Promise<string[]> {
  const results: string[] = [];

  async function walk(currentPath: string): Promise<void> {
    if (results.length >= MAX_ITEMS) {
      return;
    }

    const entries = await readdir(currentPath, { withFileTypes: true });
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const absolute = path.join(currentPath, entry.name);
      results.push(absolute);
      if (results.length >= MAX_ITEMS) {
        return;
      }
      if (entry.isDirectory()) {
        await walk(absolute);
      }
    }
  }

  await walk(targetPath);
  return results;
}

async function buildTree(targetPath: string): Promise<string> {
  const lines = [path.basename(targetPath) || targetPath];
  let renderedCount = 0;

  async function walk(currentPath: string, prefix: string): Promise<void> {
    if (renderedCount >= MAX_ITEMS) {
      return;
    }

    const entries = await readdir(currentPath, { withFileTypes: true });
    const sortedEntries = entries.sort((left, right) => left.name.localeCompare(right.name));

    for (let index = 0; index < sortedEntries.length; index += 1) {
      if (renderedCount >= MAX_ITEMS) {
        return;
      }
      const entry = sortedEntries[index];
      const connector = index === sortedEntries.length - 1 ? "`-- " : "|-- ";
      const childPrefix = index === sortedEntries.length - 1 ? "    " : "|   ";
      lines.push(`${prefix}${connector}${entry.name}${entry.isDirectory() ? "/" : ""}`);
      renderedCount += 1;

      if (entry.isDirectory()) {
        await walk(path.join(currentPath, entry.name), `${prefix}${childPrefix}`);
      }
    }
  }

  await walk(targetPath, "");
  if (renderedCount >= MAX_ITEMS) {
    lines.push("... truncated output");
  }
  return lines.join("\n");
}

export const fileInspectHandler: DeterministicHandler = {
  name: "file_inspect",
  matches(normalized, originalMessage) {
    if (!hasAnyPhrase(normalized, ["directory structure", "tree", "files in folder", "list files", "recursive"])) {
      return false;
    }
    return parseAction(originalMessage) !== null;
  },
  async execute(context) {
    const action = parseAction(context.originalMessage);
    if (!action) {
      return "File inspect skipped: the request was not specific enough.";
    }

    const targetPath = resolveInputPath(action.target, context.workingDirectory);

    if (action.kind === "list") {
      const entries = await readdir(targetPath, { withFileTypes: true });
      const rendered = entries
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
        .join("\n");
      return `Files in: ${targetPath}\n${rendered}`;
    }

    if (action.kind === "recursive") {
      const entries = await listRecursive(targetPath);
      const rendered = entries
        .slice(0, MAX_ITEMS)
        .map((entry) => path.relative(targetPath, entry) || ".")
        .join("\n");
      const suffix = entries.length >= MAX_ITEMS ? "\n... truncated output" : "";
      return `Recursive listing for: ${targetPath}\n${rendered}${suffix}`;
    }

    return `Tree for: ${targetPath}\n${await buildTree(targetPath)}`;
  },
};
