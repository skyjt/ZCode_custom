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
    localHindsight: z.boolean().optional(),
    hindsight: z.object({ providerId: id, bankId }).strict().optional(),
  })
  .strict()
  .refine((value) => !value.hindsight || value.localHindsight === undefined);
export type BuddyRetrieval = z.infer<typeof buddyRetrievalSchema>;
export function buddyRetrievalMode(value: BuddyRetrieval) {
  if (value.hindsight) return "external";
  if (value.localHindsight === false) return "off";
  // 旧用户仅授权发送索引摘要，升级后不能擅自向已有模型发出案例正文。
  if (value.localHindsight === undefined && (value.embedding || value.rerank)) return "index";
  return "local";
}

export const buddyProbeSchema = z.union([
  z
    .object({
      kind: z.enum(["embedding", "rerank", "hindsight"]),
      providerId: id,
      targetId: id,
    })
    .strict(),
  z
    .object({
      kind: z.literal("localHindsight"),
      providerId: z.literal("local"),
      targetId: z.literal("buddy"),
      embedding: buddyModelRefSchema,
      rerank: buddyModelRefSchema.optional(),
    })
    .strict(),
]);
export type BuddyProbe = z.infer<typeof buddyProbeSchema>;
export type BuddyExternalProbe = Exclude<BuddyProbe, { kind: "localHindsight" }>;
export const buddyProbeResultSchema = z.enum([
  "ok",
  "unavailable",
  "auth",
  "format",
  "request",
  "timeout",
  "network",
  "invalid",
  "notFound",
  "busy",
  "redirect",
  "tls",
  "embedding",
  "rerank",
  "storage",
]);
export type BuddyProbeResult = z.infer<typeof buddyProbeResultSchema>;

export function isBuddyServiceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      !/[?#\\\p{Cc}]/u.test(value)
    );
  } catch {
    return false;
  }
}

interface BuddyEndpoint {
  baseUrl: string;
  apiKey?: string | null;
  headers?: Readonly<Record<string, string>> | null;
}
export interface BuddyHindsightModel {
  baseUrl: string;
  modelId: string;
  apiKey?: string;
  headers?: Record<string, string>;
}
export interface BuddyHindsightModels {
  embedding: BuddyHindsightModel;
  rerank?: BuddyHindsightModel;
}
interface BuddyProvider {
  api?: (Pick<BuddyEndpoint, "headers"> & { baseUrl?: string | null }) | null;
  access?: { type?: string; apiKey?: string | null } | null;
}
function providerHeaders(endpoint: Pick<BuddyEndpoint, "headers">) {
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
  return headers;
}
export function buddyHindsightModel(
  kind: "embedding" | "rerank",
  model: BuddyModelRef,
  config?: BuddyProvider,
): BuddyHindsightModel | undefined {
  const base = config?.api?.baseUrl;
  if (!base || config?.access?.type !== "api-key" || !isBuddyServiceUrl(base)) return;
  const url = new URL(base);
  url.pathname = modelRoot(url.pathname, kind);
  const headers = Object.fromEntries(providerHeaders(config.api ?? {}).entries());
  const apiKey = config.access.apiKey?.trim();
  return {
    baseUrl: url.href.replace(/\/+$/u, ""),
    modelId: model.modelId,
    ...(apiKey ? { apiKey } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
  };
}
function modelRoot(path: string, kind: "embedding" | "rerank") {
  const suffix = kind === "embedding" ? "/embeddings" : "/rerank";
  const root = path.replace(/\/+$/u, "");
  return root.endsWith(suffix) ? root.slice(0, -suffix.length) : root;
}

function hindsightPath(path: string, bank: string) {
  // 之前仅消除 /v1，传入 /v1/default 或完整接口会重复拼接，导致服务返回 404。
  const root = path.replace(/\/+$/u, "");
  const existing = /\/v1\/default\/banks\/([^/]+)(?:\/memories(?:\/recall)?)?$/u.exec(root);
  if (existing && decodeURIComponent(existing[1]!) !== bank)
    throw new Error("Conflicting Buddy bank");
  const prefix = existing
    ? root.slice(0, existing.index)
    : root.replace(/\/v1(?:\/default(?:\/banks)?)?$/u, "");
  return prefix + "/v1/default/banks/" + encodeURIComponent(bank) + "/memories/recall";
}

/** 试连与 CLI 共享请求格式。地址和认证信息仅在执行端按供应商 ID 解析。 */
export function buildBuddyRetrievalRequest(
  kind: BuddyExternalProbe["kind"],
  endpoint: BuddyEndpoint,
  targetId: string,
  query: string,
  documents: readonly string[],
): { url: string; init: RequestInit & { body: string } } {
  if (!isBuddyServiceUrl(endpoint.baseUrl)) throw new Error("Invalid Buddy endpoint");
  const url = new URL(endpoint.baseUrl);
  const headers = providerHeaders(endpoint);
  headers.set("Content-Type", "application/json");
  if (endpoint.apiKey?.trim() && !headers.has("authorization")) {
    headers.set("Authorization", "Bearer " + endpoint.apiKey.trim());
  }
  const model = id.parse(targetId);
  url.pathname =
    kind === "hindsight"
      ? hindsightPath(url.pathname, bankId.parse(model))
      : modelRoot(url.pathname, kind) + (kind === "embedding" ? "/embeddings" : "/rerank");
  const payload =
    kind === "hindsight"
      ? { query, budget: "low", max_tokens: 500 }
      : kind === "embedding"
        ? { model, input: [query, ...documents] }
        : { model, query, documents, top_n: Math.min(2, documents.length) };
  return {
    url: url.href,
    init: { method: "POST", headers, redirect: "error", body: JSON.stringify(payload) },
  };
}
