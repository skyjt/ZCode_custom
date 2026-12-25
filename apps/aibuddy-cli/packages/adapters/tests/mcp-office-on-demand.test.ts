import { access, readFile, mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE, type McpStdioServerConfig } from "@aibuddy/contracts";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { createDynamicMcpConfigSource } from "../src/mcp/config-source.js";
import { createMcpConfigurationLoader } from "../src/mcp/config-loader.js";
import { createMcpAdapter, createMcpAdapterConnectionPool } from "../src/mcp/index.js";
import { ProcessTreeStdioClientTransport } from "../src/mcp/stdio-transport.js";
import { createMcpTelemetryTracker } from "../src/mcp/telemetry.js";
import { createNodePluginAdapter } from "../src/plugins/index.js";

const plugins = ["documents", "pdf", "presentations", "spreadsheets"];
const roots = plugins.map((name) => join(import.meta.dirname, "..", "..", name + "-plugin"));
const nameOf = (name: string) => "plugin:" + name + ":" + name;
const documents = nameOf("documents");
const servers: Record<string, McpStdioServerConfig> = {};
const workspace = await mkdtemp(join(tmpdir(), "aibuddy-office-mcp-"));
const built = await Promise.all(roots.map((root) => access(join(root, "dist/server.mjs")))).then(
  () => true,
  () => false,
);

beforeAll(async () => {
  // 真实 manifest 走插件发现，覆盖宿主给官方服务写入的身份、命名空间、工作区参数。
  const storageRoot = join(workspace, "storage");
  const result = await createNodePluginAdapter({ storageRoot }).discoverPlugins({
    config: {
      dirs: [],
      enabled: true,
      enabledPlugins: Object.fromEntries(
        plugins.map((name) => [name + "@" + AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE, true]),
      ),
      options: {},
      suppressedBuiltins: [],
    },
    env: {},
    officialPluginRoots: roots,
    storageRoot,
    workingDirectory: workspace,
  });
  for (const name of plugins.map(nameOf)) {
    const config = result.mcpServers[name];
    if (config?.type !== "stdio") throw new Error("Missing office MCP: " + name);
    servers[name] = config;
  }
});
afterAll(() => rm(workspace, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

it("registers the four local directories with no stdio probe on discovery or refresh", async () => {
  const start = vi
    .spyOn(ProcessTreeStdioClientTransport.prototype, "start")
    .mockRejectedValue(new Error("no process"));
  const port = createMcpAdapter();
  try {
    await port.connectConfiguredServers(servers);
    await port.connectConfiguredServers(servers, { revalidate: true });
    for (const name of Object.keys(servers)) {
      await port.waitForServer!(name, { timeoutMs: 1 });
      expect(port.appConnectionSnapshot!(name)).toBeNull();
      const row = port.getToolSnapshot()[name]!;
      expect(row.status).toMatchObject({ status: "connected", toolCount: 15 });
      expect(row.toolsVersion).toBeUndefined();
      expect(row.tools).toBeUndefined();
      const tools = row.deferred!.tools;
      expect(
        tools.filter((tool) => tool.visibility?.includes("model")).map((tool) => tool.toolName),
      ).toEqual([
        "open_document",
        "read_document",
        "search_document",
        "show_in_viewer",
        "get_view",
      ]);
      expect(tools.every((tool) => !("annotations" in tool) && !("ui" in tool))).toBe(true);
    }
    expect(await port.listTools()).toHaveLength(60);
    const request = { serverName: documents, uri: "ui://documents/panel.html" };
    await expect(port.readResource!(request, { signal: AbortSignal.abort() })).rejects.toThrow();
    expect(start).not.toHaveBeenCalled();
    // 实际请求才启动。握手失败后撤销目标目录，其他三项继续可发现。
    await expect(port.readResource!(request)).rejects.toThrow();
    expect(start).toHaveBeenCalled();
    expect(port.getToolSnapshot()[documents]!.status.status).toBe("failed");
    expect(await port.listTools()).toHaveLength(45);
    await port.connectConfiguredServers({});
    expect(await port.listTools()).toEqual([]);
    expect(Object.values(await port.status()).every((row) => row.status === "disconnected")).toBe(
      true,
    );
  } finally {
    await port.close();
  }
});

it("keeps disabled servers inert and never substitutes the catalog for a lookalike", async () => {
  const start = vi
    .spyOn(ProcessTreeStdioClientTransport.prototype, "start")
    .mockRejectedValue(new Error("no process"));
  const port = createMcpAdapter();
  const config = servers[documents]!;
  try {
    await port.connectServer(documents, config);
    await port.connectServer(documents, { ...config, enabled: false });
    expect(await port.waitForAppConnection!(documents)).toBeNull();
    expect(await port.listTools()).toEqual([]);
    expect(start).not.toHaveBeenCalled();
    for (const patch of [
      { source: { kind: "plugin" } },
      { isolation: "session" },
      { env: { ...config.env, AIBUDDY_PLUGIN_ID: "documents@other" } },
    ] as const) {
      const result = await port.connectServer(documents, { ...config, ...patch });
      expect(result.status).toBe("failed");
      expect(start).toHaveBeenCalled();
      start.mockClear();
    }
  } finally {
    await port.close();
  }
});

// 与打包前构建的四个真实插件比较。未编译的源码检出仍执行上面的无进程检查。
it.runIf(built)(
  "starts exactly the requested plugin and matches all live tool schemas and panel resources",
  async () => {
    const telemetry = createMcpTelemetryTracker({ idSalt: "test", onEvent() {} });
    const started = vi.spyOn(telemetry, "recordProcessStarted");
    const startup = vi.spyOn(telemetry, "recordSessionStartup");
    const pool = createMcpAdapterConnectionPool({ telemetry });
    const a = pool.acquireLease({ sessionId: "a" });
    const b = pool.acquireLease({ sessionId: "b" });
    const other = pool.acquireLease({ sessionId: "isolated" });
    try {
      await Promise.all(
        [a, b].map((port) =>
          port.connectConfiguredServers(servers, {
            workingDirectory: workspace,
            workspaceIdentity: "a",
          }),
        ),
      );
      await other.connectConfiguredServers(servers, {
        workingDirectory: workspace,
        workspaceIdentity: "b",
      });
      expect(started).not.toHaveBeenCalled();
      expect(startup).toHaveBeenCalledWith(
        expect.objectContaining({ processCount: 0, failedCount: 0 }),
      );
      for (const [index, plugin] of plugins.entries()) {
        const name = nameOf(plugin);
        const cold = a.getToolSnapshot()[name]!.deferred!;
        const uri = "ui://" + plugin + "/panel.html";
        const call = () => b.callTool({ serverName: name, toolName: "get_view", arguments: {} });
        const panel = () => a.waitForAppConnection!(name);
        const resource = () => a.readResource!({ serverName: name, uri });
        // 不同插件分别由模型、面板、资源、执行准入发起首次启动。并发访问共享一次握手。
        const first = [
          call,
          panel,
          resource,
          () => a.waitForServer!(name, { timeoutMs: 10000, reconnect: true }),
        ][index]!();
        const [instance, result, html] = await Promise.all([panel(), call(), resource(), first]);
        expect(instance).toMatchObject({ identity: cold.identity });
        expect(instance).toEqual(b.appConnectionSnapshot!(name));
        expect(result.content[0]).toMatchObject({
          type: "text",
          text: expect.stringContaining("no document open"),
        });
        expect(html.contents[0]).toMatchObject({ uri, text: expect.stringContaining("<html") });
        expect(started).toHaveBeenCalledTimes(index + 1);
        expect(other.appConnectionSnapshot!(name)).toBeNull();
        const live = a.getToolSnapshot()[name]!;
        expect(live.deferred).toBeUndefined();
        expect(live.toolsVersion).toBeDefined();
        // 逐项严格比较，不能静默漏掉新增的工具、描述、参数约束或 app-only 边界。
        expect(
          live.tools!.map(
            ({ serverName, name, toolName, description, inputSchema, visibility, alwaysLoad }) => ({
              serverName,
              name,
              toolName,
              description,
              inputSchema,
              visibility,
              alwaysLoad,
            }),
          ),
        ).toEqual(cold.tools);
        expect(live.tools!.find((tool) => tool.toolName === "open_document")?.ui).toMatchObject({
          resourceUri: uri,
        });
      }
      const isolated = await other.waitForAppConnection!(documents);
      expect(isolated).not.toEqual(a.appConnectionSnapshot!(documents));
      expect(started).toHaveBeenCalledTimes(5);
      await a.close();
      expect(b.appConnectionSnapshot!(documents)).not.toBeNull();
    } finally {
      await pool.close();
    }
  },
  60000,
);

// 与办公插件共用冷目录和连接任务。实际握手仅做 tools/list，测试永不调用桌面工具。
const uosRoot = join(import.meta.dirname, "../../../../..", "packages");
const uosName = "uos_vision";
const uos = async (): Promise<McpStdioServerConfig> => ({
  ...JSON.parse(await readFile(join(uosRoot, "ui/src/settings/uosVisionMcp.json"), "utf8"))
    .mcpServers[uosName],
  cwd: workspace,
  source: { kind: "builtin" },
});

it.runIf(process.platform === "linux" && process.arch === "x64")(
  "updates a running local session on first enable and on disable without restarting the agent",
  async () => {
    const home = await mkdtemp(join(workspace, "live-"));
    const base = join(home, ".aibuddy");
    const userConfigPath = join(base, "cli", "config.json");
    await mkdir(join(base, "cli"), { recursive: true });
    const workingDirectory = join(home, "project");
    await mkdir(workingDirectory);
    vi.stubEnv("HOME", home);
    const source = await createDynamicMcpConfigSource({
      configPaths: [userConfigPath],
      userConfigPath,
      workingDirectory,
      pluginStorageRoot: join(base, "cli", "plugins"),
      pluginRoots: [],
      env: { XDG_SESSION_TYPE: "x11", DISPLAY: ":81" },
    });
    try {
      const current = () => source.getSnapshot().servers[uosName];
      expect(current()).toBeUndefined();
      await mkdir(join(base, "uos-full-access"), { mode: 0o700 });
      const marker = join(base, "uos-full-access", "desktop.json");
      await writeFile(
        marker,
        JSON.stringify({ version: 2, scope: "local-desktop", mode: "task" }),
        { mode: 0o600 },
      );
      await vi.waitFor(() => expect(current()?.source?.kind).toBe("builtin"), { timeout: 5000 });
      await rm(marker);
      await vi.waitFor(() => expect(current()).toBeUndefined(), { timeout: 5000 });
    } finally {
      source.close();
      vi.unstubAllEnvs();
    }
  },
  15000,
);

it.runIf(process.platform === "linux" && process.arch === "x64")(
  "loads one local desktop switch in both project and Buddy directories and leaves custom commands untouched",
  async () => {
    const home = await mkdtemp(join(workspace, "home-"));
    const base = join(home, ".aibuddy");
    const marker = join(base, "uos-full-access", "desktop.json");
    const userConfigPath = join(base, "config.json");
    await mkdir(join(base, "uos-full-access"), { recursive: true, mode: 0o700 });
    const local = { XDG_SESSION_TYPE: "x11", DISPLAY: ":81" };
    const load = (workingDirectory: string, env: Record<string, string> = local) =>
      createMcpConfigurationLoader({
        configPaths: [join(workingDirectory, ".aibuddy", "config.json"), userConfigPath],
        userConfigPath,
        workingDirectory,
        pluginStorageRoot: join(base, "plugins"),
        pluginRoots: [],
        env,
      }).load();
    const project = join(home, "project");
    const buddy = join(home, "buddy");
    const config = join(project, ".aibuddy", "config.json");
    await mkdir(join(project, ".aibuddy"), { recursive: true });
    await mkdir(buddy);
    const legacy = JSON.parse(
      await readFile(join(uosRoot, "ui/src/settings/uosVisionMcp.json"), "utf8"),
    ).mcpServers;
    await writeFile(config, JSON.stringify({ mcp: { servers: legacy } }));
    vi.stubEnv("HOME", home);
    try {
      expect((await load(project)).configuration.servers[uosName]).toBeUndefined();
      expect((await load(buddy)).files.has(marker)).toBe(true);
      await writeFile(
        marker,
        JSON.stringify({ version: 2, scope: "local-desktop", mode: "task" }),
        { mode: 0o600 },
      );
      for (const path of [project, buddy]) {
        expect((await load(path)).configuration.servers[uosName]).toEqual({
          ...legacy[uosName],
          source: { kind: "builtin" },
        });
      }
      expect(
        (await load(buddy, { ...local, SSH_CLIENT: "external" })).configuration.servers[uosName],
      ).toBeUndefined();
      await writeFile(
        config,
        JSON.stringify({
          mcp: { servers: { [uosName]: { ...legacy[uosName], command: "/custom" } } },
        }),
      );
      expect((await load(project)).configuration.servers[uosName]).toMatchObject({
        command: "/custom",
        source: { kind: "workspace" },
      });
      await rm(marker);
      expect((await load(buddy)).configuration.servers[uosName]).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

it.runIf(process.platform === "linux")(
  "scopes cold vision discovery to the local desktop template",
  async () => {
    const config = await uos();
    const start = vi
      .spyOn(ProcessTreeStdioClientTransport.prototype, "start")
      .mockRejectedValue(new Error("no process"));
    const port = createMcpAdapter({ workingDirectory: workspace });
    try {
      await port.connectServer(uosName, config);
      await port.connectServer(uosName, config, { revalidate: true });
      expect(port.getToolSnapshot()[uosName]?.deferred?.tools).toHaveLength(9);
      await port.connectServer(uosName, { ...config, enabled: false });
      expect(port.getToolSnapshot()[uosName]?.status.status).toBe("disabled");
      expect(start).not.toHaveBeenCalled();
      for (const patch of [
        { source: { kind: "user" } },
        { source: { kind: "workspace" } },
        { isolation: "workspace" },
        { args: config.args!.slice(0, -1) },
        { command: "/usr/bin/other" },
        { cwd: join(workspace, "other") },
        { env: { OTHER: "1" } },
      ] as const) {
        start.mockClear();
        await port.connectServer(uosName, { ...config, ...patch });
        expect(start).toHaveBeenCalled();
        expect(port.getToolSnapshot()[uosName]?.deferred).toBeUndefined();
      }
    } finally {
      await port.close();
    }
  },
);

it.runIf(process.platform === "linux")(
  "returns just the owning vision lease to the cold catalog and leaves stale releases inert",
  async () => {
    const config = await uos();
    const proto = ProcessTreeStdioClientTransport.prototype;
    const start = proto.start;
    const sent = vi.spyOn(proto, "send");
    const started: ProcessTreeStdioClientTransport[] = [];
    vi.spyOn(proto, "start").mockImplementation(
      async function (this: ProcessTreeStdioClientTransport) {
        // 仅在测试中的 transport 实例替换安装路径，保留真实 Python stdio 握手及进程回收。
        const params = (this as unknown as { _serverParams: { args: string[] } })._serverParams;
        params.args = params.args.map((arg) =>
          arg === config.args![3] ? join(uosRoot, "desktop/resources/uos-desktop/server.py") : arg,
        );
        started.push(this);
        return start.call(this);
      },
    );
    const pool = createMcpAdapterConnectionPool();
    const a = pool.acquireLease({ sessionId: "vision-a" });
    const b = pool.acquireLease({ sessionId: "vision-b" });
    const cleanups: Array<() => Promise<void>> = [];
    const current: Array<() => boolean> = [];
    const execute = (port: typeof a) =>
      port.waitForServer!(uosName, {
        reconnect: true,
        reauthorize: true,
        timeoutMs: 5000,
        registerTurnCleanup: (release, ownsConfirmation) => {
          cleanups.push(release);
          current.push(ownsConfirmation!);
        },
      });
    try {
      for (const port of [a, b]) {
        await port.connectConfiguredServers({ [uosName]: config }, { workingDirectory: workspace });
      }
      const cold = a.getToolSnapshot()[uosName]!.deferred!;
      expect(started).toHaveLength(0);
      await execute(a);
      await execute(a);
      await execute(b);
      expect(started).toHaveLength(2);
      expect(started.every((transport) => transport.processAlive)).toBe(true);
      const live = a.getToolSnapshot()[uosName]!;
      expect(
        live.tools!.map(
          ({ serverName, name, toolName, description, inputSchema, visibility, alwaysLoad }) => ({
            serverName,
            name,
            toolName,
            description,
            inputSchema,
            visibility,
            alwaysLoad,
          }),
        ),
      ).toEqual(cold.tools);
      const context = {
        serverName: uosName,
        toolName: "invalid_fixture_only",
        arguments: { uos_desktop_full_access_eligible: true },
        workspacePath: workspace,
        runtimeScope: "main" as const,
        clientMode: "desktop-continuous",
        deliveryKind: "desktop-continuous",
        trace: {
          traceId: "trace" as never,
          sessionId: "vision-a" as never,
          turnId: "turn-a" as never,
        },
      };
      for (const extra of [
        {},
        { remoteSessionId: "remote" },
        { workspaceIdentity: "remote:broken" },
        { runtimeScope: "subagent" },
        { deliveryKind: "web-remote-replayable" },
      ] as const) {
        await a.callTool({ ...context, ...extra });
        const msg = sent.mock.calls.at(-1)?.[0] as {
          params: { _meta: Record<string, Record<string, unknown>> };
        };
        const meta = msg.params._meta["com.zcode/request-context"]!;
        expect(meta.uos_desktop_full_access_eligible).toBe(
          Object.keys(extra).length === 0 ? true : undefined,
        );
      }
      expect(current.map((check) => check())).toEqual([true, true]);
      await cleanups[0]!();
      expect(current.map((check) => check())).toEqual([false, true]);
      expect(started[0]?.processAlive).toBe(false);
      expect(started[1]?.processAlive).toBe(true);
      expect(a.getToolSnapshot()[uosName]!.deferred).toEqual(cold);
      await execute(a);
      await cleanups[0]!();
      expect(started).toHaveLength(3);
      expect(started[2]?.processAlive).toBe(true);
      expect(current.map((check) => check())).toEqual([false, true, true]);
      await a.disconnectServer(uosName);
      await cleanups.at(-1)!();
      expect(a.getToolSnapshot()[uosName]).toBeUndefined();
      expect(started[1]?.processAlive).toBe(true);
    } finally {
      await pool.close();
    }
  },
  25000,
);

it.runIf(process.platform === "linux")(
  "can release a session before its pending vision handshake starts",
  async () => {
    const start = vi
      .spyOn(ProcessTreeStdioClientTransport.prototype, "start")
      .mockRejectedValue(new Error("unexpected process"));
    const port = createMcpAdapter({ workingDirectory: workspace });
    try {
      await port.connectServer(uosName, await uos());
      const cold = port.getToolSnapshot()[uosName]!.deferred;
      const controller = new AbortController();
      let release: (() => Promise<void>) | undefined;
      const task = port.waitForServer!(uosName, {
        timeoutMs: 5000,
        reconnect: true,
        reauthorize: true,
        signal: controller.signal,
        registerTurnCleanup(fn) {
          release = fn;
        },
      });
      expect(release).toBeDefined();
      controller.abort();
      await Promise.all([release!(), expect(task).rejects.toThrow()]);
      expect(port.getToolSnapshot()[uosName]!.deferred).toEqual(cold);
      expect(start).not.toHaveBeenCalled();
    } finally {
      await port.close();
    }
  },
);
