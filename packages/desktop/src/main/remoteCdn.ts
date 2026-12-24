import { AIBUDDY_VERSION, type AIbuddyEnv } from "@aibuddy/shared";

declare const __AIBUDDY_REMOTE_CDN_RELEASE_ROOTS__: readonly string[] | undefined;

export interface ResolveRemoteCdnOptions {
  env?: AIbuddyEnv;
  locale?: string;
  timeZone?: string;
  overrideBaseUrl?: string;
  version?: string;
  now?: Date;
}

function normalizeBaseUrl(value: string): string {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol))
    throw new Error("CDN URL must use http or https");
  return value.replace(/\/+$/, "");
}

export function resolveRemoteCdnBaseUrls(options: ResolveRemoteCdnOptions = {}): string[] {
  const override = options.overrideBaseUrl?.trim();
  if (override) return [normalizeBaseUrl(override)];
  // 未配置 AIbuddy 分发源时只允许使用本地资源，避免下载协议不兼容的上游二进制。
  const baseUrl = process.env.AIBUDDY_CDN_BASE_URL?.trim();
  const roots = baseUrl
    ? [`${normalizeBaseUrl(baseUrl)}/aibuddy/electron/releases`]
    : typeof __AIBUDDY_REMOTE_CDN_RELEASE_ROOTS__ === "undefined"
      ? []
      : __AIBUDDY_REMOTE_CDN_RELEASE_ROOTS__;
  return roots.map((root) => `${normalizeBaseUrl(root)}/${options.version ?? AIBUDDY_VERSION}`);
}
