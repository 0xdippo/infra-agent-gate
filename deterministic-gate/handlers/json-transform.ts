import { readFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import type { DeterministicHandler } from "../gate.js";
import { hasAnyPhrase } from "../utils/normalize.js";

type JsonTransformAction =
  | { kind: "pretty_json"; source: { type: "file"; value: string } | { type: "inline"; value: string } }
  | { kind: "csv_to_json"; source: { type: "file"; value: string } | { type: "inline"; value: string } }
  | { kind: "yaml_to_json"; source: { type: "file"; value: string } | { type: "inline"; value: string } };

function cleanValue(value: string): string {
  return value.trim().replace(/^["'`]|["'`]$/g, "");
}

function resolveInputPath(value: string, workingDirectory: string): string {
  const cleaned = cleanValue(value);
  return path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(workingDirectory, cleaned);
}

function extractQuoted(message: string): string[] {
  return Array.from(message.matchAll(/["'`]([^"'`]+)["'`]/g), (match) => match[1] ?? "");
}

function extractFileByExtension(message: string, extensions: string[]): string | null {
  const quoted = extractQuoted(message).find((value) =>
    extensions.some((extension) => value.toLowerCase().endsWith(extension)),
  );
  if (quoted) {
    return quoted;
  }

  const barePattern = new RegExp(`\\b([~./a-zA-Z0-9_-][^\\s]*(${extensions.map((extension) => extension.replace(".", "\\.")).join("|")}))\\b`, "i");
  const bareMatch = message.match(barePattern);
  return bareMatch?.[1] ?? null;
}

function parseAction(message: string): JsonTransformAction | null {
  const lowered = message.toLowerCase();
  const quoted = extractQuoted(message);

  if (lowered.includes("json") && (lowered.includes("pretty") || lowered.includes("format"))) {
    const filePath = extractFileByExtension(message, [".json"]);
    if (filePath) {
      return { kind: "pretty_json", source: { type: "file", value: filePath } };
    }

    const inline = quoted.find((value) => value.trim().startsWith("{") || value.trim().startsWith("["));
    if (inline) {
      return { kind: "pretty_json", source: { type: "inline", value: inline } };
    }
  }

  if (lowered.includes("csv") && lowered.includes("json") && lowered.includes("convert")) {
    const filePath = extractFileByExtension(message, [".csv"]);
    if (filePath) {
      return { kind: "csv_to_json", source: { type: "file", value: filePath } };
    }

    const inline = quoted.find((value) => value.includes(",") || value.includes("\n"));
    if (inline) {
      return { kind: "csv_to_json", source: { type: "inline", value: inline } };
    }
  }

  if (
    (lowered.includes("yaml") || lowered.includes("yml")) &&
    lowered.includes("json") &&
    lowered.includes("convert")
  ) {
    const filePath = extractFileByExtension(message, [".yaml", ".yml"]);
    if (filePath) {
      return { kind: "yaml_to_json", source: { type: "file", value: filePath } };
    }

    const inline = quoted.find((value) => value.includes(":"));
    if (inline) {
      return { kind: "yaml_to_json", source: { type: "inline", value: inline } };
    }
  }

  return null;
}

async function readSource(
  source: { type: "file"; value: string } | { type: "inline"; value: string },
  workingDirectory: string,
): Promise<string> {
  if (source.type === "inline") {
    return source.value;
  }

  const targetPath = resolveInputPath(source.value, workingDirectory);
  return readFile(targetPath, "utf8");
}

function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let currentField = "";
  let currentRow: string[] = [];
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const nextCharacter = text[index + 1];

    if (character === '"') {
      if (inQuotes && nextCharacter === '"') {
        currentField += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (!inQuotes && character === ",") {
      currentRow.push(currentField);
      currentField = "";
      continue;
    }

    if (!inQuotes && (character === "\n" || character === "\r")) {
      if (character === "\r" && nextCharacter === "\n") {
        index += 1;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentField = "";
      currentRow = [];
      continue;
    }

    currentField += character;
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  const [headerRow, ...dataRows] = rows.filter((row) => row.some((value) => value.length > 0));
  if (!headerRow) {
    return [];
  }

  return dataRows.map((row) => {
    const record: Record<string, string> = {};
    headerRow.forEach((header, index) => {
      record[header] = row[index] ?? "";
    });
    return record;
  });
}

export const jsonTransformHandler: DeterministicHandler = {
  name: "json_transform",
  matches(normalized, originalMessage) {
    if (!hasAnyPhrase(normalized, ["json", "csv", "yaml", "yml", "convert", "format"])) {
      return false;
    }
    return parseAction(originalMessage) !== null;
  },
  async execute(context) {
    const action = parseAction(context.originalMessage);
    if (!action) {
      return "JSON transform skipped: the request was not specific enough.";
    }

    const source = await readSource(action.source, context.workingDirectory);

    if (action.kind === "pretty_json") {
      return `JSON output:\n${JSON.stringify(JSON.parse(source), null, 2)}`;
    }

    if (action.kind === "csv_to_json") {
      return `JSON output:\n${JSON.stringify(parseCsv(source), null, 2)}`;
    }

    return `JSON output:\n${JSON.stringify(YAML.parse(source), null, 2)}`;
  },
};
