import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE, type McpStdioServerConfig } from "@aibuddy/contracts";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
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
