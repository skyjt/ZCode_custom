import assert from "node:assert/strict";
import test from "node:test";
import { isBuddyWorkOwner } from "@aibuddy/shared";
import { commandPayloadSchemas, type CommandEnvelope } from "@aibuddy/shared/aibuddy-protocol-v4";
import {
  authorizeBuddyCommand,
  createAppControlService,
  type AppControlServiceDependencies,
} from "../src/app-control/index.js";

const mainId = "sess_buddy_main_" + "a".repeat(32);
const otherId = "sess_buddy_main_" + "b".repeat(32);
const project = { kind: "app", projectId: "p", sourceServerId: "local" } as const;
const ordinary = "sess_ordinary";
const task = (taskId: string) => ({
  taskId,
  title: "Buddy",
  hostId: "local",
  workspacePath: "/p",
  projectId: "p",
  archived: false,
  pinned: false,
  updatedAt: 1,
});
async function fixture(readBuddyReasoningLevel?: () => Promise<string | null>) {
  const tasks = [mainId, otherId, ordinary].map(task);
  const commands: CommandEnvelope[] = [];
  const view = {
    preferredSelection: {
      providerId: "local",
      modelId: "model",
      options: { reasoningLevel: "medium" },
    },
    providers: [
      {
        providerId: "local",
        config: {},
        models: [
          {
            modelId: "model",
            config: { optionSpecs: { reasoningLevel: { values: ["low", "medium", "high"] } } },
          },
        ],
      },
    ],
  };
  const dirs = { projectId: "p", workspacePath: "/p", additionalDirectories: [] };
  const receipts = new Map<string, string>();
  const projects = [{ id: "p", hostId: "local" }];
  const service = createAppControlService({
    sourceServerId: "local",
    projects: { readTree: async () => ({ tasks, projects }), readProjects: async () => projects },
    models: { getView: async () => view },
    readBuddyReasoningLevel,
    prepareCreation: async () => dirs,
    findCreationReceipts: async ({ commandId }: { commandId: string }) =>
      receipts.has(commandId) ? [{ sessionId: receipts.get(commandId), directories: dirs }] : [],
    agent: {
      sendConversationCommandV4: async (params: { envelope: CommandEnvelope }) => {
        const envelope = authorizeBuddyCommand(params);
        commands.push(envelope);
        if (envelope.type === "createSession") {
          const id =
            commandPayloadSchemas.createSession.parse(envelope.payload).sessionId ?? "sess_normal";
          receipts.set(envelope.commandId, id);
          if (!tasks.some((t) => t.taskId === id)) tasks.push(task(id));
          return {
            status: "accepted",
            result: {
              type: "createSession",
              sessionId: id,
              input: { delivery: "startNow", inputId: "first" },
            },
          };
        }
        return {
          status: "accepted",
          result: { type: "inputAccepted", inputId: "second", delivery: "queue" },
        };
      },
    },
  } as unknown as AppControlServiceDependencies);
  const binding = {
    connectionId: "current",
    sourceServerId: "local",
    signal: new AbortController().signal,
    assertCurrent() {},
  };
  const bind = (callerSessionId: string) =>
    service.bind({ ...binding, workspacePath: "/p", callerSessionId });
  return {
    bind,
    commands,
    control: service.control,
    client: await service.bindClient({ ...binding, kind: "client", clientId: "test" }),
  };
}
const request = { project, prompt: "核对付款及合同金额", requestId: "create" };
test("Buddy 预留并复用同一会话，首发和追加都在原主会话名下", async () => {
  const { bind, commands, control } = await fixture();
  const ctx = await bind(mainId);
  const { session } = await control.createSession(ctx, request);
  assert.ok(session && isBuddyWorkOwner(mainId, session.sessionId));
  assert.equal(commands[0]?.buddyOwnerSessionId, mainId);
  assert.deepEqual(
    commandPayloadSchemas.createSession.parse(commands[0]?.payload).firstInput?.source,
    { kind: "session", sessionId: mainId },
  );
  assert.equal((await control.createSession(ctx, request)).session?.sessionId, session.sessionId);
  const followup = await control.sendToSession(ctx, {
    session,
    prompt: "再核对一遍",
    requestId: "continue",
  });
  assert.equal(followup.admission, "accepted");
  assert.equal(commands.at(-1)?.buddyOwnerSessionId, mainId);
});
test("普通同名会话不受影响，普通会话、其他主根和插件不能向工作会话发指令", async () => {
  const { bind, commands, control, client } = await fixture();
  const { session } = await control.createSession(await bind(mainId), request);
  assert.ok(session);
  const normal = await bind(ordinary);
  for (const ctx of [normal, await bind(otherId), client]) {
    await assert.rejects(
      control.sendToSession(ctx, { session, prompt: "停止", requestId: "forged" }),
      { code: "forbidden" },
    );
    await assert.rejects(
      control.renameSession(ctx, { session, title: "更名", requestId: "forged-name" }),
      { code: "forbidden" },
    );
  }
  assert.equal(commands.length, 1);
  assert.equal((await control.createSession(normal, request)).session?.sessionId, "sess_normal");
  assert.equal(commands.at(-1)?.buddyOwnerSessionId, undefined);
  assert.equal(
    commandPayloadSchemas.createSession.parse(commands.at(-1)?.payload).firstInput?.source,
    undefined,
  );
});
test("替换根会话字段不能把普通或客户端绑定变成 Buddy 委派来源", async () => {
  const { bind, commands, control, client } = await fixture();
  const main = await bind(mainId);
  assert.ok(main.rootSession);
  for (const ctx of [await bind(ordinary), client]) {
    const swapped = { ...ctx, caller: "session" as const, rootSession: main.rootSession };
    await assert.rejects(control.createSession(swapped, request), { code: "forbidden" });
  }
  assert.equal(commands.length, 0);
});

test("序列化会丢失 Host 授权，伪造来源、回滚和重试不能写，权限决策仍可用", async () => {
  const { bind, control, commands } = await fixture();
  const { session } = await control.createSession(await bind(mainId), request);
  assert.ok(session);
  const create = commands[0]!;
  const checked = (patch: Partial<CommandEnvelope>) =>
    authorizeBuddyCommand({ envelope: { ...create, buddyOwnerSessionId: undefined, ...patch } });
  assert.throws(
    () => authorizeBuddyCommand(JSON.parse(JSON.stringify({ envelope: create }))),
    /buddy/,
  );
  assert.throws(() => checked({}), /buddy/);
  const command = {
    sessionId: session.sessionId,
    payload: { text: "abc", source: { kind: "session", sessionId: mainId } },
  };
  for (const type of [
    "sendText",
    "applyFileRewind",
    "editUserQuery",
    "retryTurn",
    "forkAssistant",
    "sendQueuedNow",
  ] as const) {
    assert.throws(() => checked({ ...command, type }), /buddy/);
  }
  const decide = (answer: Record<string, unknown>) =>
    checked({ ...command, type: "resolveInteraction", payload: { interactionId: "p", answer } });
  assert.doesNotThrow(() => decide({ optionId: "deny" }));
  assert.throws(() => decide({ optionId: "allowOnce", freeText: "追加输入" }), /buddy/);
});

test("真实 Host 在启动 CLI 前拒绝普通 RPC 恢复工作会话的写入权", async (t) => {
  const { createAIbuddyAgentService } = await import("../src/aibuddy-agent/aibuddyAgentService.js");
  const service = createAIbuddyAgentService();
  t.after(() => service.disposeAll());
  const { bind, commands, control } = await fixture();
  const { session } = await control.createSession(await bind(mainId), request);
  assert.ok(session);
  const target = { workspacePath: session.workspacePath, sessionId: session.sessionId };
  const create = commands[0]!;
  await assert.rejects(
    service.sendConversationCommandV4({ ...target, envelope: create }),
    /buddySourceUntrusted/,
  );
  await assert.rejects(
    service.createSession({ ...target, sessionId: " " + target.sessionId + " " }),
    /buddyReadOnly/,
  );
  for (const clientMode of ["desktop-continuous", "web-remote-replayable"] as const) {
    await assert.rejects(
      service.sendConversationCommandV4({
        workspacePath: target.workspacePath,
        clientMode,
        envelope: {
          ...create,
          sessionId: target.sessionId,
          type: "sendText",
          payload: { text: "不允许" },
          buddyOwnerSessionId: undefined,
        },
      }),
      /buddyReadOnly/,
    );
  }
  await assert.rejects(bind(target.sessionId), { code: "forbidden" });
});

test("Buddy 代开仅继承目标模型支持的思考强度，保留显式档位和普通会话配置", async () => {
  let level = "low";
  let reads = 0;
  const { bind, commands, control } = await fixture(async () => {
    reads++;
    return level;
  });
  const main = await bind(mainId);
  const create = async (ctx: typeof main, expected: string, model?: string) => {
    await control.createSession(ctx, { ...request, requestId: "start-" + commands.length, model });
    const payload = commandPayloadSchemas.createSession.parse(commands.at(-1)?.payload);
    assert.equal(payload.firstInput?.modelSelection?.options?.reasoningLevel, expected);
    assert.equal(payload.config?.modelSelection?.options?.reasoningLevel, expected);
    assert.equal(payload.config?.mode, "build");
  };
  await create(main, "low");
  await create(main, "low", "local/model");
  await create(main, "high", "local/model$high");
  await create(await bind(ordinary), "medium");
  assert.equal(reads, 2);
  level = "unsupported";
  await create(main, "medium");
  await create(main, "high", "local/model");
});
