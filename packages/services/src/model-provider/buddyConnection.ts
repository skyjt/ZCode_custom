import type { ProviderConfigObject } from "@aibuddy/provider";
import {
  buildBuddyRetrievalRequest,
  type BuddyExternalProbe,
  type BuddyProbeResult,
} from "@aibuddy/shared";
import { z } from "zod";

const vector = z
  .array(z.number().finite())
  .min(1)
  .max(8192)
  .refine((items) => items.some((value) => value !== 0));
const responses = {
  embedding: z
    .object({ data: z.array(z.object({ index: z.number().int(), embedding: vector })).length(2) })
    .refine(
      ({ data }) =>
        data.some((x) => x.index === 0) &&
        data.some((x) => x.index === 1) &&
        data[0]?.embedding.length === data[1]?.embedding.length,
    ),
  rerank: z.object({
    results: z
      .array(
        z
          .object({
            index: z.literal(0),
            relevance_score: z.number().finite().optional(),
            score: z.number().finite().optional(),
          })
          .refine((row) => row.relevance_score !== undefined || row.score !== undefined),
      )
      .length(1),
  }),
  hindsight: z.object({ results: z.array(z.object({ text: z.string() })) }),
};

async function readProbeBody(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return JSON.parse(text + decoder.decode());
      bytes += chunk.value.byteLength;
      if (bytes > 1024 * 1024) return null;
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

export async function testBuddyConnection(
  { kind, targetId }: BuddyExternalProbe,
  { access, api }: ProviderConfigObject,
): Promise<BuddyProbeResult> {
  if (!api?.baseUrl || access?.type !== "api-key") return "unavailable";
  let request: ReturnType<typeof buildBuddyRetrievalRequest>;
  try {
    request = buildBuddyRetrievalRequest(
      kind,
      { baseUrl: api.baseUrl, headers: api.headers, apiKey: access.apiKey },
      targetId,
      "Buddy connection test",
      ["Test document"],
    );
  } catch {
    return "invalid";
  }
  // Hindsight 冷启动可能超过通用探测的 8 秒。只放宽手动试连，前台对话仍有独立预算。
  const signal = AbortSignal.timeout(kind === "hindsight" ? 60_000 : 8_000);
  try {
    const response = await fetch(request.url, { ...request.init, signal, redirect: "manual" });
    if (!response.ok) {
      await response.body?.cancel();
      const status = response.status;
      if (status >= 300 && status < 400) return "redirect";
      if (status === 401 || status === 403) return "auth";
      if (status === 404 || status === 405) return "notFound";
      if (status === 400 || status === 422) return "invalid";
      if (status === 429 || status === 503) return "busy";
      if (status === 408 || status === 504) return "timeout";
      return "request";
    }
    return responses[kind].safeParse(await readProbeBody(response)).success ? "ok" : "format";
  } catch (error) {
    if (signal.aborted) return "timeout";
    if (error instanceof SyntaxError) return "format";
    // 只分类，不返回原始错误。网关错误和证书异常可能携带私有地址。
    const code = error instanceof Error ? (error.cause as { code?: string } | undefined)?.code : "";
    if (/CERT|SSL|TLS|ISSUER|SELF_SIGNED/u.test(code ?? "")) return "tls";
    if (/TIMEOUT|TIMEDOUT/u.test(code ?? "")) return "timeout";
    return "network";
  }
}
