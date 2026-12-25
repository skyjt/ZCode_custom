import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { createNodeHttpClientAdapter } from "@aibuddy/adapters/http";
import { createRootTraceContext } from "@aibuddy/contracts";
import { expect, it, vi, onTestFinished } from "vitest";
import { ProviderRegistry } from "@aibuddy/provider";
import { createBuddyMemoryReader, createBuddyRetrievalPort } from "../src/app/buddy-retrieval.js";
import { createApiKeyProviderConfig } from "./provider-config-fixtures.js";

const embedding = { providerId: "models", modelId: "vector" };
const rerank = { providerId: "models", modelId: "rank" };
const hindsight = { providerId: "memory", bankId: "cases" };
const query = "差旅如何处理？";
const documents = ["财务", "报销", "填单"];
const trace = createRootTraceContext();
const input = { query, documents, trace, signal: new AbortController().signal };
const vectors = {
  data: [
    { index: 0, embedding: [1, 0] },
    { index: 3, embedding: [1, 0] },
    { index: 2, embedding: [0, 1] },
    { index: 1, embedding: [0.8, 0.6] },
  ],
};

async function service(respond: (req: IncomingMessage, response: ServerResponse) => void) {
  const calls: Array<{ url?: string; headers: IncomingMessage["headers"]; body: unknown }> = [];
  const server = createServer(async (req, res) => {
    let json = "";
    for await (const chunk of req) json += chunk.toString();
    calls.push({ url: req.url, headers: req.headers, body: JSON.parse(json) });
    respond(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing endpoint");
  const baseURL = "http://127.0.0.1:" + address.port + "/v1/";
  const models = createApiKeyProviderConfig({
    baseURL,
    apiKey: "fixture",
    headers: { "x-test": "custom" },
  });
  const memory = createApiKeyProviderConfig({ baseURL });
  const resolveProvider = vi.fn((id: string) => {
    if (id === "models") return models;
    if (id === "memory") return memory;
    return undefined;
  });
  const http = createNodeHttpClientAdapter({ env: {} });
  return { calls, resolveProvider, http };
}

it("真实回环请求复用供应商，按 embedding.index 映射向量，再把重排结果映射回本地索引", async () => {
  const deps = await service((req, res) => {
    if (req.url === "/v1/embeddings") res.end(JSON.stringify(vectors));
    else if (req.url === "/v1/rerank")
      res.end(JSON.stringify({ results: [{ index: 1, relevance_score: 0.9 }] }));
    else res.end(JSON.stringify({ results: [{ id: "id", text: "复核发票" }] }));
  });
  const port = createBuddyRetrievalPort({ embedding, rerank, hindsight }, deps);
  expect(await port.rankCases!(input)).toEqual([0]);
  expect(await port.recallBank!(input)).toEqual(["复核发票"]);
  expect(deps.calls).toMatchObject([
    {
      url: "/v1/embeddings",
      headers: {
        authorization: "Bearer fixture",
        "x-test": "custom",
        "x-zcode-trace-id": trace.traceId,
      },
      body: { model: "vector", input: [query, ...documents] },
    },
    {
      url: "/v1/rerank",
      body: { model: "rank", query, documents: ["填单", "财务", "报销"], top_n: 2 },
    },
    {
      url: "/v1/default/banks/cases/memories/recall",
      body: { query, budget: "low", max_tokens: 500 },
    },
  ]);
  expect(deps.calls[2]?.headers.authorization).toBeUndefined();
  deps.resolveProvider.mockReturnValue(undefined);
  await expect(port.recallBank!(input)).rejects.toThrow();
  expect(deps.calls).toHaveLength(3);
});

it("无效重排响应保留向量命中，无效向量时重排仍可独立调用", async () => {
  let malformedEmbedding = false;
  const deps = await service((req, res) => {
    if (req.url === "/v1/embeddings")
      res.end(JSON.stringify(malformedEmbedding ? { data: [] } : vectors));
    else
      res.end(
        JSON.stringify({ results: [{ index: malformedEmbedding ? 1 : 99, relevance_score: 0.9 }] }),
      );
  });
  const port = createBuddyRetrievalPort({ embedding, rerank }, deps);
  expect(await port.rankCases!(input)).toEqual([2, 0]);
  malformedEmbedding = true;
  expect(await port.rankCases!(input)).toEqual([1]);
  expect(deps.calls.at(-1)?.body).toMatchObject({ documents });
});

it("拒绝重定向，超时释放请求，取消后不再启动重排", async () => {
  const deps = await service((req, res) => {
    if (req.url === "/v1/rerank") res.writeHead(307, { location: "/other" }).end();
  });
  await expect(createBuddyRetrievalPort({ rerank }, deps).rankCases!(input)).rejects.toThrow();
  expect(deps.calls).toHaveLength(1);
  const port = createBuddyRetrievalPort({ embedding, rerank, hindsight }, deps);
  await expect(port.recallBank!(input)).rejects.toThrow();
  const controller = new AbortController();
  const pending = port.rankCases!({ ...input, signal: controller.signal });
  await expect.poll(() => deps.calls.length).toBe(3);
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(deps.calls).toHaveLength(3);
});

it("兼容 score，拒绝无分数重排和异维向量，不接受超限响应", async () => {
  let malformed = false;
  const deps = await service((req, res) => {
    if (req.url === "/v1/embeddings")
      res.end(
        JSON.stringify({
          data: vectors.data.map((row) => (row.index ? row : { index: 0, embedding: [1] })),
        }),
      );
    else if (req.url === "/v1/rerank")
      res.end(
        JSON.stringify({
          results: malformed
            ? [{ index: 1 }]
            : [
                { index: 2, score: 0.8 },
                { index: 1, score: 0.99 },
              ],
        }),
      );
    else res.end(JSON.stringify({ results: [{ text: "x".repeat(150000) }] }));
  });
  const rank = createBuddyRetrievalPort({ rerank }, deps).rankCases!;
  expect(await rank(input)).toEqual([1, 2]);
  malformed = true;
  await expect(rank(input)).rejects.toThrow();
  await expect(createBuddyRetrievalPort({ embedding }, deps).rankCases!(input)).rejects.toThrow();
  await expect(createBuddyRetrievalPort({ hindsight }, deps).recallBank!(input)).rejects.toThrow();
});

it("启用但没有聊天模型的服务可以单独检索，修改模型、停用供应商或关闭开关后不使用旧配置", async () => {
  const deps = await service((_, res) => res.end(JSON.stringify(vectors)));
  let enabled = true;
  const config = deps.resolveProvider("models");
  const getSnapshot = vi.fn().mockImplementation(() => ({
    resolution: { resolvedProviders: [{ providerId: "models", enabled, config, models: [] }] },
  }));
  const registry = Object.assign(new ProviderRegistry(), { getSnapshot });
  const settings = vi
    .fn()
    .mockResolvedValueOnce({ memoryEnabled: true })
    .mockResolvedValueOnce({ memoryEnabled: true, buddyRetrieval: { embedding } })
    .mockResolvedValueOnce({
      memoryEnabled: true,
      buddyRetrieval: { embedding: { ...embedding, modelId: "updated" } },
    })
    .mockResolvedValueOnce({ memoryEnabled: false, buddyRetrieval: { embedding } });
  const read = createBuddyMemoryReader(settings, registry, deps.http);
  expect((await read(input)).port).toBeUndefined();
  const first = await read(input);
  expect(await first.port?.rankCases?.(input)).toEqual([2, 0]);
  const next = await read(input);
  expect(await next.port?.rankCases?.(input)).toEqual([2, 0]);
  enabled = false;
  await expect(next.port?.rankCases?.(input)).rejects.toThrow();
  expect((await read(input)).port).toBeUndefined();
  expect(deps.calls).toMatchObject([{ body: { model: "vector" } }, { body: { model: "updated" } }]);
});

it("内嵌和仅文件模式不重复发送旧版检索请求，不向无授权的旧配置发送正文", async () => {
  const deps = await service((_, res) => res.end(JSON.stringify(vectors)));
  expect(createBuddyRetrievalPort({ embedding, rerank, localHindsight: false }, deps)).toEqual({});
  expect(createBuddyRetrievalPort({ rerank, localHindsight: true }, deps)).toEqual({});
  expect(createBuddyRetrievalPort({ embedding, rerank }, deps).recallLocalCases).toBeUndefined();
  const port = createBuddyRetrievalPort({ embedding, rerank, localHindsight: true }, deps);
  expect(port.rankCases).toBeUndefined();
  expect(port.recallLocalCases).toBeTypeOf("function");
  deps.resolveProvider.mockReturnValue(undefined);
  await expect(port.recallLocalCases!({ ...input, documents: [] })).rejects.toThrow();
  expect(deps.calls).toHaveLength(0);
});
