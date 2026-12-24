import assert from "node:assert/strict";
import test from "node:test";
import { Emitter } from "@aibuddy/rpc";
import type { AIbuddyAgentServiceEvent } from "../src/aibuddy-agent/aibuddyAgent.js";
import { createAIbuddyAgentService } from "../src/aibuddy-agent/aibuddyAgentService.js";
import { SessionEventEmitters } from "../src/aibuddy-agent/aibuddySessionEventCoalescer.js";
import { createAIbuddyTaskIndexSyncer } from "../src/aibuddy-agent/aibuddyTaskIndexSyncer.js";
import { createAIbuddyTaskServiceAdapter } from "../src/aibuddy-agent/aibuddyTaskServiceAdapter.js";
import { collectServiceMemoryDiagnostics } from "../src/memoryDiagnostics.js";
import { TaskIndexRepo } from "../src/session/taskIndexRepo.js";

const workspace = { workspacePath: "/workspace" };
const target = { ...workspace, sessionId: "session" };
const count = (name: string) => collectServiceMemoryDiagnostics()[name];

test("获取 Event 不占用条目，最后一个监听者离开后仍可重用同一 Event", async (t) => {
  const service = createAIbuddyAgentService();
  t.after(() => service.disposeAll());
  const event = service.onDynamicProviderRuntimeHeadersRequest(target);
  const key = "agent.sessionEmitters";
  assert.equal(count(key), 0);
  const first = event(() => {});
  const second = service.onDynamicProviderRuntimeHeadersRequest(target)(() => {});
  assert.equal(count(key), 1);
  const remote = service.onDynamicProviderRuntimeHeadersRequest({
    ...target,
    workspaceIdentity: "remote:ssh:host:/workspace",
  })(() => {});
  assert.equal(count(key), 2);
  first.dispose();
  await service.disposeWorkspace(workspace);
  assert.equal(count(key), 2);
  second.dispose();
  assert.equal(count(key), 1);
  const again = event(() => {});
  second.dispose();
  assert.equal(count(key), 2);
  remote.dispose();
  again.dispose();
  assert.equal(count(key), 0);
});

test("批量订阅并释放不同会话后，Host 常驻的分发器数量回到基线", (t) => {
  const service = createAIbuddyAgentService();
  t.after(() => service.disposeAll());
  for (let id = 0; id < 2_000; id++) {
    const event = service.onDynamicProviderRuntimeHeadersRequest({
      ...workspace,
      sessionId: String(id),
    });
    event(() => {}).dispose();
  }
  assert.equal(count("agent.sessionEmitters"), 0);
});

for (const deliveryKind of ["continuous", "replayable"] as const) {
  test(`任务局部与全局订阅可独立重用和释放，保持 ${deliveryKind} 投递策略`, async (t) => {
    const agentService = createAIbuddyAgentService();
    const taskIndexRepo = new TaskIndexRepo();
    const taskIndexSyncer = createAIbuddyTaskIndexSyncer({ agentService, taskIndexRepo });
    const upstream = new Emitter<AIbuddyAgentServiceEvent>();
    agentService.onDynamicSessionEvent = (params) => {
      const replay = deliveryKind === "replayable";
      assert.equal(params.deliveryKind, replay ? "web-remote-replayable" : "desktop-continuous");
      assert.equal(params.includeSnapshot, replay);
      return upstream.event;
    };
    const service = createAIbuddyTaskServiceAdapter({
      aibuddyAgentService: agentService,
      taskIndexRepo,
      taskIndexSyncer,
    });
    t.after(() => service.disposeAll());
    const received: string[] = [];
    const publish = () =>
      upstream.fire({
        type: "userInput.response",
        requestId: "request",
        response: { action: "cancel" },
      });
    const local = service.onDynamicTaskEvent({ ...workspace, taskId: "task", deliveryKind });
    const global = service.onDynamicStreamEvent("task");
    const first = local(() => received.push("local"));
    const observer = global(() => received.push("global"));
    publish();
    observer.dispose();
    publish();
    first.dispose();
    publish();
    assert.deepEqual(received, ["local", "global", "local"]);
    assert.equal(count("task.taskEmitters"), 0);
    const second = local(() => received.push("second"));
    const other = global(() => received.push("other"));
    publish();
    assert.deepEqual(received.slice(-2), ["second", "other"]);
    second.dispose();
    other.dispose();
    if (deliveryKind === "continuous") service.disposeAll();
    else await service.disposeAllAndWait();
    assert.equal(count("task.taskEmitters"), undefined);
  });
}

test("广播回调中退订再订阅不会重复收到当前消息，关闭后不能重建分发器", () => {
  const events = new SessionEventEmitters<number>();
  const event = events.event("workspace/session");
  events.fire("workspace/session", 0);
  assert.equal(events.size, 0);
  const seen: number[] = [];
  const first = event((n) => {
    seen.push(n);
    first.dispose();
    event((next) => seen.push(next));
  });
  events.fireMatching(() => true, 1);
  events.fire("workspace/session", 2);
  assert.deepEqual(seen, [1, 2]);
  events.dispose();
  event(() => assert.fail("已关闭的服务不能再次投递"));
  events.fire("workspace/session", 3);
  assert.equal(events.size, 0);
  assert.deepEqual(seen, [1, 2]);
});
