import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createWindowHostExtensions } from "../../packages/services/src/extensions/node.ts";
import { createClientScenesService } from "../../packages/services/src/client-scenes/clientScenesService.ts";
import { createClientConfigService } from "../../packages/services/src/client-config/clientConfigService.ts";
import { createAIbuddyAgentService } from "../../packages/services/src/aibuddy-agent/aibuddyAgentService.ts";

test("默认配置和场景无需远程客户端，强制刷新也可用", async () => {
  const service = createClientConfigService();
  const snapshot = await service.getSnapshot({ forceRefresh: true });
  assert.deepEqual(snapshot.uiPluginRecommendations, []);
  assert.equal(snapshot.pluginStoreOrder, null);
  assert.deepEqual(await createClientScenesService().list(), { code: 0, msg: "", data: [] });
});

test("空清单、运行中启用、重复刷新及重载", { timeout: 15000 }, async (t) => {
  const home = await mkdtemp(join(tmpdir(), "extension-on-demand-"));
  const agent = createAIbuddyAgentService();
  const messages = [];
  let plugins = [];
  const instance = createWindowHostExtensions({
    pluginManagement: { listPlugins: async () => ({ plugins }) },
    inventoryWorkspacePath: home,
    dataDir: join(home, "data"),
    agent,
    postToMain: (message) => messages.push(message.type),
  });
  t.after(async () => {
    instance.dispose();
    await agent.disposeAllAndWait();
    await rm(home, { recursive: true, force: true });
  });
  async function refresh(rev, action) {
    const { promise, resolve } = Promise.withResolvers();
    const sub = instance.service.onDynamicContributions()((event) => {
      if (event.kind === "static" && event.table.rev >= rev) resolve();
    });
    action();
    await promise;
    sub.dispose();
  }
  await refresh(1, () => instance.announceReady());
  assert.deepEqual(messages, []);
  const dir = join(home, ".aibuddy-plugin");
  await mkdir(dir);
  const manifest = {
    name: "sample",
    version: "1.0.0",
    extension: {
      engines: { aibuddy: "^1.0.0" },
      main: "./index.js",
      activationEvents: ["onAvailable"],
    },
  };
  await writeFile(join(dir, "plugin.json"), JSON.stringify(manifest));
  plugins = [
    {
      id: "sample@local",
      name: "sample",
      rootPath: home,
      enabled: true,
      enabledSource: "workspace",
    },
  ];
  await refresh(2, () => instance.refreshInventory());
  assert.deepEqual(messages, []);
  plugins[0].enabledSource = "user";
  await refresh(3, () => instance.refreshInventory());
  await refresh(4, () => instance.refreshInventory());
  assert.deepEqual(messages, ["extension-host/window-ready"]);
  await instance.service.reload();
  assert.deepEqual(messages, ["extension-host/window-ready", "extension-host/reload"]);
});

test("没有目标的预装工具延迟启动，镜像、旧工具和残留入口仍在启动时同步", async (t) => {
  const { needsPreinstalledToolsStartup } =
    await import("../../packages/desktop/src/preinstalled-tools/startup.ts");
  const dataRoot = await mkdtemp(join(tmpdir(), "tools-on-demand-"));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const input = { release: "production", dataRoot, tools: [{ toolId: "python", manifest: null }] };
  assert.equal(await needsPreinstalledToolsStartup(input), false);
  assert.equal(await needsPreinstalledToolsStartup({ ...input, tools: [{ manifest: {} }] }), true);
  const base = join(dataRoot, "preinstalled-tools", "production");
  const tool = join(base, "tools", "python");
  await mkdir(join(tool, "versions"), { recursive: true });
  await mkdir(join(tool, "staging"), { recursive: true });
  assert.equal(await needsPreinstalledToolsStartup(input), false);
  await writeFile(join(tool, "installation.json"), "{}");
  assert.equal(await needsPreinstalledToolsStartup(input), true);
  await rm(join(tool, "installation.json"));
  await mkdir(join(base, "bin"));
  await writeFile(join(base, "bin", "python"), "");
  assert.equal(await needsPreinstalledToolsStartup(input), true);
});

test("本地套餐配置不读取令牌或连接网络", async () => {
  const { createCodingPlanSubscriptionService } =
    await import("../../packages/services/src/coding-plan-subscription/codingPlanSubscriptionService.ts");
  const unexpected = () => assert.fail("unexpected remote lookup");
  const service = createCodingPlanSubscriptionService({
    localClientConfig: true,
    apiClient: { request: unexpected },
    loadOAuthAccountMaterial: unexpected,
    credentialService: { load: unexpected },
  });
  assert.equal(await service.getRequestVerificationConfig(), null);
  await service.getDynamicWorkflowClientConfig();
});

test("无端点时 Main 无需加载依赖 Electron 的遥测 SDK", async () => {
  const { default: client } =
    await import("../../packages/desktop/src/main/desktop-telemetry/index.ts");
  assert.equal(client, undefined);
});
