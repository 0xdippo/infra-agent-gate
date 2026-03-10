import { readFile } from "node:fs/promises";
import path from "node:path";
import type { DeterministicHandler } from "../gate.js";
import { hasAnyPhrase } from "../utils/normalize.js";

const INDICATORS = ["error", "exception", "failed", "fatal", "stacktrace"];
const MAX_MATCHES = 200;

function resolvePathFromMessage(message: string, workingDirectory: string): string | null {
  const quotedMatch = message.match(/["'`]([^"'`]+\.(?:log|txt|out))["'`]/i);
  if (quotedMatch?.[1]) {
    return path.resolve(workingDirectory, quotedMatch[1]);
  }

  const bareMatch = message.match(/\b([~./a-zA-Z0-9_-][^\s]*\.(?:log|txt|out))\b/);
  if (bareMatch?.[1]) {
    return path.resolve(workingDirectory, bareMatch[1]);
  }

  return null;
}

export const logScanHandler: DeterministicHandler = {
  name: "log_scan",
  matches(normalized, originalMessage) {
    const hasContext = hasAnyPhrase(normalized, ["log", "logs", "stacktrace", "what broke"]);
    const hasSignal = hasAnyPhrase(normalized, INDICATORS) || normalized.tokens.has("scan");
    const looksLikeLogFile = /\.log\b/i.test(originalMessage);

    return Boolean(
      resolvePathFromMessage(originalMessage, process.cwd()) &&
        hasSignal &&
        (hasContext || looksLikeLogFile),
    );
  },
  async execute(context) {
    const targetPath = resolvePathFromMessage(context.originalMessage, context.workingDirectory);
    if (!targetPath) {
      return "Log scan skipped: no log file path was found in the request.";
    }

    const content = await readFile(targetPath, "utf8");
    const matches = content
      .split(/\r?\n/)
      .map((line, index) => ({ line, number: index + 1 }))
      .filter(({ line }) => {
        const lowered = line.toLowerCase();
        return INDICATORS.some((indicator) => lowered.includes(indicator));
      });

    if (matches.length === 0) {
      return `Scanned file: ${targetPath}\nNo matching log lines found.`;
    }

    const rendered = matches
      .slice(0, MAX_MATCHES)
      .map(({ line, number }) => `${number}: ${line}`)
      .join("\n");
    const suffix =
      matches.length > MAX_MATCHES
        ? `\n... truncated ${matches.length - MAX_MATCHES} additional matches`
        : "";

    return `Scanned file: ${targetPath}\nMatching lines:\n${rendered}${suffix}`;
  },
};
