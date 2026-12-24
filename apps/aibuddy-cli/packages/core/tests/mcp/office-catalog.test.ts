import { expect, it, vi } from "vitest";
import type { McpServerToolSnapshot } from "@aibuddy/contracts";
import type { AgentRuntimeInternal } from "../../src/runtime/internal.js";
import { createRuntime, mcpStatus, tool } from "../mcp-runtime-fixture.js";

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
