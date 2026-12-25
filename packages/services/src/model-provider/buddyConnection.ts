import type { ProviderConfigObject } from "@aibuddy/provider";
import {
  buildBuddyRetrievalRequest,
  type BuddyProbe,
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
  { kind, targetId }: BuddyProbe,
  { access, api }: ProviderConfigObject,
): Promise<BuddyProbeResult> {
  if (!api?.baseUrl || access?.type !== "api-key") return "unavailable";
  const signal = AbortSignal.timeout(8000);
  try {
    const { url, init } = buildBuddyRetrievalRequest(
      kind,
      { baseUrl: api.baseUrl, headers: api.headers, apiKey: access.apiKey },
      targetId,
      "Buddy connection test",
      ["Test document"],
    );
    const response = await fetch(url, { ...init, signal });
    if (!response.ok) {
      await response.body?.cancel();
      return [401, 403].includes(response.status) ? "auth" : "request";
    }
    return responses[kind].safeParse(await readProbeBody(response)).success ? "ok" : "format";
  } catch (error) {
    if (signal.aborted) return "timeout";
    return error instanceof SyntaxError ? "format" : "request";
  }
}
