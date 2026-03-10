import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { runDeterministicGate } from "../gate.js";

const execFileAsync = promisify(execFile);

async function createWorkspace(prefix: string): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

test("falls back to the LLM when nothing deterministic matches", async () => {
  const workspace = await createWorkspace("deterministic-gate-fallback-");
  const result = await runDeterministicGate("brainstorm a product strategy", workspace);

  assert.equal(result.matched, false);
  assert.equal(result.llmUsed, true);
  assert.match(result.message, /Continue to LLM/);
});

test("scans logs for error indicators", async () => {
  const workspace = await createWorkspace("deterministic-gate-log-");
  const logPath = path.join(workspace, "app.log");
  await writeFile(logPath, "ok\nERROR boom\nfatal issue\n", "utf8");

  const result = await runDeterministicGate(`scan "${logPath}" for log errors`, workspace);

  assert.equal(result.handler, "log_scan");
  assert.match(result.output ?? "", /ERROR boom/);
  assert.match(result.output ?? "", /fatal issue/i);
});

test("creates folders and renames files", async () => {
  const workspace = await createWorkspace("deterministic-gate-fileops-");
  const sourcePath = path.join(workspace, "old.txt");
  await writeFile(sourcePath, "hello", "utf8");

  const createResult = await runDeterministicGate('create folder "archive"', workspace);
  assert.equal(createResult.handler, "file_ops");
  assert.match(createResult.output ?? "", /Created folder/);

  const renameResult = await runDeterministicGate('rename "old.txt" to "new.txt"', workspace);
  assert.equal(renameResult.handler, "file_ops");
  assert.match(renameResult.output ?? "", /new\.txt/);
});

test("transforms CSV and YAML into JSON", async () => {
  const workspace = await createWorkspace("deterministic-gate-json-");
  const csvPath = path.join(workspace, "data.csv");
  const yamlPath = path.join(workspace, "data.yaml");
  await writeFile(csvPath, "name,role\nAda,admin\n", "utf8");
  await writeFile(yamlPath, "name: Ada\nrole: admin\n", "utf8");

  const csvResult = await runDeterministicGate(`convert "${csvPath}" to json`, workspace);
  assert.equal(csvResult.handler, "json_transform");
  assert.match(csvResult.output ?? "", /"name": "Ada"/);

  const yamlResult = await runDeterministicGate(`convert "${yamlPath}" to json`, workspace);
  assert.equal(yamlResult.handler, "json_transform");
  assert.match(yamlResult.output ?? "", /"role": "admin"/);
});

test("inspects git repository status", async () => {
  const workspace = await createWorkspace("deterministic-gate-git-");
  await execFileAsync("git", ["init"], { cwd: workspace });
  await writeFile(path.join(workspace, "tracked.txt"), "one\n", "utf8");
  await execFileAsync("git", ["add", "tracked.txt"], { cwd: workspace });
  await execFileAsync("git", ["commit", "-m", "init"], {
    cwd: workspace,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Deterministic Gate",
      GIT_AUTHOR_EMAIL: "gate@example.com",
      GIT_COMMITTER_NAME: "Deterministic Gate",
      GIT_COMMITTER_EMAIL: "gate@example.com",
    },
  });
  await writeFile(path.join(workspace, "tracked.txt"), "two\n", "utf8");

  const result = await runDeterministicGate("git status", workspace);

  assert.equal(result.handler, "git_inspect");
  assert.match(result.output ?? "", /tracked\.txt/);
});

test("runs safe shell inspection commands", async () => {
  const workspace = await createWorkspace("deterministic-gate-shell-");
  const result = await runDeterministicGate("show disk usage", workspace);

  assert.equal(result.handler, "shell_check");
  assert.match(result.output ?? "", /^Command: df -h/m);
});

test("prints a filesystem tree", async () => {
  const workspace = await createWorkspace("deterministic-gate-tree-");
  await mkdir(path.join(workspace, "src"));
  await writeFile(path.join(workspace, "src", "index.ts"), "export {};\n", "utf8");

  const result = await runDeterministicGate('show directory structure in "."', workspace);

  assert.equal(result.handler, "file_inspect");
  assert.match(result.output ?? "", /src\//);
  assert.match(result.output ?? "", /index\.ts/);
});

test("searches text recursively", async () => {
  const workspace = await createWorkspace("deterministic-gate-search-");
  await mkdir(path.join(workspace, "src"));
  await writeFile(path.join(workspace, "src", "app.ts"), "// TODO: refactor\n", "utf8");

  const result = await runDeterministicGate("find TODO comments in src", workspace);

  assert.equal(result.handler, "text_search");
  assert.match(result.output ?? "", /TODO/);
  assert.match(result.output ?? "", /app\.ts/);
});

test("writes gate logs for handled requests", async () => {
  const workspace = await createWorkspace("deterministic-gate-logfile-");
  const jsonPath = path.join(workspace, "data.json");
  await writeFile(jsonPath, '{"ok":true}', "utf8");

  await runDeterministicGate(`pretty print json "${jsonPath}"`, workspace);
  const logContent = await readFile(path.join(workspace, ".deterministic-gate.log"), "utf8");

  assert.match(logContent, /"handler_triggered":"json_transform"/);
  assert.match(logContent, /"llm_used":false/);
});
