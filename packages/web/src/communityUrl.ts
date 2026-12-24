import { resolveHelpAppConfig, toZhOrEnLocale, type Locale } from "@aibuddy/shared";
import localDefaultAppConfig from "../../../config/default.json" with { type: "json" };

interface ResolveWebCommunityUrlOptions {
  localConfig?: unknown;
}

export async function resolveWebHelpConfig(options: ResolveWebCommunityUrlOptions = {}) {
  // 打开帮助菜单也会探测社区入口。内网只使用随包配置，不能借此访问产品端点。
  return resolveHelpAppConfig(undefined, options.localConfig ?? localDefaultAppConfig);
}

export async function resolveWebCommunityUrl(
  locale: Locale,
  options: ResolveWebCommunityUrlOptions = {},
): Promise<string | undefined> {
  return (await resolveWebHelpConfig(options)).community_urls?.[toZhOrEnLocale(locale)];
}
