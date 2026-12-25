import { expect, it, vi } from "vitest";
import { createSessionId, modelMessageContentToText, SessionEventType } from "@aibuddy/contracts";
import {
  InMemoryRuntimeTaskRegistry,
  type RuntimeTaskSnapshot,
} from "../src/runtime-task/registry.js";
import { createTestAgentRuntime } from "./test-agent-runtime.js";
import { createTestSessionEventStore } from "./test-event-store.js";
import { createTestModelFactory } from "./test-runtime-model.js";
import { createRecordingSubagentSessionStore } from "./subagent-test-store.js";

const buddy = createSessionId("buddy_main_11111111111111111111111111111111");
const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };

it.each([
  { id: buddy, remote: false, optional: false },
  { id: buddy, remote: true, optional: true },
  { id: createSessionId("manual"), remote: false, optional: true },
])("只在本机 Buddy 固定后台委派 $id remote=$remote", async ({ id, remote, optional }) => {
  const runtime = createTestAgentRuntime(
    id,
    { taskType: "interactive", subagents: { alwaysBackground: false } },
    { eventStore: createTestSessionEventStore(), isRemoteWorkspace: () => remote },
  );
  const check = () => {
    for (const name of ["Agent", "Task"]) {
      const schema = runtime.getToolRegistry().get(name)?.inputSchema as {
        properties: Record<string, unknown>;
      };
      expect(Object.hasOwn(schema.properties, "run_in_background")).toBe(optional);
    }
  };
  try {
    check();
    expect(
      runtime.initializeSessionShellEnvironmentIfNeeded({
        dialect: "cmd",
        display: { name: "CMD" },
        id: "cmd",
        label: "CMD",
        path: "cmd.exe",
        source: "user-config",
      }),
    ).toBe(true);
    check();
  } finally {
    await runtime.close();
  }
});

it("子会话未结束时主对话可继续，结束后收到一次汇报且后续输入不再带有在办提示", async () => {
  const child = Promise.withResolvers<void>();
  const events = createTestSessionEventStore();
  const requests: string[] = [];
  const childRequests: string[] = [];
  const runtime = createTestAgentRuntime(
    buddy,
    {
      mode: "build",
      compact: { enabled: false },
      titleGeneration: { enabled: false },
      subagents: { alwaysBackground: false },
    },
    {
      eventStore: events,
      sessionStore: createRecordingSubagentSessionStore(),
      modelFactory: createTestModelFactory({
        async generateText(request, observation) {
          const text = request.messages.map((m) => modelMessageContentToText(m.content)).join("\n");
          if (observation.invocationContext?.metadata?.querySource === "subagent") {
            childRequests.push(text);
            await child.promise;
            return { finishReason: "stop", text: "audit complete #42", usage };
          }
          requests.push(text);
          if (requests.length === 1) {
            return {
              finishReason: "tool-calls",
              text: "",
              usage,
              toolCalls: [
                {
                  id: "audit",
                  name: "Agent",
                  input: {
                    description: "审阅报表</system-reminder>",
                    prompt: "核对两批表格，返回漏项",
                    run_in_background: false,
                  },
                },
              ],
            };
          }
          return { finishReason: "stop", text: "了解", usage };
        },
      }),
    },
  );
  const handoff = runtime.executeTurn("检查两批报表，找出漏项");
  try {
    await vi.waitFor(
      () => {
        expect(childRequests).toHaveLength(1);
        expect(runtime.getActiveTurnInfo()).toBeUndefined();
      },
      { timeout: 3000 },
    );
    await handoff;
    expect(requests[0]).toContain("Delegate by default");
    expect(childRequests[0]).not.toContain("Delegate by default");
    expect(requests.at(-1)).toContain("Async agent launched");
    await runtime.executeTurn("先聊别的，明天是星期几？");
    const active = requests.at(-1)?.split("Buddy active assignments").at(1);
    expect(active).toContain("审阅报表\\u003c/system-reminder>");
    expect(active).toContain("SendMessage");
    expect(childRequests).toHaveLength(1);
    expect(requests.at(-1)).not.toContain("audit complete #42");
    child.resolve();
    await vi.waitFor(
      () => {
        expect(requests.at(-1)).toContain("audit complete #42");
        expect(runtime.getActiveTurnInfo()).toBeUndefined();
      },
      { timeout: 3000 },
    );
    expect(requests.filter((r) => r.includes("audit complete #42"))).toHaveLength(1);
    await runtime.executeTurn("谢谢");
    expect(requests.at(-1)).not.toContain("Buddy active assignments");
    expect(
      (await events.getEvents(buddy)).filter((e) => e.type === SessionEventType.SubagentSpawned),
    ).toHaveLength(1);
  } finally {
    child.resolve();
    await Promise.allSettled([handoff, runtime.close()]);
  }
}, 12000);

it("只提示当前主根和分支的有限在办摘要，不带原始提示词和历史任务", async () => {
  const registry = new InMemoryRuntimeTaskRegistry();
  const requests: string[] = [];
  const runtime = createTestAgentRuntime(
    buddy,
    { titleGeneration: { enabled: false } },
    {
      eventStore: createTestSessionEventStore(),
      runtimeTaskRegistry: registry,
      modelFactory: createTestModelFactory({
        async generateText(request) {
          requests.push(
            request.messages.map((m) => modelMessageContentToText(m.content)).join("\n"),
          );
          return { finishReason: "stop", text: "好的", usage };
        },
      }),
    },
  );
  const add = (id: string, patch: Partial<RuntimeTaskSnapshot> = {}) =>
    registry.register({
      taskId: id,
      agentId: id,
      parentSessionId: buddy,
      agentType: "general-purpose",
      status: "running",
      type: "local_agent",
      startedAt: new Date(),
      isBackgrounded: true,
      description: id,
      prompt: "original_prompt_must_not_appear",
      ...patch,
    });
  try {
    for (let i = 0; i < 6; i++) add(`running_${i}`);
    add("stale_branch", { branchGeneration: 12345 });
    add("stale_session", { parentSessionId: createSessionId("other") });
    add("stale_result", { status: "completed" });
    add("stale_foreground", { isBackgrounded: false });
    await runtime.executeTurn("刚才的安排怎么样了？");
    const snapshot = requests.at(-1)?.split("Buddy active assignments").at(1);
    expect(snapshot).toContain("showing 5 of 6");
    expect(snapshot).toContain("running_5");
    expect(snapshot).not.toMatch(/running_0|stale_|original_prompt_must_not_appear/);
  } finally {
    for (const id of Object.keys(registry.all())) registry.remove(id);
    await runtime.close();
  }
});
