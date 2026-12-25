import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect } from "vitest";
import { createSqliteSessionStore } from "@aibuddy/adapters/storage";
import {
  aibuddyProtocolMethods,
  buddyWorkSessionId,
  isBuddyWorkOwner,
  type AIbuddyProtocolMessage,
} from "@aibuddy/shared";
import {
  V4_METHODS,
  V4_NOTIFICATIONS,
  commandAckSchema,
  conversationTopic,
  conversationTopicFrameSchema,
  routedTopicWireFrameSchema,
} from "@aibuddy/shared/aibuddy-protocol-v4";
import type { SessionId } from "@aibuddy/contracts";
import { AIbuddyProtocolAgentServer } from "../src/aibuddy-protocol/server.js";
import {
  createRegistryBackedTestApp,
  createTestProviderRegistry,
} from "./helpers/registry-backed-test-app.js";
import { answerReplyLanguageRequest } from "./helpers/fake-host-requests.js";
import type { AIbuddyApp } from "../src/app/types.js";

const owner = "sess_buddy_main_" + "a".repeat(32);
const worker = buddyWorkSessionId(owner, "12345678-1234-4234-8234-123456789abc");
const model = { providerId: "zai", modelId: "glm-4.6", options: { reasoningLevel: "medium" } };

it("Buddy 项目会话的真实 CLI 首发和后续准入只允许对应主根", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "buddy-work-")));
  const path = join(root, "project");
  await mkdir(path);
  const env = { AIBUDDY_DATA_BASE_DIR: root };
  const store = await createSqliteSessionStore({ dbPath: join(root, "cli.db") });
  const apps: AIbuddyApp[] = [];
  const providerRegistry = createTestProviderRegistry([model]);
  const bankRequests: string[] = [];
  const prompts: string[] = [];
  const server = new AIbuddyProtocolAgentServer({
    cwd: root,
    env,
    sessionStore: store,
    createAIbuddyApp: async (options = {}) => {
      const app = await createRegistryBackedTestApp({
        ...options,
        env,
        providerRegistry,
        skipUserConfig: true,
        runtimeConfig: { ...options.runtimeConfig, mcp: { enabled: false } },
        httpClientPort: {
          async request(request) {
            bankRequests.push(request.url);
            const body = new TextEncoder().encode(
              JSON.stringify({ results: [{ text: "核对合同附件" }] }),
            );
            return {
              status: 200,
              statusText: "OK",
              url: request.url,
              headers: {},
              body,
              bytes: body.length,
              durationMs: 0,
            };
          },
        },
        modelExecutor: {
          async generateText(request) {
            prompts.push(JSON.stringify(request.messages));
            return {
              finishReason: "stop",
              text: "ok",
              usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
            };
          },
          async *streamText(request) {
            prompts.push(JSON.stringify(request.messages));
            yield { type: "text_delta", text: "ok" };
            yield { type: "finish", finishReason: "stop", usage: {} };
          },
        },
      });
      apps.push(app);
      return app;
    },
  });
  server.setNotificationSink((message) => {
    if (answerReplyLanguageRequest(server, message)) return;
    if (
      "id" in message &&
      message.method === aibuddyProtocolMethods.sessionRequestRuntimePreferences
    ) {
      void server.handleMessage({
        id: message.id,
        result: {
          nativeSearchEnhancementsEnabled: false,
          memoryEnabled: true,
          buddyRetrieval: { hindsight: { providerId: model.providerId, bankId: "contracts" } },
        },
      });
    }
  });
  async function request(message: AIbuddyProtocolMessage) {
    const response = await server.handleMessage(message);
    if (!response || !("result" in response)) throw new Error(JSON.stringify(response));
    return response.result;
  }
  const cmd = async (id: string, type: string, payload: unknown, buddyOwnerSessionId?: string) => {
    const params = {
      commandId: id,
      clientId: "test",
      sessionId: type === "createSession" ? null : worker,
      type,
      payload,
      issuedAt: Date.now(),
      buddyOwnerSessionId,
    };
    return commandAckSchema.parse(await request({ id, method: V4_METHODS.command, params }));
  };
  try {
    expect(
      await request({ id: "caps", method: aibuddyProtocolMethods.runtimeCapabilities, params: {} }),
    ).toMatchObject({ buddyDelegation: true });
    // 与 Host 一样先走 native session/create，再经 V4 提交主会话第一条输入。
    // 主记录必须在首发前落库，否则 session_input 的外键约束会拒绝整条指令。
    await request({
      id: "main-create",
      method: aibuddyProtocolMethods.sessionCreate,
      params: {
        sessionId: owner,
        workspace: { workspacePath: path, workspaceKey: path },
        titleGenerationEnabled: false,
      },
    });
    expect(await store.getSession(owner as SessionId)).toMatchObject({ id: owner, title: "Buddy" });
    const main = commandAckSchema.parse(
      await request({
        id: "main-first",
        method: V4_METHODS.command,
        params: {
          commandId: "main-first",
          clientId: "desktop",
          sessionId: owner,
          type: "sendText",
          issuedAt: Date.now(),
          payload: { text: "请核对合同", requestedDelivery: "queue", modelSelection: model },
        },
      }),
    );
    expect(main).toMatchObject({ status: "accepted", result: { type: "inputAccepted" } });
    await expect
      .poll(
        async () =>
          (await store.messages({ sessionID: owner as SessionId }))
            .filter((m) => m.info.role === "user")
            .flatMap((m) => m.parts.filter((p) => p.type === "text").map((p) => p.text)),
        { timeout: 10000 },
      )
      .toContain("请核对合同");
    const source = { kind: "session", sessionId: owner };
    const create = {
      workspaceId: path,
      sessionId: worker,
      firstInput: { text: "first", source, modelSelection: model },
    };
    expect(await cmd("attempt", "createSession", create)).toMatchObject({
      reasonCode: "guard.buddyReadOnly",
    });
    expect(await store.getSession(worker as SessionId)).toBeFalsy();
    const first = await cmd("first", "createSession", create, owner);
    expect(first).toMatchObject({
      status: "accepted",
      result: { sessionId: worker, type: "createSession" },
    });
    const followup = { text: "blocked", requestedDelivery: "queue", source, modelSelection: model };
    expect(await cmd("direct", "sendText", followup)).toMatchObject({
      reasonCode: "guard.buddyReadOnly",
    });
    expect(
      await cmd("wrong", "sendText", followup, "sess_buddy_main_" + "b".repeat(32)),
    ).toMatchObject({ reasonCode: "guard.buddyReadOnly" });
    expect(await cmd("second", "sendText", { ...followup, text: "second" }, owner)).toMatchObject({
      status: "accepted",
    });
    const legacy = await server.handleMessage({
      id: "legacy",
      method: aibuddyProtocolMethods.sessionSend,
      params: { sessionId: worker, content: "blocked" },
    });
    expect(legacy).toMatchObject({ error: { data: { reasonCode: "guard.buddyReadOnly" } } });
    const turns = async () => await store.messages({ sessionID: worker as SessionId });
    const texts = async () =>
      (await turns())
        .filter((m) => m.info.role === "user")
        .flatMap((m) => m.parts.filter((p) => p.type === "text").map((p) => p.text));
    await expect.poll(texts, { timeout: 10000 }).toContain("second");
    expect(await texts()).toContain("first");
    expect(await texts()).not.toContain("blocked");
    // 即使 Host 错误地下发相同配置，受托工作会话也不能读取主会话记忆。
    await expect.poll(() => prompts.some((prompt) => prompt.includes("核对合同附件"))).toBe(true);
    expect(bankRequests).toEqual([
      "https://zai.registry.test/v1/default/banks/contracts/memories/recall",
    ]);
    await expect
      .poll(
        async () =>
          (await turns()).filter((m) => m.info.role === "assistant" && m.info.finish === "stop")
            .length,
        { timeout: 10000 },
      )
      .toBe(2);
    const id = "observe-work";
    await request({
      id,
      method: V4_METHODS.conversationSubscribe,
      params: {
        topic: conversationTopic(worker),
        connectionId: id,
        clientMode: "desktop-continuous",
      },
    });
    const raw = server
      .takePostResponseMessages(id)
      .find((m) => "method" in m && m.method === V4_NOTIFICATIONS.conversationFrame);
    const wire = routedTopicWireFrameSchema.parse((raw as { params: unknown }).params);
    if (wire.kind !== "complete") throw new Error("missing snapshot");
    const { payload } = conversationTopicFrameSchema.parse(wire.frame);
    if (payload.kind !== "snapshot") throw new Error("missing initial rows");
    const snapshot = payload.snapshot;
    const row = snapshot.rows.window.find((r) => r.kind === "assistantText" && r.actions?.canFork);
    if (!row) throw new Error("missing fork target");
    const fork = {
      id: "fork",
      method: V4_METHODS.command,
      params: {
        sessionId: worker,
        clientId: "test",
        commandId: "fork",
        type: "forkAssistant",
        issuedAt: Date.now(),
        buddyOwnerSessionId: owner,
        payload: { target: { rowId: row.rowId, entityId: row.entityId } },
        baseRevision: snapshot.revision,
        baseLogEpoch: snapshot.logEpoch,
      },
    };
    const ack = commandAckSchema.parse(await request(fork));
    expect(ack).toMatchObject({ status: "accepted", result: { type: "forkAssistant" } });
    if (ack.result?.type !== "forkAssistant") throw new Error("missing fork receipt");
    expect(isBuddyWorkOwner(owner, ack.result.sessionId)).toBe(true);
    expect((await store.getSession(ack.result.sessionId as SessionId))?.parentID).toBe(worker);
    const duplicate = commandAckSchema.parse(await request(fork));
    expect(duplicate.result).toEqual(ack.result);
  } finally {
    await server.shutdown();
    server.disposeProjections();
    for (const app of apps) await app.close?.();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
