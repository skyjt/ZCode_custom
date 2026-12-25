import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import {
  appSettingsPatchSchema,
  appSettingsSchema,
  aibuddySessionRuntimePreferencesResultSchema,
  buildBuddyRetrievalRequest,
} from "@aibuddy/shared";
import { testBuddyConnection } from "../src/model-provider/buddyConnection.js";
import { createProviderSettingsService } from "../src/model-provider/providerFacadeServices.js";

const embedding = { providerId: "lan", modelId: "vectors" };
const buddyRetrieval = {
  embedding,
  rerank: { ...embedding, modelId: "rank" },
  hindsight: { providerId: "lan", bankId: "work" },
};
test("Buddy settings accept references only and support clearing the chat override", () => {
  const patch = { buddyRetrieval, buddyPermissionMode: "edit", buddyModel: null };
  assert.deepEqual(appSettingsPatchSchema.parse(patch), patch);
  assert.equal(appSettingsPatchSchema.safeParse({ buddyPermissionMode: "auto" }).success, false);
  for (const invalid of [
    { embedding: { ...embedding, apiKey: "bad" } },
    { hindsight: { providerId: "lan", bankId: ".." } },
    { rerank: { ...embedding, modelId: " " } },
  ]) {
    assert.equal(appSettingsPatchSchema.safeParse({ buddyRetrieval: invalid }).success, false);
  }
  const prefs = { nativeSearchEnhancementsEnabled: true, memoryEnabled: true, buddyRetrieval };
  assert.deepEqual(
    aibuddySessionRuntimePreferencesResultSchema.parse(prefs).buddyRetrieval,
    buddyRetrieval,
  );
});
test("retrieval paths keep the configured base and Hindsight version, reject unsafe paths", () => {
  const endpoint = { baseUrl: "http://localhost/api/v1/" };
  for (const [kind, path] of [
    ["embedding", "embeddings"],
    ["rerank", "rerank"],
    ["hindsight", "default/banks/work/memories/recall"],
  ] as const) {
    const { url, init } = buildBuddyRetrievalRequest(kind, endpoint, "work", "test", ["sample"]);
    assert.equal(url, "http://localhost/api/v1/" + path);
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).has("authorization"), false);
  }
  for (const baseUrl of ["file:///tmp", "https://user@localhost", "http://localhost/?x=1"]) {
    assert.throws(() => buildBuddyRetrievalRequest("embedding", { baseUrl }, "work", "test", []));
  }
});
test("provider probe verifies response shape with fixed samples, no chat model or API key required", async (t) => {
  const seen: string[] = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const payload = JSON.parse(text);
    seen.push(req.url!);
    if (payload.model === "invalid") return res.end("{}");
    if (payload.model === "redirect") {
      res.writeHead(302, { Location: "/unexpected" });
      return res.end();
    }
    res.end(
      JSON.stringify(
        payload.input
          ? {
              data: payload.input.map((_: unknown, index: number) => ({
                index,
                embedding: [1, 2],
              })),
            }
          : payload.documents
            ? { results: [{ index: 0, relevance_score: 1 }] }
            : { results: [] },
      ),
    );
  });
  server.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const provider = {
    providerId: "lan",
    enabled: true,
    effectiveConfig: {
      access: { type: "api-key" },
      api: { baseUrl: "http://127.0.0.1:" + addr.port },
    },
  };
  const service = createProviderSettingsService({
    waitForProviderOperations: async () => {},
    getView: () => ({ providers: [provider] }),
  } as unknown as Parameters<typeof createProviderSettingsService>[0]);
  for (const kind of ["embedding", "rerank", "hindsight"] as const) {
    assert.equal(
      await service.testBuddyRetrieval({ kind, providerId: "lan", targetId: "work" }),
      "ok",
    );
  }
  for (const targetId of ["invalid", "redirect"]) {
    assert.notEqual(
      await service.testBuddyRetrieval({ kind: "embedding", providerId: "lan", targetId }),
      "ok",
    );
  }
  provider.enabled = false;
  assert.equal(
    await service.testBuddyRetrieval({ kind: "embedding", providerId: "lan", targetId: "work" }),
    "unavailable",
  );
  assert.deepEqual(seen, [
    "/embeddings",
    "/rerank",
    "/v1/default/banks/work/memories/recall",
    "/embeddings",
    "/embeddings",
  ]);
});
test("only the local Buddy directory and its exact session may read the dedicated settings", async () => {
  const { buddyMainId, isLocalBuddyMain } =
    await import("../src/aibuddy-agent/aibuddyTaskServiceAdapter.js");
  const root = "/sample/buddy";
  const id = buddyMainId(root);
  assert(isLocalBuddyMain(root, { workspacePath: root }, id));
  assert(!isLocalBuddyMain(undefined, { workspacePath: root }, id));
  assert(!isLocalBuddyMain(root, { workspacePath: root }, buddyMainId("/another")));
  assert(!isLocalBuddyMain(root, { workspacePath: "/another" }, id));
  assert(!isLocalBuddyMain(root, { workspacePath: root, remoteSessionId: "remote" }, id));
  assert(!isLocalBuddyMain(root, { workspacePath: root, workspaceIdentity: "other" }, id));
});

test("外部 Hindsight 接受网关前缀、规范 API 根或完整地址，拒绝改写库和重复拼接", () => {
  const prefix = "https://example.test/proxy";
  const bank = "/v1/default/banks/%E6%A1%88%E4%BE%8B";
  const full = bank + "/memories/recall";
  for (const path of ["", "/v1", "/v1/default", "/v1/default/banks", bank, full]) {
    const { url } = buildBuddyRetrievalRequest(
      "hindsight",
      { baseUrl: prefix + path + "/" },
      "案例",
      "test",
      [],
    );
    assert.equal(url, prefix + full);
  }
  for (const [kind, route] of [
    ["embedding", "/embeddings"],
    ["rerank", "/rerank"],
  ] as const) {
    const baseUrl = prefix + "/v1" + route;
    assert.equal(buildBuddyRetrievalRequest(kind, { baseUrl }, "model", "test", []).url, baseUrl);
  }
  assert.throws(() =>
    buildBuddyRetrievalRequest("hindsight", { baseUrl: prefix + full }, "other", "test", []),
  );
});
test("试连不跟随跳转或泄露错误，按 HTTP 状态和连接失败提供定位信息", async (t) => {
  const statuses = [
    [301, "redirect"],
    [401, "auth"],
    [403, "auth"],
    [404, "notFound"],
    [405, "notFound"],
    [422, "invalid"],
    [429, "busy"],
    [500, "request"],
    [503, "busy"],
  ] as const;
  let code = 0,
    hits = 0;
  const server = createServer((_req, res) => {
    hits++;
    res.writeHead(code, { location: "/other" }).end("Not safe to display");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const probe = (baseUrl = "http://127.0.0.1:" + addr.port + "/v1/default") =>
    testBuddyConnection({ kind: "hindsight", providerId: "lan", targetId: "work" }, {
      access: { type: "api-key" },
      api: { baseUrl },
    } as Parameters<typeof testBuddyConnection>[1]);
  for (const [status, expected] of statuses) {
    code = status;
    assert.equal(await probe(), expected);
  }
  assert.equal(await probe("file:///tmp"), "invalid");
  assert.equal(hits, statuses.length);
  server.close();
  server.closeAllConnections();
  assert.equal(await probe(), "network");
});

test("内嵌试连只解析已保存模型引用，禁止把供应商地址或密钥作为 UI 参数传入", async () => {
  assert.equal(
    appSettingsPatchSchema.safeParse({
      buddyRetrieval: { ...buddyRetrieval, localHindsight: true },
    }).success,
    false,
  );
  assert.equal(
    appSettingsPatchSchema.safeParse({ buddyRetrieval: { embedding, localHindsight: true } })
      .success,
    true,
  );
  const input = {
    kind: "localHindsight",
    providerId: "local",
    targetId: "buddy",
    embedding,
    rerank: buddyRetrieval.rerank,
  } as const;
  const provider = {
    providerId: "lan",
    enabled: true,
    effectiveConfig: {
      api: { baseUrl: "http://localhost/v1", headers: { "x-test": "ok", cookie: "skip" } },
      access: { type: "api-key", apiKey: "fixture" },
    },
  };
  const calls: unknown[] = [];
  const service = createProviderSettingsService(
    {
      waitForProviderOperations: async () => {},
      getView: () => ({ providers: [provider] }),
    } as never,
    undefined,
    undefined,
    async (config) => {
      calls.push(config);
      return "ok";
    },
  );
  assert.equal(await service.testBuddyRetrieval(input), "ok");
  assert.deepEqual(calls, [
    {
      embedding: {
        baseUrl: "http://localhost/v1",
        apiKey: "fixture",
        modelId: "vectors",
        headers: { "x-test": "ok" },
      },
      rerank: {
        baseUrl: "http://localhost/v1",
        apiKey: "fixture",
        modelId: "rank",
        headers: { "x-test": "ok" },
      },
    },
  ]);
  assert.equal(
    await service.testBuddyRetrieval({
      ...input,
      embedding: { ...embedding, apiKey: "untrusted" },
    } as never),
    "invalid",
  );
  provider.enabled = false;
  assert.equal(await service.testBuddyRetrieval(input), "embedding");
  assert.equal(calls.length, 1);
});

test("内嵌模型参数只通过 stdin，过滤非法返回并隔离未授权配置", async (t) => {
  const childProcess = (await import("node:child_process")).default;
  const { PassThrough } = await import("node:stream");
  const { EventEmitter } = await import("node:events");
  const { runBuddyHindsight } = await import("@aibuddy/shared/node");
  if (process.platform !== "linux" || process.arch !== "x64") return t.skip();
  const secret = "test-secret-value";
  const model = { baseUrl: "http://localhost/v1", modelId: "vector", apiKey: secret };
  const created: Array<{ stdin: string; argv: string }> = [];
  let reply = JSON.stringify({ status: "ok" });
  t.mock.method(childProcess, "spawn", (path: string, args: string[], options: object) => {
    const proc = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      kill: () => {},
    });
    const record = { stdin: "", argv: JSON.stringify([path, args, options]) };
    created.push(record);
    proc.stdin.on("data", (chunk) => (record.stdin += chunk));
    proc.stdin.on("end", () => {
      proc.stdout.end(reply + "\n");
      proc.emit("close", 0);
    });
    return proc;
  });
  assert.deepEqual(await runBuddyHindsight({ op: "probe", embedding: model }), { status: "ok" });
  assert.equal(created[0]!.argv.includes(secret), false);
  assert.deepEqual(JSON.parse(created[0]!.stdin), { op: "probe", embedding: model });
  reply = JSON.stringify({ status: "ok", ids: ["../document"] });
  assert.deepEqual(
    await runBuddyHindsight({ op: "recall", embedding: model, query: "案例", documents: [] }),
    { status: "format" },
  );
  reply = "bad";
  assert.deepEqual(await runBuddyHindsight({ op: "probe", embedding: model }), {
    status: "format",
  });
});

test("本机冷启动到达前台预算后继续单路同步，完成后可再次请求并支持主动取消", async (t) => {
  if (process.platform !== "linux" || process.arch !== "x64") return t.skip();
  const childProcess = (await import("node:child_process")).default;
  const { PassThrough } = await import("node:stream");
  const { EventEmitter } = await import("node:events");
  const { runBuddyHindsight } = await import("@aibuddy/shared/node");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const client = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: t.mock.fn(),
  });
  t.mock.method(childProcess, "spawn", () => {
    calls++;
    return client;
  });
  const input = {
    op: "recall" as const,
    embedding: { baseUrl: "http://localhost/v1", modelId: "vectors" },
    query: "案例",
    documents: [],
  };
  const first = runBuddyHindsight(input);
  t.mock.timers.tick(1500);
  assert.deepEqual(await first, { status: "timeout" });
  assert.deepEqual(await runBuddyHindsight(input), { status: "busy" });
  assert.equal(calls, 1);
  assert.equal(client.kill.mock.callCount(), 0);
  client.stdout.write(JSON.stringify({ status: "ok", ids: [] }));
  client.emit("close", 0);
  const controller = new AbortController();
  const second = runBuddyHindsight(
    { ...input, query: "还记得上次费用怎么处理的吗？" },
    { signal: controller.signal },
  );
  let resolved = false;
  void second.then(() => {
    resolved = true;
  });
  t.mock.timers.tick(2000);
  await Promise.resolve();
  assert.equal(resolved, false, "明确回顾历史不能因冷启动自动放弃");
  controller.abort();
  client.emit("close", null);
  assert.deepEqual(await second, { status: "timeout" });
  assert.equal(calls, 2);
  assert.equal(client.kill.mock.callCount(), 1);
});

test("Buddy 思考强度支持旧配置、自定义档位与显式清除，拒绝非法写入", () => {
  assert.equal(appSettingsSchema.parse({}).buddyReasoningLevel, undefined);
  const handEdited = appSettingsSchema.parse({
    buddyReasoningLevel: 42,
    buddyPermissionMode: "edit",
  });
  assert.equal(handEdited.buddyReasoningLevel, undefined);
  assert.equal(handEdited.buddyPermissionMode, "edit");
  for (const buddyReasoningLevel of ["off", "low", "自定义", null]) {
    const patch = { buddyReasoningLevel };
    assert.deepEqual(appSettingsPatchSchema.parse(patch), patch);
    assert.equal(appSettingsSchema.parse(patch).buddyReasoningLevel, buddyReasoningLevel);
  }
  for (const buddyReasoningLevel of [" ", "no\nthink", 0, {}])
    assert.equal(appSettingsPatchSchema.safeParse({ buddyReasoningLevel }).success, false);
});
