export interface DefaultPluginMarketplace {
  id: string;
  source: string;
  name: string;
  description: string;
  pluginCount: number;
  lastUpdated?: string;
}

export const AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE_ID = "zcode-plugins-official";

/** 保留历史市场标识，用于识别升级遗留的远端登记。 */
export const CLAUDE_OFFICIAL_PLUGIN_MARKETPLACE_ID = "claude-plugins-official";

/** Settings 三类资源发现共用；Bootstrap 单测与官方 definition 的 defaultEnabled 机械对照。 */
export const DEFAULT_ENABLED_OFFICIAL_PLUGIN_IDS: ReadonlySet<string> = new Set([
  "intranet-skills@zcode-plugins-official",
  "officecli@zcode-plugins-official",
  "browser-use@zcode-plugins-official",
  "documents@zcode-plugins-official",
  "pdf@zcode-plugins-official",
  "presentations@zcode-plugins-official",
  "spreadsheets@zcode-plugins-official",
  // node_repl 宿主：不进市场、不对用户露出，也不贡献任何 skill/command/subagent，但必须
  // 始终可用 —— node_repl 的注册门禁是「Browser Use 或 Computer Use 任一启用」，宿主自己
  // 不参与那个判断。Browser Use 默认开着，宿主若默认关就等于它上来就没有宿主。
  "node-repl-host@zcode-plugins-official",
  "skill-creator@zcode-plugins-official",
  "plugin-creator@zcode-plugins-official",
  "zcode-guide@zcode-plugins-official",
  // 电脑控制和交互视图默认关闭，故 computer-use、visualize 不在此名单内。
  // 该集合必须与 official-plugin-definitions.ts 里标了 defaultEnabled 的插件逐一对应，
  // bootstrap 的「Settings 默认启用集合与 CLI 的官方插件声明一致」单测机械对照两者。
]);

// 内网版官方目录直接来自本地 seed。不能登记旧 CDN 或 GitHub，否则旧客户端会主动刷新。
export const DEFAULT_PLUGIN_MARKETPLACES: DefaultPluginMarketplace[] = [];

/** 旧缓存、显式启用和安装记录都可能复活公网插件。按完整 ID 隔离同名自建插件。 */
export function isIntranetExcludedPluginId(id: string): boolean {
  return /^(?:image-search|zcode-site|aibuddy-site)@(?:zcode|aibuddy)-plugins-official$/iu.test(id);
}

export const PUBLIC_STORE_MARKETPLACE_IDS = [AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE_ID] as const;

export function isPublicStoreMarketplaceId(id: string): boolean {
  return (PUBLIC_STORE_MARKETPLACE_IDS as readonly string[]).includes(id);
}
