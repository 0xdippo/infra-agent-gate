#!/usr/bin/env node

import { runDeterministicGate } from "./gate.js";

async function readMessageFromStdin(): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }

  return Buffer.concat(chunks).toString("utf8").trim();
}

async function resolveMessage(argv: string[]): Promise<string> {
  const cliMessage = argv.join(" ").trim();
  if (cliMessage) {
    return cliMessage;
  }

  if (!process.stdin.isTTY) {
    return readMessageFromStdin();
  }

  return "";
}

const message = await resolveMessage(process.argv.slice(2));

if (!message) {
  console.error('Usage: npm run run -- "<user request>"');
  process.exit(1);
}

const result = await runDeterministicGate(message);

if (result.matched) {
  console.log(`${result.message}\n\n${result.output}`);
} else {
  console.log(result.message);
}
