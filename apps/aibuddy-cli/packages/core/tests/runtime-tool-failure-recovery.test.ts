import { describe, expect, it } from "vitest";
import {
  CoreErrorType,
  SessionEventType,
  createCoreError,
  createSessionId,
  modelMessageContentToText,
} from "@aibuddy/contracts";
import { detectRepeatedToolResultWarnings } from "../src/runtime/helpers/model-anomaly.js";
import { createToolRegistry } from "../src/tool/registry.js";
import { createTestAgentRuntime } from "./test-agent-runtime.js";
import { createTestSessionEventStore } from "./test-event-store.js";
import { createTestModelFactory } from "./test-runtime-model.js";

const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
const output = (error: string) => ({
  isError: true,
  content: [{ type: "text", text: error }],
});

async function run(
  attempts: { input: Record<string, unknown>; result: unknown }[],
  options: { toolName?: string; readOnly?: boolean; threshold?: number; budget?: number } = {},
) {
  const sessionId = createSessionId("tool-recovery");
  const eventStore = createTestSessionEventStore();
  const registry = createToolRegistry();
  const calls: string[] = [];
  const contexts: string[] = [];
  const work = options.toolName ?? "Work";
  const runtime = createTestAgentRuntime(
    sessionId,
    {
      mode: "yolo",
      modelAnomalyGuard: {
        repeatedToolCallWarningThreshold: 0,
        repeatedToolResultWarningThreshold: options.threshold ?? 2,
        maxBudgetWarningsPerTurn: options.budget ?? 3,
      },
    },
    {
      eventStore,
      toolRegistry: registry,
      modelFactory: createTestModelFactory({
        async generateText(request) {
          const prompt = request.messages
            .map((message) => modelMessageContentToText(message.content))
            .join("\n");
          const attempt = attempts[contexts.length];
          contexts.push(prompt);
          const check = prompt.includes("read-only check") && !calls.includes("Check");
          if (!attempt && !check) return { finishReason: "stop", text: "done", usage };
          return {
            finishReason: "tool-calls",
            text: "",
            usage,
            toolCalls: [
              {
                id: "tool-" + contexts.length,
                name: check ? "Check" : work,
                input: attempt?.input ?? {},
              },
            ],
          };
        },
      }),
    },
  );
  // 内置工具由构造函数装配，测试替身要在其后注册，避免触发真实 Bash。
  for (const name of [work, "Check"]) {
    const readOnly = name === "Check" || options.readOnly === true;
    registry.unregister(name);
    registry.register({
      inputSchema: {},
      metadata: {
        name,
        readOnly,
        sideEffectScope: readOnly ? "none" : "workspace",
        needsApproval: false,
        concurrentSafe: readOnly,
        destructive: false,
        riskLevel: "low",
      },
      handler: async () => {
        const result = attempts[calls.length]?.result;
        calls.push(name);
        if (name === "Check") return "already applied";
        if (result instanceof Error) throw result;
        return result;
      },
    });
  }
  await runtime.executeTurn("perform the operation");
  const warnings = (await eventStore.getEvents(sessionId))
    .filter((e) => e.type === SessionEventType.ModelAnomalyWarning)
    .map((e) => e.payload);
  return { calls, contexts, warnings };
}

describe("tool failure recovery", () => {
  const input = { path: "/tmp/private.xlsx" };
  const missing = { input, result: output("ENOENT at 2026-01-01T01:02:03Z") };

  it("detects the same MCP failure despite a changed limit and timestamp without disclosing it", async () => {
    const { contexts, warnings } = await run(
      [
        missing,
        { input: { ...input, limit: 9 }, result: output("ENOENT at 2026-01-01T02:03:04Z") },
      ],
      { readOnly: true },
    );
    expect(warnings).toMatchObject([
      { category: "repeated_tool_result", observedCount: 2, warningInjected: true },
    ]);
    expect(JSON.stringify(warnings)).not.toContain("private");
    expect(contexts[2]).toContain("Change strategy");
    expect(contexts[2]).not.toContain("exactly the same input");
  });

  it("clears stale failures on success and separates targets and diagnostics", async () => {
    const { warnings } = await run([
      missing,
      { ...missing, input: { path: "other" } },
      { input, result: "updated" },
      missing,
      { input, result: output("EISDIR") },
    ]);
    expect(warnings).toEqual([]);
    const thrown = await run([
      { input, result: new Error("Invalid workbook") },
      { input, result: new Error("Disk full") },
    ]);
    expect(thrown.warnings).toEqual([]);
  });

  it.each([
    createCoreError(CoreErrorType.ToolTimeout, "deadline"),
    output('{"ok":false,"error":"cua_outcome_unknown"}'),
  ])("prompts for readback on the first uncertain write", async (result) => {
    const { calls, warnings } = await run([
      { input, result },
      { input, result: "duplicate write" },
    ]);
    expect(calls).toEqual(["Work", "Check"]);
    expect(warnings).toEqual([]);
  });

  it("never recommends bypassing a denial and respects the warning budget", async () => {
    const denied = {
      input,
      result: createCoreError(CoreErrorType.PermissionDenied, "not allowed"),
    };
    const { contexts } = await run([denied, denied]);
    expect(contexts[2]).toContain("Do not bypass");
    for (const options of [{ threshold: 0 }, { budget: 0 }, { readOnly: true }]) {
      const result = await run([{ input, result: output("timeout") }], options);
      expect(result.calls).toEqual(["Work"]);
    }
    const skipped = await run([missing, missing], { budget: 0 });
    expect(skipped.warnings).toMatchObject([{ warningInjected: false }]);
  });

  it("treats a nonzero command exit according to Bash semantics", async () => {
    const failure = { status: "failed", exitCode: 1, interrupted: false, stderr: "failed" };
    const attempts = (result: typeof failure) =>
      [1, 2].map((timeout) => ({
        input: { command: "rg query /dev/null", timeout },
        result,
      }));
    const failed = await run(attempts(failure), { toolName: "Bash" });
    expect(failed.contexts[2]).toContain("Change strategy");
    const noMatch = { ...failure, returnCodeInterpretation: "No matches found" };
    const searched = await run(attempts(noMatch), { toolName: "Bash" });
    expect(searched.warnings).toEqual([]);
  });

  it("starts fresh when failures leave the window or the target recovers", () => {
    const state = { anomalyWarningsInjected: 0 };
    const item = { input, resultContent: null, toolName: "Work", toolCallId: "a" };
    const failure = {
      ...item,
      failure: { strategy: "read-back" as const, diagnostic: "unconfirmed" },
    };
    const detect = () => detectRepeatedToolResultWarnings([failure], state, {});
    expect(detect()).toMatchObject([{ readbackOnly: true }]);
    expect(detect()).toMatchObject([{ observedCount: 2, readbackOnly: false }]);
    expect(detect()).toEqual([]);
    for (let i = 0; i < 9; i++) {
      detectRepeatedToolResultWarnings([{ ...item, toolName: "TaskOutput" }], state, {});
    }
    expect(detect()).toMatchObject([{ observedCount: 1, readbackOnly: true }]);
    detectRepeatedToolResultWarnings([{ ...item, resultContent: "ok" }], state, {});
    expect(detect()).toMatchObject([{ observedCount: 1, readbackOnly: true }]);
  });

  it("keeps only digests and never counts the same batch twice or warns on polling", () => {
    const state = { anomalyWarningsInjected: 0 };
    const item = { input, resultContent: "private result", toolName: "Work", toolCallId: "a" };
    const poll = { ...item, toolName: "TaskOutput" };
    expect(detectRepeatedToolResultWarnings([item, item, poll], state, {})).toEqual([]);
    expect(detectRepeatedToolResultWarnings([poll], state, {})).toEqual([]);
    expect(JSON.stringify(state)).not.toContain("private");
  });
});
