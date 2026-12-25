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

test("Buddy 主会话和代开会话只按完整且有归属的 ID 识别", async () => {
  const { isBuddyMainSessionId, isBuddyWorkSessionId, isBuddyWorkOwner, buddyWorkSessionId } =
    await import("@aibuddy/shared");
  const main = "sess_buddy_main_" + "a".repeat(32);
  const other = "sess_buddy_main_" + "b".repeat(32);
  const uuid = "88a82970-1600-4d3a-a6b1-590eb9538202";
  const work = buddyWorkSessionId(main, uuid);
  assert.equal(isBuddyMainSessionId(main), true);
  assert.equal(isBuddyWorkSessionId(work), true);
  assert.equal(isBuddyWorkOwner(main, work), true);
  assert.equal(isBuddyWorkOwner(other, work), false);
  assert.throws(() => buddyWorkSessionId("ordinary", uuid));
  assert.throws(() => buddyWorkSessionId(main, "../filename"));
  for (const id of [
    null,
    undefined,
    "Buddy",
    "sess_buddy_main_",
    main + "x",
    work + "x",
    "sess_" + uuid,
  ]) {
    assert.equal(isBuddyMainSessionId(id), false);
    assert.equal(isBuddyWorkSessionId(id), false);
  }
});

test("Buddy 被动查询不建会话，并发打开合并，失败可重试，已持久化时不拉起 Agent", async (t) => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const dir = await mkdtemp((await import("node:os")).tmpdir() + "/buddy-host-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const agentService = createAIbuddyAgentService();
  const taskIndexRepo = new TaskIndexRepo();
  const taskIndexSyncer = createAIbuddyTaskIndexSyncer({ agentService, taskIndexRepo });
  const service = createAIbuddyTaskServiceAdapter({
    aibuddyAgentService: agentService,
    taskIndexRepo,
    taskIndexSyncer,
    buddyWorkspacePath: dir,
  });
  t.after(() => service.disposeAll());
  let creates = 0;
  let durable = false;
  let id = "";
  taskIndexRepo.getTaskMeta = async (params) => {
    assert.equal(params.workspacePath, dir);
    assert.match(params.taskId, /^sess_buddy_main_[a-f0-9]{32}$/);
    id = params.taskId;
    return durable
      ? ({
          ...params,
          createdAt: 10,
          updatedAt: 12,
          title: "用户的第一句话",
          mode: "build",
          traceId: "test",
        } as import("@aibuddy/shared").AIbuddyTaskMeta)
      : null;
  };
  agentService.createSession = async (params) => {
    assert.equal(params.workspacePath, dir);
    assert.equal(params.sessionId, id);
    creates++;
    throw new Error("startup unavailable");
  };
  assert.equal(await service.getBuddySession!({ create: false }), null);
  assert.equal(creates, 0);
  await assert.rejects(
    Promise.all([
      service.getBuddySession!({ create: true }),
      service.getBuddySession!({ create: true }),
    ]),
    /startup unavailable/,
  );
  assert.equal(creates, 1);
  await assert.rejects(service.getBuddySession!({ create: true }), /startup unavailable/);
  assert.equal(creates, 2);
  durable = true;
  assert.equal((await service.getBuddySession!({ create: true }))?.taskId, id);
  assert.equal((await service.getBuddySession!({ create: false }))?.title, "Buddy");
  assert.equal(creates, 2);
});

test("Buddy 未指定模型时跟随首选模型，指定供应商失效时不更换供应商", async () => {
  const { resolveBuddyChatModel } = await import("@aibuddy/provider");
  const preferredSelection = {
    providerId: "local",
    modelId: "default",
    options: { reasoningLevel: "low" },
  };
  const view = {
    preferredSelection,
    providers: [
      {
        providerId: "private",
        models: [
          {
            modelId: "code",
            config: { optionSpecs: { reasoningLevel: { values: ["low", "high"] } } },
          },
        ],
      },
    ],
  };
  const dedicated = { providerId: "private", modelId: "code" };
  assert.deepEqual(resolveBuddyChatModel(view, dedicated), {
    ...dedicated,
    options: { reasoningLevel: "high" },
  });
  assert.deepEqual(resolveBuddyChatModel(view, dedicated, "low"), {
    ...dedicated,
    options: { reasoningLevel: "low" },
  });
  assert.equal(resolveBuddyChatModel(view, dedicated, "unknown")?.options?.reasoningLevel, "high");
  const following = {
    ...view,
    preferredSelection: { ...dedicated, options: { reasoningLevel: "low" } },
  };
  assert.equal(resolveBuddyChatModel(following, null, "high")?.options?.reasoningLevel, "high");
  assert.equal(resolveBuddyChatModel(following, null, null), following.preferredSelection);
  assert.equal(resolveBuddyChatModel(following, null, "removed"), following.preferredSelection);
  assert.equal(
    resolveBuddyChatModel(view, { ...dedicated, providerId: "removed" }, "low"),
    undefined,
  );
  assert.equal(resolveBuddyChatModel(view, null), preferredSelection);
  assert.equal(resolveBuddyChatModel(view, undefined), preferredSelection);
  assert.equal(resolveBuddyChatModel(view, { ...dedicated, providerId: "removed" }), undefined);
});

test("Buddy 新输入、编辑和重试应用当前设置，审批不允许从会话内切换权限", async () => {
  const { applyBuddyChatSettings } = await import("../src/aibuddy-agent/aibuddyAgentService.js");
  const modelSelection = {
    providerId: "local",
    modelId: "new",
    options: { reasoningLevel: "low" },
  };
  const input = {
    type: "sendText",
    sessionId: "sess_buddy_main_" + "a".repeat(32),
    commandId: "cmd",
    clientId: "desk",
    issuedAt: Date.now(),
    payload: {
      text: "Hello",
      mode: "yolo",
      planEnabled: true,
      modelSelection: { ...modelSelection, modelId: "old" },
    },
  } as const;
  const read = async () => ({ mode: "build" as const, modelSelection });
  for (const type of ["sendText", "editUserQuery", "editQueueItem", "sendGoalCommand"] as const) {
    const result = await applyBuddyChatSettings({ ...input, type }, read);
    assert.deepEqual(result.payload, {
      text: "Hello",
      mode: "build",
      planEnabled: false,
      modelSelection,
    });
    assert.equal(result.commandId, "cmd");
  }
  const full = await applyBuddyChatSettings(input, async () => ({ mode: "yolo", modelSelection }));
  assert.equal((full.payload as { mode: string }).mode, "yolo");
  await assert.rejects(
    applyBuddyChatSettings(input, async () => ({ mode: "build", modelSelection: undefined })),
    /MODEL_UNAVAILABLE/,
  );
  const stop = { ...input, type: "stop" as const, payload: {} };
  assert.equal(
    await applyBuddyChatSettings(stop, async () => assert.fail("stop must bypass model lookup")),
    stop,
  );
  const project = { ...input, sessionId: "ordinary" };
  assert.equal(
    await applyBuddyChatSettings(project, async () =>
      assert.fail("ordinary sessions must be untouched"),
    ),
    project,
  );
  const target = { rowId: 1, entityId: "answer" };
  const retry = await applyBuddyChatSettings(
    {
      ...input,
      type: "retryTurn",
      payload: { target, buddySettings: input.payload },
    },
    read,
  );
  const { commandPayloadSchemas } = await import("@aibuddy/shared/aibuddy-protocol-v4");
  assert.deepEqual(commandPayloadSchemas.retryTurn.parse(retry.payload), {
    target,
    buddySettings: { mode: "build", modelSelection },
  });
  for (const type of ["switchModelConfig", "switchCollaborationMode"] as const) {
    await assert.rejects(applyBuddyChatSettings({ ...input, type }, read), /buddy/);
  }
  for (const optionId of ["fullAccess", "allowAndSwitchGuarded", "allowOnce", "deny"]) {
    const permission = {
      ...input,
      type: "resolveInteraction" as const,
      payload: { interactionId: "prompt", answer: { optionId } },
    };
    const result = applyBuddyChatSettings(permission, read);
    if (["allowOnce", "deny"].includes(optionId)) assert.equal(await result, permission);
    else await assert.rejects(result, /buddy/);
  }
});

test("Buddy 主会话不能通过缺少本次授权字段的旧协议运行或切换模型和权限", async (t) => {
  const service = createAIbuddyAgentService();
  t.after(() => service.disposeAll());
  const request = { workspacePath: "/buddy", sessionId: "sess_buddy_main_" + "a".repeat(32) };
  const blocked = /buddy.settings-only/;
  await assert.rejects(service.sendPrompt({ ...request, content: "hello" }), blocked);
  await assert.rejects(service.compactSession(request), blocked);
  await assert.rejects(service.goalSession({ ...request, action: "resume" }), blocked);
  await assert.rejects(service.setMode({ ...request, mode: "yolo" }), blocked);
  await assert.rejects(service.setThoughtLevel({ ...request, thoughtLevel: "high" }), blocked);
  await assert.rejects(
    service.setModel({ ...request, model: { providerId: "other", modelId: "other" } }),
    blocked,
  );
});
