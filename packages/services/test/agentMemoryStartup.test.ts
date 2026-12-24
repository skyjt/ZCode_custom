import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

test("仅本地 Electron 的内置 JS Agent 使用更小的堆增长幅度", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "aibuddy-agent-command-"));
  const cwd = process.cwd();
  const electron = Object.getOwnPropertyDescriptor(process.versions, "electron");
  const resources = Object.getOwnPropertyDescriptor(process, "resourcesPath");
  const keys = [
    "AIBUDDY_AGENT_SERVER_COMMAND",
    "AIBUDDY_AGENT_SERVER_ARGS_JSON",
    "AIBUDDY_DESKTOP_AGENT_BYTECODE",
  ];
  const originals = keys.map((key) => process.env[key]);
  t.after(async () => {
    process.chdir(cwd);
    for (const [index, key] of keys.entries()) {
      if (originals[index] === undefined) delete process.env[key];
      else process.env[key] = originals[index];
    }
    if (electron) Object.defineProperty(process.versions, "electron", electron);
    else Reflect.deleteProperty(process.versions, "electron");
    if (resources) Object.defineProperty(process, "resourcesPath", resources);
    else Reflect.deleteProperty(process, "resourcesPath");
    await rm(root, { recursive: true, force: true });
  });
  for (const key of keys) delete process.env[key];
  process.chdir(root);
  Object.defineProperty(process, "resourcesPath", { value: root, configurable: true });
  Object.defineProperty(process.versions, "electron", { value: "44", configurable: true });
  const packaged = join(root, "glm", "aibuddy.cjs");
  await mkdir(dirname(packaged), { recursive: true });
  await writeFile(packaged, "");
  const { resolveDefaultAIbuddyAgentCommand: resolve } =
    await import("../src/aibuddy-agent/aibuddyAgentProcessManager.js");
  const context = { workspacePath: root, workspaceKey: root };
  const flag = "--heap-growing-percent=25";
  const stdio = ["app-server", "--stdio"];
  const command = resolve({ ...context, presentationSurface: "desktop" });
  assert.equal(command?.storagePreparationEntry, packaged);
  assert.equal(command?.command, process.execPath);
  assert.deepEqual(command?.env, { ELECTRON_RUN_AS_NODE: "1" });
  assert.deepEqual(command?.args, [flag, packaged, ...stdio, "--surface", "desktop"]);
  process.env.AIBUDDY_AGENT_SERVER_COMMAND = "custom-agent";
  process.env.AIBUDDY_AGENT_SERVER_ARGS_JSON = JSON.stringify(["--custom", ...stdio]);
  assert.deepEqual(resolve(context)?.args, ["--custom", ...stdio]);
  delete process.env.AIBUDDY_AGENT_SERVER_COMMAND;
  const dist = join(root, "apps/aibuddy-cli/packages/cli/dist/aibuddy.cjs");
  await mkdir(dirname(dist), { recursive: true });
  await writeFile(dist, "");
  assert.deepEqual(resolve(context)?.args, [flag, dist, ...stdio]);
  const bytecode = join(dirname(dist), "aibuddy.bytecode.cjs");
  await writeFile(bytecode, "");
  process.env.AIBUDDY_DESKTOP_AGENT_BYTECODE = "1";
  assert.deepEqual(resolve(context)?.args, [bytecode, ...stdio]);
  assert.equal(resolve(context)?.storagePreparationEntry, dist);
  Reflect.deleteProperty(process.versions, "electron");
  assert.deepEqual(resolve(context)?.args, [dist, ...stdio]);
});
