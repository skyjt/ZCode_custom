import { z } from "zod";

const id = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(/^[^\p{Cc}]+$/u);
const bankId = id.refine((value) => !/[/\\?#%]/u.test(value) && value !== "." && value !== "..");
export const buddyModelRefSchema = z.object({ providerId: id, modelId: id }).strict();
export type BuddyModelRef = z.infer<typeof buddyModelRefSchema>;
export const buddyPermissionModeSchema = z.enum(["build", "edit", "guarded", "yolo"]);
export type BuddyPermissionMode = z.infer<typeof buddyPermissionModeSchema>;
export const buddyRetrievalSchema = z
  .object({
    embedding: buddyModelRefSchema.optional(),
    rerank: buddyModelRefSchema.optional(),
    hindsight: z.object({ providerId: id, bankId }).strict().optional(),
  })
  .strict();
export type BuddyRetrieval = z.infer<typeof buddyRetrievalSchema>;
export const buddyProbeSchema = z
  .object({
    kind: z.enum(["embedding", "rerank", "hindsight"]),
    providerId: id,
    targetId: id,
  })
  .strict();
export type BuddyProbe = z.infer<typeof buddyProbeSchema>;
export type BuddyProbeResult = "ok" | "unavailable" | "auth" | "format" | "request" | "timeout";

export function isBuddyServiceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      !/[?#]/u.test(value)
    );
  } catch {
    return false;
  }
}

/** 试连与 CLI 共享请求格式。地址和认证信息仅在执行端按供应商 ID 解析。 */
export function buildBuddyRetrievalRequest(
  kind: BuddyProbe["kind"],
  endpoint: {
    baseUrl: string;
    apiKey?: string | null;
    headers?: Readonly<Record<string, string>> | null;
  },
  targetId: string,
  query: string,
  documents: readonly string[],
): { url: string; init: RequestInit & { body: string } } {
  if (!isBuddyServiceUrl(endpoint.baseUrl)) throw new Error("Invalid Buddy endpoint");
  const root = endpoint.baseUrl.trim().replace(/\/+$/u, "");
  const headers = new Headers(endpoint.headers ?? {});
  for (const key of [
    "host",
    "content-length",
    "connection",
    "transfer-encoding",
    "cookie",
    "proxy-authorization",
  ]) {
    headers.delete(key);
  }
  headers.set("Content-Type", "application/json");
  if (endpoint.apiKey?.trim() && !headers.has("authorization")) {
    headers.set("Authorization", "Bearer " + endpoint.apiKey.trim());
  }
  const model = id.parse(targetId);
  const url =
    kind === "hindsight"
      ? root.replace(/\/v1$/u, "") +
        "/v1/default/banks/" +
        encodeURIComponent(bankId.parse(model)) +
        "/memories/recall"
      : root + (kind === "embedding" ? "/embeddings" : "/rerank");
  const payload =
    kind === "hindsight"
      ? { query, budget: "low", max_tokens: 500 }
      : kind === "embedding"
        ? { model, input: [query, ...documents] }
        : { model, query, documents, top_n: Math.min(2, documents.length) };
  return {
    url,
    init: { method: "POST", headers, redirect: "error", body: JSON.stringify(payload) },
  };
}
