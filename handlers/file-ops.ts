import { access, mkdir, readdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import type { DeterministicHandler } from "../gate.js";
import { hasAnyPhrase } from "../utils/normalize.js";

type FileOperation =
  | { kind: "list_directory"; target: string }
  | { kind: "rename"; source: string; destination: string }
  | { kind: "move"; source: string; destination: string }
  | { kind: "create_folder"; target: string };

function cleanValue(value: string): string {
  return value.trim().replace(/^["'`]|["'`]$/g, "");
}

function resolveInputPath(value: string, workingDirectory: string): string {
  const cleaned = cleanValue(value);
  return path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(workingDirectory, cleaned);
}

function isSafePathFragment(value: string): boolean {
  return !/[*?]/.test(value);
}

function extractTwoPaths(message: string, verb: "rename" | "move"): [string, string] | null {
  const pattern =
    verb === "rename"
      ? /rename\s+(?:file\s+)?(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([^\s]+))\s+to\s+(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([^\s]+))/i
      : /move\s+(?:file\s+)?(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([^\s]+))\s+to\s+(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([^\s]+))/i;
  const match = message.match(pattern);
  if (!match) {
    return null;
  }

  const source = [match[1], match[2], match[3], match[4]].find(Boolean);
  const destination = [match[5], match[6], match[7], match[8]].find(Boolean);

  if (!source || !destination || !isSafePathFragment(source) || !isSafePathFragment(destination)) {
    return null;
  }

  return [source, destination];
}

function extractFolderTarget(message: string): string | null {
  const match = message.match(
    /create\s+(?:a\s+)?(?:new\s+)?folder(?:\s+named)?\s+(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([^\s]+))/i,
  );
  const value = [match?.[1], match?.[2], match?.[3], match?.[4]].find(Boolean);
  if (!value || !isSafePathFragment(value)) {
    return null;
  }
  return value;
}

function extractListDirectoryTarget(message: string): string {
  const match = message.match(
    /(?:list|show)\s+(?:the\s+)?(?:directory|folder)(?:\s+contents)?(?:\s+(?:for|of|in))?\s*(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([^\s]+))?/i,
  );
  const value = [match?.[1], match?.[2], match?.[3], match?.[4]].find(Boolean);
  return value ? cleanValue(value) : ".";
}

function parseOperation(message: string): FileOperation | null {
  const lowered = message.toLowerCase();

  const renamePaths = extractTwoPaths(message, "rename");
  if (renamePaths) {
    return {
      kind: "rename",
      source: renamePaths[0],
      destination: renamePaths[1],
    };
  }

  const movePaths = extractTwoPaths(message, "move");
  if (movePaths) {
    return {
      kind: "move",
      source: movePaths[0],
      destination: movePaths[1],
    };
  }

  const folderTarget = extractFolderTarget(message);
  if (folderTarget) {
    return {
      kind: "create_folder",
      target: folderTarget,
    };
  }

  if (
    (lowered.includes("list directory") ||
      lowered.includes("list folder") ||
      lowered.includes("show directory") ||
      lowered.includes("show folder") ||
      lowered.includes("directory contents")) &&
    !lowered.includes("tree") &&
    !lowered.includes("recursive") &&
    !lowered.includes("structure")
  ) {
    return {
      kind: "list_directory",
      target: extractListDirectoryTarget(message),
    };
  }

  return null;
}

async function ensureNoOverwrite(targetPath: string): Promise<void> {
  try {
    await access(targetPath);
    throw new Error(`Destination already exists: ${targetPath}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return;
    }
    throw error;
  }
}

async function ensureRegularFile(targetPath: string): Promise<void> {
  const targetStats = await stat(targetPath);
  if (!targetStats.isFile()) {
    throw new Error(`Only file paths are supported for this operation: ${targetPath}`);
  }
}

export const fileOpsHandler: DeterministicHandler = {
  name: "file_ops",
  matches(normalized, originalMessage) {
    if (!hasAnyPhrase(normalized, ["rename", "move", "directory", "folder", "files"])) {
      return false;
    }
    return parseOperation(originalMessage) !== null;
  },
  async execute(context) {
    const operation = parseOperation(context.originalMessage);
    if (!operation) {
      return "File operation skipped: the request was not specific enough.";
    }

    if (operation.kind === "list_directory") {
      const targetPath = resolveInputPath(operation.target, context.workingDirectory);
      const entries = await readdir(targetPath, { withFileTypes: true });
      const rendered = entries
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
        .join("\n");
      return `Listed directory: ${targetPath}\n${rendered}`;
    }

    if (operation.kind === "create_folder") {
      const targetPath = resolveInputPath(operation.target, context.workingDirectory);
      await mkdir(targetPath, { recursive: true });
      return `Created folder: ${targetPath}`;
    }

    if (operation.kind === "rename") {
      const sourcePath = resolveInputPath(operation.source, context.workingDirectory);
      const destinationPath = operation.destination.includes("/")
        ? resolveInputPath(operation.destination, context.workingDirectory)
        : path.join(path.dirname(sourcePath), cleanValue(operation.destination));
      await ensureRegularFile(sourcePath);
      await ensureNoOverwrite(destinationPath);
      await rename(sourcePath, destinationPath);
      return `Renamed: ${sourcePath} -> ${destinationPath}`;
    }

    const sourcePath = resolveInputPath(operation.source, context.workingDirectory);
    const destinationInput = resolveInputPath(operation.destination, context.workingDirectory);
    let finalDestination = destinationInput;
    await ensureRegularFile(sourcePath);

    try {
      const destinationStats = await stat(destinationInput);
      if (destinationStats.isDirectory()) {
        finalDestination = path.join(destinationInput, path.basename(sourcePath));
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }

    await ensureNoOverwrite(finalDestination);
    await rename(sourcePath, finalDestination);
    return `Moved: ${sourcePath} -> ${finalDestination}`;
  },
};
