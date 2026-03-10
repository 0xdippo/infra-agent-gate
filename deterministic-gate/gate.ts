import { performance } from "node:perf_hooks";
import type { NormalizedMessage } from "./utils/normalize.js";
import { normalizeMessage } from "./utils/normalize.js";
import { appendGateLog } from "./utils/logger.js";
import { logScanHandler } from "./handlers/log-scan.js";
import { fileOpsHandler } from "./handlers/file-ops.js";
import { jsonTransformHandler } from "./handlers/json-transform.js";
import { gitInspectHandler } from "./handlers/git-inspect.js";
import { shellCheckHandler } from "./handlers/shell-check.js";
import { fileInspectHandler } from "./handlers/file-inspect.js";
import { textSearchHandler } from "./handlers/text-search.js";

export type HandlerName =
  | "log_scan"
  | "file_ops"
  | "json_transform"
  | "git_inspect"
  | "shell_check"
  | "file_inspect"
  | "text_search";

export type GateHandlerContext = {
  originalMessage: string;
  normalized: NormalizedMessage;
  workingDirectory: string;
};

export type DeterministicHandler = {
  name: HandlerName;
  matches: (message: NormalizedMessage, originalMessage: string) => boolean;
  execute: (context: GateHandlerContext) => Promise<string>;
};

export type GateResult = {
  matched: boolean;
  handler: HandlerName | null;
  output: string | null;
  llmUsed: boolean;
  executionTimeMs: number;
  timestamp: string;
  message: string;
};

const handlers: DeterministicHandler[] = [
  logScanHandler,
  fileOpsHandler,
  jsonTransformHandler,
  gitInspectHandler,
  shellCheckHandler,
  fileInspectHandler,
  textSearchHandler,
];

export async function runDeterministicGate(
  message: string,
  workingDirectory = process.cwd(),
): Promise<GateResult> {
  const startedAt = performance.now();
  const normalized = normalizeMessage(message);
  const timestamp = new Date().toISOString();

  let matchedHandler: DeterministicHandler | undefined;
  for (const handler of handlers) {
    if (handler.matches(normalized, message)) {
      matchedHandler = handler;
      break;
    }
  }

  if (!matchedHandler) {
    const executionTimeMs = Number((performance.now() - startedAt).toFixed(3));
    await appendGateLog({
      timestamp,
      handlerTriggered: "none",
      executionTimeMs,
      llmUsed: true,
      workingDirectory,
    });

    return {
      matched: false,
      handler: null,
      output: null,
      llmUsed: true,
      executionTimeMs,
      timestamp,
      message: "No deterministic handler matched\nContinue to LLM",
    };
  }

  let output: string;
  try {
    output = await matchedHandler.execute({
      originalMessage: message,
      normalized,
      workingDirectory,
    });
  } catch (error) {
    output = `Handler error: ${error instanceof Error ? error.message : String(error)}`;
  }
  const executionTimeMs = Number((performance.now() - startedAt).toFixed(3));

  await appendGateLog({
    timestamp,
    handlerTriggered: matchedHandler.name,
    executionTimeMs,
    llmUsed: false,
    workingDirectory,
  });

  return {
    matched: true,
    handler: matchedHandler.name,
    output,
    llmUsed: false,
    executionTimeMs,
    timestamp,
    message: `Deterministic Gate executed: ${matchedHandler.name}\nLLM call skipped`,
  };
}
