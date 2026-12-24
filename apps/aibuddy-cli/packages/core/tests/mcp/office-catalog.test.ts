import { expect, it, vi } from "vitest";
import { AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE, type McpServerToolSnapshot } from "@aibuddy/contracts";
import { AIBUDDY_PLUGIN_ID_ENV_KEY } from "@aibuddy/shared";
import type { AgentRuntimeInternal } from "../../src/runtime/internal.js";
import { createRuntime, mcpStatus, stdioServer, tool } from "../mcp-runtime-fixture.js";

it("advertises a deferred catalog to model and child but requires the live definition for execution", async () => {
  const offline = tool("local", "open");
  const snapshot: Record<string, McpServerToolSnapshot> = {
    local: {
      status: mcpStatus("connected"),
      deferred: {
        identity: "original",
        tools: [offline, { ...tool("local", "panel"), visibility: ["app"] }],
      },
    },
  };
  let source: { identity: string; generation: number } | null = null;
  const waitForServer = vi.fn(async (_name: string, opts: { reconnect?: boolean }) => {
    if (opts.reconnect) {
      source = { identity: "original", generation: 2 };
      snapshot.local = {
        status: mcpStatus("connected"),
        toolsVersion: "1",
        tools: [{ ...offline, annotations: { readOnlyHint: true } }, tool("local", "late")],
      };
    }
    return { timedOut: false };
  });
  const { runtime, requests } = createRuntime({
    label: "deferred-catalog",
    snapshot,
    mcpPort: { waitForServer, appConnectionSnapshot: () => source },
  });
  try {
    await runtime.executeTurn("prepare");
    const names = requests[0]!.tools?.map((item) => item.name);
    expect(names).toContain("mcp__local__open");
    expect(names).not.toContain("mcp__local__panel");
    const internal = runtime as unknown as AgentRuntimeInternal;
    const session = internal.mcpSession!;
    expect(internal.registry.get("mcp__local__open")!.mcpCatalogOnly).toBe(true);
    expect(session.read().tools[0]?.catalogOnly).toBe(true);
    const child = (await runtime.createChildMcpAccess(["local"])).deps.mcpPort!;
    expect(child.getToolSnapshot().local?.deferred?.tools).toHaveLength(2);
    expect(waitForServer).not.toHaveBeenCalled();
    const live = await session.resolve(session.read().tools[0]!);
    expect(live).toMatchObject({ descriptor: { annotations: { readOnlyHint: true } } });
    expect(waitForServer).toHaveBeenCalledOnce();
    expect(child.getToolSnapshot().local?.tools).toEqual([snapshot.local!.tools![0]]);
    source = { identity: "replaced", generation: 1 };
    expect(child.getToolSnapshot()).toEqual({});
  } finally {
    runtime.beginShutdown();
  }
});

it("never borrows stale offline tools after removal from the configuration", async () => {
  const { runtime } = createRuntime({
    label: "deferred-removed",
    servers: {},
    snapshot: {
      local: {
        status: mcpStatus("connected"),
        deferred: { identity: "removed", tools: [tool("local", "open")] },
      },
    },
  });
  try {
    const child = await runtime.createChildMcpAccess();
    expect(child.snapshot?.tools).toEqual([]);
    expect(child.deps.mcpPort!.getToolSnapshot().local?.deferred?.tools).toEqual([]);
  } finally {
    runtime.beginShutdown();
  }
});

it.each([
  ["off", "builtin"],
  ["local", "builtin"],
  ["off", "plugin"],
  ["local", "plugin"],
] as const)("uses only the current office catalog in %s mode and %s source", async (mode, kind) => {
  const serverName = "plugin:spreadsheets:spreadsheets";
  const name = "mcp__plugin_spreadsheets_spreadsheets__open_document";
  const waitForServer = vi.fn(async () => ({ timedOut: false }));
  const definition = { ...tool(serverName, "open_document"), description: "Office fixture." };
  const { runtime, requests } = createRuntime({
    label: `office-discovery-${mode}-${kind}`,
    toolSearchMode: mode,
    servers: {
      [serverName]: stdioServer({
        source: { kind },
        isolation: "workspace",
        env: { [AIBUDDY_PLUGIN_ID_ENV_KEY]: `spreadsheets@${AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE}` },
      }),
    },
    snapshot: {
      [serverName]: {
        status: mcpStatus("connected"),
        deferred: { identity: "office", tools: [definition] },
      },
    },
    mcpPort: { waitForServer },
    respond: (_, index) => {
      if (mode !== "local" || index !== 0) return;
      return {
        text: "",
        finishReason: "tool-calls",
        usage: {},
        toolCalls: [{ id: "find", name: "LocalToolSearch", input: { query: "请打开明细表" } }],
      };
    },
  });
  try {
    await runtime.executeTurn("汇总这些表格");
    const first = requests[0]!.tools?.find((item) => item.name === name);
    if (mode === "off") {
      if (kind === "builtin") {
        expect(first?.description).toContain("打开");
        expect(first?.description).toContain("表格");
      } else {
        expect(first?.description).toBe("Office fixture.");
      }
      expect(first?.description).toContain("Office fixture.");
      await runtime.executeTurn("再看一次");
      expect(requests[1]!.tools?.find((item) => item.name === name)).toEqual(first);
    } else {
      expect(first).toBeUndefined();
      expect(JSON.stringify(requests[1]!.messages).includes("Office fixture.")).toBe(
        kind === "builtin",
      );
    }
    expect(definition.description).toBe("Office fixture.");
    expect(waitForServer).not.toHaveBeenCalled();
  } finally {
    runtime.beginShutdown();
  }
});
