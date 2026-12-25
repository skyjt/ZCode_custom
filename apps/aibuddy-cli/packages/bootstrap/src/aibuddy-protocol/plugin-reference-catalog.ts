// Plugin 对话引用 catalog 的协议 handler。
// 与 plugins.ts（安装/市场/启停等管理面）分文件：本查询是会话/草稿 Picker 的只读投影，
// 且 plugins.ts 已接近 max-lines 门禁。
import {
  AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE_ID,
  aibuddyPluginsReferenceCatalogParamsSchema,
  aibuddyPluginsResolveSuggestedReferenceParamsSchema,
  type AIbuddyPluginReferenceCatalogEntry,
  type AIbuddyPluginDiagnostic as SharedPluginDiagnostic,
  type AIbuddyPluginsReferenceCatalogResult,
  type AIbuddyPluginsResolveSuggestedReferenceResult,
} from "@aibuddy/shared";
import type { PluginReferenceCatalogEntry } from "@aibuddy/contracts";
import { buildPluginReferenceCatalog } from "@aibuddy/core";
import {
  getAIbuddyPluginsOverview,
  resolveAIbuddyPlugins,
  type ResolveAIbuddyPluginsOptions,
} from "../plugins.js";
import {
  parseParams,
  requireSession,
  type AIbuddyProtocolAgentServerContext,
} from "./server-types.js";

// Picker 权威：带 sessionId → 该 Session 创建时冻结的 identity catalog（session-owned）；
// 不带 → workspace 当前 catalog（新建草稿）。session 不存在时按协议错误 fail closed，
// 禁止静默回退 workspace authority——否则草稿/会话两种权威会被混淆。
export async function getPluginReferenceCatalog(
  context: AIbuddyProtocolAgentServerContext,
  rawParams: unknown,
  includeCategory = false,
): Promise<AIbuddyPluginsReferenceCatalogResult> {
  const params = parseParams(aibuddyPluginsReferenceCatalogParamsSchema, rawParams);
  if (params.sessionId) {
    const record = requireSession(context, params.sessionId);
    const displayByPluginId = await resolveReferenceListingDisplayByPluginId({
      ...params.workspace,
      workingDirectory: params.workspace.workspacePath,
      pluginPreparation: context.deps?.pluginPreparation,
      pluginDiscovery: context.deps?.pluginDiscovery,
    });
    return {
      authority: "session",
      plugins: record.app
        .getPluginReferenceCatalog()
        .plugins.map((entry) => toReferenceCatalogEntry(entry, displayByPluginId, includeCategory)),
    };
  }
  const outcome = await resolveAIbuddyPlugins({
    pluginPreparation: context.deps?.pluginPreparation,
    pluginDiscovery: context.deps?.pluginDiscovery,
    workspaceIdentity: params.workspace.workspaceIdentity,
    remoteSessionId: params.workspace.remoteSessionId,
    workingDirectory: params.workspace.workspacePath,
  });
  const displayByPluginId = await resolveReferenceListingDisplayByPluginId({
    ...params.workspace,
    workingDirectory: params.workspace.workspacePath,
    pluginPreparation: context.deps?.pluginPreparation,
    pluginDiscovery: context.deps?.pluginDiscovery,
  });
  return {
    authority: "workspace",
    plugins: buildPluginReferenceCatalog(outcome.plugins).plugins.map((entry) =>
      toReferenceCatalogEntry(entry, displayByPluginId, includeCategory),
    ),
  };
}

const SUGGESTED_PLUGIN_MARKETPLACE = AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE_ID;

/** 推荐 Prompt 的安装前可信解析；missing 必须先刷新官方目录，失败时禁止旧快照安装。 */
export async function resolveSuggestedPluginReference(
  context: AIbuddyProtocolAgentServerContext,
  rawParams: unknown,
  signal?: AbortSignal,
): Promise<AIbuddyPluginsResolveSuggestedReferenceResult> {
  const params = parseParams(aibuddyPluginsResolveSuggestedReferenceParamsSchema, rawParams);
  const stableId = params.stableId.trim();
  const at = stableId.lastIndexOf("@");
  const pluginName = at > 0 ? stableId.slice(0, at) : "";
  const marketplace = at > 0 ? stableId.slice(at + 1) : "";
  const diagnostic = (code: string, message: string): SharedPluginDiagnostic => ({
    code,
    message,
    severity: "error",
    pluginId: stableId,
  });
  const unavailable = (code: string, message: string) => ({
    stableId,
    status: "unavailable" as const,
    diagnostics: [diagnostic(code, message)],
  });

  if (
    !pluginName ||
    marketplace !== SUGGESTED_PLUGIN_MARKETPLACE ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(stableId)
  ) {
    return unavailable(
      "plugin_suggested_reference_untrusted_source",
      "推荐插件不是受信任的官方 zcode-plugins-official 来源",
    );
  }

  const workingDirectory = params.workspace.workspacePath;
  const cancelled = () => unavailable("plugin_operation_cancelled", "插件操作已取消");
  if (signal?.aborted) return cancelled();
  const outcome = await resolveAIbuddyPlugins({
    logger: context.logger,
    workingDirectory,
    pluginPreparation: context.deps?.pluginPreparation,
    pluginDiscovery: context.deps?.pluginDiscovery,
    workspaceIdentity: params.workspace.workspaceIdentity,
    remoteSessionId: params.workspace.remoteSessionId,
  });
  if (signal?.aborted) return cancelled();
  const entry = buildPluginReferenceCatalog(outcome.plugins).plugins.find(
    (candidate) => candidate.pluginId === stableId,
  );
  // 旧版遇到缺失插件会刷新市场再重读插件，阻塞普通提示词。内网只引用已安装的条目。
  if (!entry) {
    return unavailable("plugin_suggested_reference_not_installed", "当前工作区未安装此插件");
  }
  const displayByPluginId = await resolveReferenceListingDisplayByPluginId({
    ...params.workspace,
    workingDirectory,
    pluginPreparation: context.deps?.pluginPreparation,
    pluginDiscovery: context.deps?.pluginDiscovery,
  });
  if (signal?.aborted) return cancelled();
  const icon = displayByPluginId.get(stableId)?.icon;
  const hasConflict = entry.conflictingPluginIds.length > 0;
  return {
    stableId,
    status: hasConflict ? "conflict" : entry.enabled ? "ready" : "disabled",
    marketplace,
    pluginName,
    sourceTrust: "official",
    ...(icon ? { icon } : {}),
    diagnostics: hasConflict
      ? [diagnostic("plugin_suggested_reference_conflict", "推荐插件存在同名冲突，不能引用")]
      : [],
  };
}

/**
 * icon/displayName(I18n) 是目标 Host Marketplace listing 的可变展示投影，不属于冻结
 * Session 身份。根因：商店 listing 才是原始图标/本地化显示名的事实源，plugin
 * manifest/runtime metadata 不携带它们。workingDirectory 只用于沿既有 Host/config
 * 边界定位数据；这里按 stable ID join，只用于 Picker/chip 展示与搜索，
 * reminder 仍只消费 core identity catalog。
 */
interface PluginReferenceListingDisplay {
  category?: string;
  icon?: string;
  displayName?: string;
  displayNameI18n?: Record<string, string>;
  description?: string;
  descriptionI18n?: Record<string, string>;
}

async function resolveReferenceListingDisplayByPluginId(
  options: ResolveAIbuddyPluginsOptions,
): Promise<Map<string, PluginReferenceListingDisplay>> {
  const overview = await getAIbuddyPluginsOverview(options);
  const displayByPluginId = new Map<string, PluginReferenceListingDisplay>();
  for (const plugin of [
    ...overview.availablePlugins,
    ...overview.installedPlugins,
    ...overview.restorableBuiltins,
  ]) {
    const category = plugin.listing?.category?.trim();
    const icon = plugin.listing?.icon?.trim();
    const displayName = plugin.listing?.displayName?.trim();
    const displayNameI18n = plugin.listing?.displayNameI18n;
    const description = plugin.description?.trim();
    const descriptionI18n = plugin.listing?.descriptionI18n;
    if (!category && !icon && !displayName && !displayNameI18n && !description && !descriptionI18n)
      continue;
    displayByPluginId.set(plugin.id, {
      ...displayByPluginId.get(plugin.id),
      ...(category ? { category } : {}),
      ...(icon ? { icon } : {}),
      ...(displayName ? { displayName } : {}),
      ...(displayNameI18n ? { displayNameI18n } : {}),
      ...(description ? { description } : {}),
      ...(descriptionI18n ? { descriptionI18n } : {}),
    });
  }
  return displayByPluginId;
}

// 身份/能力投影显式丢弃 rootPath（仅 runtime 内部 provenance 用，路径不出协议）；
// icon/displayName(I18n)/description(I18n) 仅供展示，不改变 identifiers-only reminder 契约。
function toReferenceCatalogEntry(
  entry: PluginReferenceCatalogEntry,
  displayByPluginId: ReadonlyMap<string, PluginReferenceListingDisplay>,
  includeCategory = false,
): AIbuddyPluginReferenceCatalogEntry {
  const display = displayByPluginId.get(entry.pluginId);
  return {
    ...(includeCategory ? { category: display?.category ?? "other" } : {}),
    pluginId: entry.pluginId,
    name: entry.name,
    marketplace: entry.marketplace,
    ...(display?.icon ? { icon: display.icon } : {}),
    ...(display?.displayName ? { displayName: display.displayName } : {}),
    ...(display?.displayNameI18n ? { displayNameI18n: display.displayNameI18n } : {}),
    ...(display?.description ? { description: display.description } : {}),
    ...(display?.descriptionI18n ? { descriptionI18n: display.descriptionI18n } : {}),
    enabled: entry.enabled,
    conflictingPluginIds: entry.conflictingPluginIds,
    skillQualifiedNames: entry.skillQualifiedNames,
    mcpServerNames: entry.mcpServerNames,
    subagentNames: entry.subagentNames ?? [],
  };
}
