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

test(
  "插件管理进程保护在途安装，空闲 10 秒后退出且仅在下次操作重建",
  { timeout: 20_000 },
  async (t) => {
    const { setDataBaseDir } = await import("../../packages/services/src/paths.ts");
    const root = await mkdtemp(join(tmpdir(), "plugin-idle-"));
    const management = join(root, ".aibuddy", "plugin-workspace");
    const target = { workspacePath: root };
    const launches = [];
    // 子进程只模拟协议对端。收到安装后先报进度，等下一次清单查询才结束安装。
    const fixture = join(root, "protocol-peer.cjs");
    await writeFile(
      fixture,
      String.raw`
    const { createInterface } = require("node:readline");
    function send(message) { process.stdout.write(JSON.stringify(message) + "\n"); }
    send({ method: "startup/storageState", params: {
      schemaVersion: 1, attemptId: "test", sequence: 1, databaseId: "test",
      databaseKind: "session", phase: "ready", elapsedMs: 0,
    } });
    let install;
    createInterface({ input: process.stdin }).on("line", (line) => {
      const {id, method, params} = JSON.parse(line);
      if (method === "process/childProcesses") return send({id, result: {processes: []}});
      if (method === "plugins/install") {
        install = id;
        return send({method: "plugins/operationProgress", params: {
          operationId: params.operationId, state: "refreshing"
        }});
      }
      if (method === "plugins/list") {
        send({id, result: {plugins: [], diagnostics: []}});
        if (install !== undefined) {
          send({id: install, result: {installedPlugins: [], dependencyClosure: [], diagnostics: []}});
          install = undefined;
        }
        return;
      }
      send({id, error: {code: -32601, message: method}});
    });
  `,
    );
    setDataBaseDir(root);
    const agent = createAIbuddyAgentService({
      commandResolver({ workspacePath }) {
        launches.push(workspacePath);
        return { command: process.execPath, args: [fixture], supportsStorageStartup: true };
      },
    });
    const extensions = createWindowHostExtensions({
      pluginManagement: { listPlugins: (params) => agent.listPlugins(params) },
      inventoryWorkspacePath: root,
      dataDir: join(root, "extensions"),
      agent,
      postToMain: () => {},
    });
    t.after(async () => {
      t.mock.timers.reset();
      extensions.dispose();
      try {
        await agent.disposeAllAndWait();
      } finally {
        setDataBaseDir(null);
        await rm(root, { recursive: true, force: true });
      }
    });
    const ready = Promise.withResolvers();
    const contribution = extensions.service.onDynamicContributions()((event) => {
      if (event.kind === "static" && event.table.rev >= 1) ready.resolve();
    });
    const sample = async () =>
      (await agent.collectLocalRuntimeChildProcesses()).map(({ pid, workspacePath }) => ({
        pid,
        workspacePath,
      }));
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    await agent.prepareStorage(target);
    extensions.announceReady();
    await ready.promise;
    contribution.dispose();
    const original = await sample();
    assert.deepEqual(
      original.map(({ workspacePath }) => workspacePath),
      [root, management],
    );
    t.mock.timers.tick(9_999);
    const progress = Promise.withResolvers();
    const listener = agent.onDynamicPluginOperationProgress("hold")(progress.resolve);
    const install = agent.installPlugin({
      ...target,
      pluginName: "fixture",
      marketplace: "local",
      operationId: "hold",
    });
    assert.equal((await Promise.race([progress.promise, install])).state, "refreshing");
    listener.dispose();
    t.mock.timers.tick(10_001);
    assert.deepEqual(await sample(), original);
    await agent.listPlugins(target);
    assert.deepEqual((await install).installedPlugins, []);
    t.mock.timers.tick(9_999);
    assert.deepEqual(await sample(), original);
    t.mock.timers.tick(1);
    assert.deepEqual(await sample(), [original[0]]);
    // 多个空闲周期内，正在挂载的扩展门面和进程采样都不应重拉清单。
    t.mock.timers.tick(60_000);
    assert.deepEqual(await sample(), [original[0]]);
    assert.deepEqual(launches, [root, management]);
    await Promise.all([agent.listPlugins(target), agent.listPlugins(target)]);
    assert.deepEqual(launches, [root, management, management]);
    const restarted = await sample();
    assert.deepEqual(restarted[0], original[0]);
    assert.equal(restarted[1].workspacePath, management);
    assert.notEqual(restarted[1].pid, original[1].pid);
  },
);

test("扩展清单等待预热，显式刷新可抢先，关闭后不会重启管理进程", { timeout: 15000 }, async (t) => {
  const home = await mkdtemp(join(tmpdir(), "extension-boot-"));
  const agent = createAIbuddyAgentService();
  const instances = [];
  t.after(async () => {
    for (const instance of instances) instance.dispose();
    await agent.disposeAllAndWait();
    await rm(home, { recursive: true, force: true });
  });
  for (const mode of ["ready", "failed", "explicit", "disposed"]) {
    const warmup = Promise.withResolvers();
    const read = Promise.withResolvers();
    let requests = 0;
    const instance = createWindowHostExtensions({
      pluginManagement: {
        async listPlugins() {
          requests++;
          read.resolve();
          return { plugins: [] };
        },
      },
      inventoryWorkspacePath: home,
      dataDir: join(home, mode),
      agent,
      postToMain() {},
    });
    instance.announceReady(warmup.promise);
    if (mode === "disposed") instance.dispose();
    else instances.push(instance);
    if (mode === "explicit") {
      instance.refreshInventory();
      await read.promise;
    }
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(requests, mode === "explicit" ? 1 : 0);
    if (mode === "failed") warmup.reject(new Error("unavailable"));
    else warmup.resolve();
    if (mode !== "disposed") await read.promise;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(requests, mode === "disposed" ? 0 : 1);
  }
});
