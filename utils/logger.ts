import { appendFile } from "node:fs/promises";
import path from "node:path";
import type { HandlerName } from "../gate.js";

type GateLogRecord = {
  timestamp: string;
  handlerTriggered: HandlerName | "none";
  executionTimeMs: number;
  llmUsed: boolean;
  workingDirectory: string;
};

export async function appendGateLog(record: GateLogRecord): Promise<void> {
  const logPath = path.join(record.workingDirectory, ".deterministic-gate.log");
  const line = JSON.stringify({
    timestamp: record.timestamp,
    handler_triggered: record.handlerTriggered,
    execution_time_ms: record.executionTimeMs,
    llm_used: record.llmUsed,
  });

  try {
    await appendFile(logPath, `${line}\n`, "utf8");
  } catch {
    // Logging must never change handler behavior.
  }
}
