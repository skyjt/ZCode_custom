import { expect, it, vi } from "vitest";
import type { McpServerToolSnapshot } from "@aibuddy/contracts";
import { createRuntime, mcpStatus, tool } from "../mcp-runtime-fixture.js";

function fixture(outcome: "done" | "abort" | "error" | "guide") {
  const descriptor = tool("local", "ping");
  const cold = {
    status: mcpStatus("connected"),
    deferred: { identity: "project", tools: [descriptor] },
  };
  const snapshot: Record<string, McpServerToolSnapshot> = { local: cold };
  const trace: string[] = [];
  const release = vi.fn(async () => {
    snapshot.local = cold;
  });
  const controller = new AbortController();
  const { runtime } = createRuntime({
    label: "task-" + outcome,
    snapshot,
    permissionBroker: { requestPermission: async () => ({ decision: "allow" }) },
    mcpPort: {
      waitForServer: async (_name, options) => {
        if (options.reconnect && snapshot.local?.deferred) {
          options.registerTurnCleanup?.(release);
          snapshot.local = {
            status: mcpStatus("connected"),
            toolsVersion: "1",
            tools: [descriptor],
          };
        }
        return { timedOut: false };
      },
      callTool: async (request) => {
        trace.push(String(request.trace?.turnId));
        if (outcome === "abort") controller.abort();
        if (outcome === "guide" && trace.length === 1) {
          await runtime.steerTurn({
            input: "start a different task",
            delivery: "guide",
            expectedTurnId: runtime.getActiveTurnInfo()?.turnId,
            inputPresentation: "user_steer",
          });
        }
        return { content: [{ type: "text", text: "pong" }] };
      },
    },
    respond(_request, index) {
      if (index === 1 && outcome === "error") throw new Error("fixture ended");
      if (index % 3 === 2) return;
      return {
        text: "",
        finishReason: "tool-calls",
        usage: {},
        toolCalls: [{ id: "ping" + index, name: "mcp__local__ping", input: {} }],
      };
    },
  });
  return { runtime, trace, release, controller };
}

it("keeps one identity across tool calls, releases on completion and starts a new scope next turn", async () => {
  const { runtime, trace, release } = fixture("done");
  try {
    await runtime.executeTurn("first");
    expect(trace).toHaveLength(2);
    expect(trace[0]).not.toBe("undefined");
    expect(trace[1]).toBe(trace[0]);
    expect(release).toHaveBeenCalledOnce();
    await runtime.executeTurn("second");
    expect(trace).toHaveLength(4);
    expect(trace[2]).not.toBe(trace[0]);
    expect(trace[3]).toBe(trace[2]);
    expect(release).toHaveBeenCalledTimes(2);
  } finally {
    runtime.beginShutdown();
  }
});

it.each(["abort", "error"] as const)(
  "releases on %s even when no further model call succeeds",
  async (outcome) => {
    const { runtime, trace, release, controller } = fixture(outcome);
    try {
      await runtime
        .executeTurn("test", undefined, { abortSignal: controller.signal })
        .catch(() => undefined);
      expect(trace).toHaveLength(1);
      expect(release).toHaveBeenCalledOnce();
    } finally {
      runtime.beginShutdown();
    }
  },
);

it("releases before processing a new user instruction within the same turn", async () => {
  const { runtime, trace, release } = fixture("guide");
  try {
    await runtime.executeTurn("first");
    expect(trace).toHaveLength(2);
    expect(trace[0]).toEqual(trace[1]);
    expect(release).toHaveBeenCalledTimes(2);
  } finally {
    runtime.beginShutdown();
  }
});

it.each([true, false])(
  "delegates build confirmation only to the adapter's current task owner (%s)",
  async (owned) => {
    const descriptor = tool("uos_vision", "click");
    const snapshot = {
      uos_vision: { status: mcpStatus("connected"), tools: [descriptor], toolsVersion: "1" },
    };
    const requestPermission = vi.fn(async () => ({ decision: "allow" as const }));
    const callTool = vi.fn(async () => ({ content: [{ type: "text" as const, text: "done" }] }));
    const { runtime } = createRuntime({
      label: "confirmation-" + owned,
      snapshot,
      servers: { uos_vision: { type: "stdio", command: "fixture", args: [] } },
      permissionBroker: { requestPermission },
      mcpPort: {
        waitForServer: async (_name, options) => {
          options.registerTurnCleanup?.(async () => {}, owned ? () => true : undefined);
          return { timedOut: false };
        },
        callTool,
      },
      respond: (_request, index) =>
        index === 0
          ? {
              text: "",
              finishReason: "tool-calls",
              usage: {},
              toolCalls: [{ id: "c", name: "mcp__uos_vision__click", input: {} }],
            }
          : undefined,
    });
    try {
      await runtime.executeTurn("test");
      expect(callTool).toHaveBeenCalledOnce();
      expect(requestPermission).toHaveBeenCalledTimes(owned ? 0 : 1);
    } finally {
      runtime.beginShutdown();
    }
  },
);

it("fails closed when the task's confirmation owner changes after admission", async () => {
  const descriptor = tool("uos_vision", "click");
  const current = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
  const callTool = vi.fn(async () => ({ content: [{ type: "text" as const, text: "done" }] }));
  const { runtime } = createRuntime({
    label: "stale-confirmation",
    snapshot: {
      uos_vision: { status: mcpStatus("connected"), tools: [descriptor], toolsVersion: "1" },
    },
    servers: { uos_vision: { type: "stdio", command: "fixture", args: [] } },
    permissionBroker: { requestPermission: async () => ({ decision: "allow" }) },
    mcpPort: {
      waitForServer: async (_name, options) => {
        options.registerTurnCleanup?.(async () => {}, current);
        return { timedOut: false };
      },
      callTool,
    },
    respond: (_request, index) =>
      index === 0
        ? {
            text: "",
            finishReason: "tool-calls",
            usage: {},
            toolCalls: [{ id: "c", name: "mcp__uos_vision__click", input: {} }],
          }
        : undefined,
  });
  try {
    await runtime.executeTurn("test");
    expect(current).toHaveBeenCalledTimes(2);
    expect(callTool).not.toHaveBeenCalled();
  } finally {
    runtime.beginShutdown();
  }
});
