import { z } from "zod";
import type { HttpClientPort, TraceContext } from "@aibuddy/contracts";
import type { AgentRuntimeDeps } from "@aibuddy/core";
import type { ProviderConfig } from "@aibuddy/provider";
import { runBuddyHindsight } from "@aibuddy/shared/node";
import {
  buddyHindsightModel,
  buddyRetrievalMode,
  buildBuddyRetrievalRequest,
  type BuddyExternalProbe,
  type BuddyRetrieval,
} from "@aibuddy/shared";
import type { ProviderRegistryModelSource } from "./provider-registry-model-runtime.js";
import type { AIbuddyAppOptions } from "./types.js";

type ReadBuddyMemory = NonNullable<AgentRuntimeDeps["readBuddyMemory"]>;
type RetrievalPort = NonNullable<Awaited<ReturnType<ReadBuddyMemory>>["port"]>;
interface Dependencies {
  http: HttpClientPort;
  resolveProvider(providerId: string): ProviderConfig | undefined;
}

interface RequestInput {
  query: string;
  signal: AbortSignal;
  trace: TraceContext;
}

const REQUEST_TIMEOUT_MS = 1_200;
const MAX_VECTOR_BYTES = 2 * 1024 * 1024;
const MAX_RESULT_BYTES = 128 * 1024;
const MAX_VECTOR_DIMENSION = 8_192;
const MAX_RERANK_DOCUMENTS = 8;
const MIN_SIMILARITY = 0.45;
const resultIndex = z.number().int().nonnegative();
const embeddingResponse = z.object({
  data: z.array(z.object({ index: resultIndex, embedding: z.unknown() })),
});
const rerankResponse = z.object({
  results: z.array(
    z.object({
      index: resultIndex,
      relevance_score: z.number().optional(),
      score: z.number().optional(),
    }),
  ),
});
const bankResponse = z.object({
  results: z.array(z.object({ text: z.string() })),
});

export function createBuddyMemoryReader(
  read: NonNullable<AIbuddyAppOptions["readBuddyPreferences"]>,
  registry: ProviderRegistryModelSource,
  http: HttpClientPort,
): ReadBuddyMemory {
  const resolveProvider = (providerId: string) => {
    // 仅用于向量、重排、记忆库的供应商可能没有对话模型或 Key，仍在已应用的配置快照里。
    // 每次请求重读，已移除或停用的供应商不能继续使用旧地址或密钥。
    if (!registry.getSnapshot) return registry.getProvider(providerId)?.config;
    const provider = registry
      .getSnapshot()
      ?.resolution.resolvedProviders.find((item) => item.providerId === providerId);
    return provider?.enabled ? provider.config : undefined;
  };
  return async (input) => {
    const { memoryEnabled, buddyRetrieval } = await read(input);
    return {
      enabled: memoryEnabled,
      ...(memoryEnabled && buddyRetrieval
        ? { port: createBuddyRetrievalPort(buddyRetrieval, { http, resolveProvider }) }
        : {}),
    };
  };
}

async function request(
  deps: Dependencies,
  kind: BuddyExternalProbe["kind"],
  providerId: string,
  targetId: string,
  input: RequestInput,
  documents: readonly string[] = [],
): Promise<unknown> {
  input.signal.throwIfAborted();
  const config = deps.resolveProvider(providerId);
  if (config?.access?.type !== "api-key" || !config.api?.baseUrl)
    throw new Error("Buddy provider unavailable");
  const { url, init } = buildBuddyRetrievalRequest(
    kind,
    {
      baseUrl: config.api.baseUrl,
      apiKey: config.access.apiKey,
      headers: config.api.headers,
    },
    targetId,
    input.query,
    documents,
  );
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((value, key) => {
    headers[key] = value;
  });
  const response = await deps.http.request(
    {
      url,
      method: "POST",
      redirect: "manual",
      headers,
      body: new TextEncoder().encode(init.body),
      trace: input.trace,
      timeoutMs: REQUEST_TIMEOUT_MS,
      maxResponseBytes: kind === "embedding" ? MAX_VECTOR_BYTES : MAX_RESULT_BYTES,
    },
    { signal: input.signal },
  );
  input.signal.throwIfAborted();
  if (response.status < 200 || response.status >= 300) throw new Error("Buddy request failed");
  return JSON.parse(new TextDecoder().decode(response.body));
}

function rankVectors(response: unknown, documentCount: number) {
  const { data } = embeddingResponse.parse(response);
  const vectors = new Map<number, number[]>();
  const invalid = () => new Error("Invalid Buddy embeddings");
  if (data.length !== documentCount + 1) throw invalid();
  for (const { index, embedding } of data) {
    if (
      index > documentCount ||
      vectors.has(index) ||
      !Array.isArray(embedding) ||
      !embedding.length ||
      embedding.length > MAX_VECTOR_DIMENSION ||
      !embedding.every(Number.isFinite)
    )
      throw invalid();
    vectors.set(index, embedding);
  }
  // OpenAI 兼容接口可能乱序返回，序号 0 是问题，之后才是本轮候选。
  const query = vectors.get(0)!;
  const queryNorm = Math.hypot(...query);
  return Array.from({ length: documentCount }, (_, index) => {
    const vector = vectors.get(index + 1)!;
    if (vector.length !== query.length) throw invalid();
    const dot = vector.reduce((sum, value, i) => sum + value * query[i]!, 0);
    const similarity = dot / (queryNorm * Math.hypot(...vector));
    if (!Number.isFinite(similarity)) throw invalid();
    return { index, similarity };
  }).sort((a, b) => b.similarity - a.similarity);
}

export function createBuddyRetrievalPort(
  settings: BuddyRetrieval,
  deps: Dependencies,
): RetrievalPort {
  const { embedding, rerank, hindsight } = settings;
  const mode = buddyRetrievalMode(settings);
  const port: RetrievalPort = {};
  if (mode === "off") return port;
  if (mode === "local") {
    if (!embedding) return port;
    // 本机引擎使用已授权的模型处理案例，不再重复执行标题向量和重排。
    port.recallLocalCases = async ({ query, documents, signal }) => {
      const vector = buddyHindsightModel(
        "embedding",
        embedding,
        deps.resolveProvider(embedding.providerId),
      );
      const rank =
        rerank && buddyHindsightModel("rerank", rerank, deps.resolveProvider(rerank.providerId));
      if (!vector || (rerank && !rank)) throw new Error("Buddy model unavailable");
      const result = await runBuddyHindsight(
        {
          op: "recall",
          embedding: vector,
          ...(rank ? { rerank: rank } : {}),
          query,
          documents,
        },
        { signal },
      );
      signal.throwIfAborted();
      if (result.status !== "ok" || !result.ids)
        throw new Error("Buddy local retrieval unavailable");
      return result.ids;
    };
    return port;
  }
  if (hindsight)
    port.recallBank = async (input) => {
      const raw = await request(deps, "hindsight", hindsight.providerId, hindsight.bankId, input);
      return bankResponse.parse(raw).results.map((row) => row.text);
    };
  if (embedding || rerank)
    port.rankCases = async (input) => {
      let vectors: ReturnType<typeof rankVectors> | undefined;
      if (embedding) {
        try {
          const raw = await request(
            deps,
            "embedding",
            embedding.providerId,
            embedding.modelId,
            input,
            input.documents,
          );
          vectors = rankVectors(raw, input.documents.length);
        } catch (error) {
          input.signal.throwIfAborted();
          if (!rerank) throw error;
        }
      }
      if (rerank) {
        const indices =
          vectors?.slice(0, MAX_RERANK_DOCUMENTS).map((row) => row.index) ??
          input.documents.map((_, i) => i);
        const documents = indices.map((i) => input.documents[i]!);
        try {
          const raw = await request(
            deps,
            "rerank",
            rerank.providerId,
            rerank.modelId,
            input,
            documents,
          );
          const { results } = rerankResponse.parse(raw);
          return results
            .map((row) => {
              const index = indices[row.index];
              const score = row.relevance_score ?? row.score;
              if (index === undefined || score === undefined)
                throw new Error("Invalid Buddy rerank result");
              return { index, score };
            })
            .sort((a, b) => b.score - a.score)
            .map((row) => row.index);
        } catch (error) {
          input.signal.throwIfAborted();
          if (!vectors) throw error;
        }
      }
      return (
        vectors?.filter((item) => item.similarity >= MIN_SIMILARITY).map((item) => item.index) ?? []
      );
    };
  return port;
}
