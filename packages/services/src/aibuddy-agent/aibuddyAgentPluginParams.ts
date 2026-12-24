import type {
  ModelSelection,
  AIbuddyAgentMcpServer,
  AIbuddyAutomationScheduleRule,
  AIbuddyMcpListMode,
} from "@aibuddy/shared";
import type { McpAppsAppToolCallResult, McpAppsAppToolDescriptor } from "@aibuddy/shared/mcp-apps";

export interface AIbuddyAgentWorkspaceTarget {
  workspacePath: string;
  workspaceIdentity?: string;
  /** 远程 workspace 的运行时会话身份；只用于隔离/路由，不能替代 workspacePath。 */
  remoteSessionId?: string;
}

export interface AIbuddyAgentPluginMutationTarget extends AIbuddyAgentWorkspaceTarget {
  /** 仅 Host 观测使用；不会传给 CLI。 */
  telemetry?: {
    entry?:
      | "store_list"
      | "store_detail"
      | "side_pane_market"
      | "recommended_prompt"
      | "recommended_ui"
      | "component_settings";
    client_kind?: "desktop" | "mobile";
    trigger?: "user" | "automatic" | "dependency" | "restore" | "sync";
  };
}

export interface AIbuddyAgentPluginViewParams extends AIbuddyAgentWorkspaceTarget {
  configScope?: "user" | "workspace";
}

export interface AIbuddyAgentListMcpServerStatusesParams extends AIbuddyAgentWorkspaceTarget {
  mcpServers?: AIbuddyAgentMcpServer[];
  mode?: AIbuddyMcpListMode;
}

export interface AIbuddyAgentAddPluginMarketplaceParams extends AIbuddyAgentPluginMutationTarget {
  dryRun?: boolean;
  operationId?: string;
  source: string;
}

export interface AIbuddyAgentRemovePluginMarketplaceParams extends AIbuddyAgentPluginMutationTarget {
  marketplace: string;
}

export interface AIbuddyAgentUpdatePluginMarketplaceParams extends AIbuddyAgentPluginMutationTarget {
  marketplace?: string;
  operationId?: string;
}

export interface AIbuddyAgentInstallPluginParams extends AIbuddyAgentPluginMutationTarget {
  dryRun?: boolean;
  marketplace: string;
  operationId?: string;
  pluginName: string;
  scope?: "user" | "workspace";
}

export interface AIbuddyAgentCancelPluginOperationParams {
  operationId: string;
}

export interface AIbuddyAgentUninstallPluginParams extends AIbuddyAgentPluginMutationTarget {
  marketplace?: string;
  pluginId?: string;
  pluginName?: string;
  removeCache?: boolean;
}

export interface AIbuddyAgentUpdatePluginParams extends AIbuddyAgentPluginMutationTarget {
  pluginId?: string;
  marketplace?: string;
}

export interface AIbuddyAgentRestoreBuiltinPluginParams extends AIbuddyAgentPluginMutationTarget {
  pluginId: string;
}

export interface AIbuddyAgentConfigurePluginParams extends AIbuddyAgentPluginMutationTarget {
  clearOptionKeys?: string[];
  dryRun?: boolean;
  options: Record<string, unknown>;
  pluginId: string;
  scope?: "user" | "workspace";
}

export interface AIbuddyAgentResetPluginConfigParams extends AIbuddyAgentPluginMutationTarget {
  pluginId: string;
  scope?: "user" | "workspace";
}

export interface AIbuddyAgentValidatePluginParams extends AIbuddyAgentWorkspaceTarget {
  marketplace?: string;
  pluginName?: string;
  source?: string;
}

export interface AIbuddyAgentDescribePluginParams extends AIbuddyAgentWorkspaceTarget {
  marketplace: string;
  pluginName: string;
}

export interface AIbuddyAgentSetPluginEnabledParams extends AIbuddyAgentPluginMutationTarget {
  enabled: boolean;
  operationId?: string;
  pluginId: string;
  scope?: "user" | "workspace";
}

/** 信任或撤销项目 `plugins.dirs` 声明的目录插件（docs/plugins/workspace-plugin-dir-trust.md）。 */
export interface AIbuddyAgentSetWorkspacePluginTrustParams extends AIbuddyAgentWorkspaceTarget {
  pluginRoot: string;
  declarationDigest: string;
  trusted: boolean;
}

// Plugin 对话引用 catalog：
// 带 sessionId → session-owned 冻结 catalog（必须路由到持有该 session 的 workspace client）；
// 不带 → workspace 当前 catalog（新建草稿 Picker）。
export interface AIbuddyAgentPluginReferenceCatalogParams extends AIbuddyAgentWorkspaceTarget {
  sessionId?: string;
}

// Composer Skill catalog：与 Plugin 引用相同，以 sessionId 区分 workspace 当前目录和
// resident Session runtime 快照；不参与 Settings 管理目录。
export interface AIbuddyAgentSkillReferenceCatalogParams extends AIbuddyAgentWorkspaceTarget {
  sessionId?: string;
}

/** 插件 UI：UI 发起的 `ui://` 资源读取。 */
export interface AIbuddyAgentReadMcpResourceParams extends AIbuddyAgentWorkspaceTarget {
  instance: import("@aibuddy/shared/mcp-apps").McpAppInstance;
  sessionId: string;
  pluginId: string;
  serverName: string;
  uri: string;
}

/** 插件 UI 页面发起的 `resources/read`；参数与 readMcpResource 同形，结果受 8 MiB 与 mimeType 白名单约束。 */
export type AIbuddyAgentReadMcpResourceForUiParams = AIbuddyAgentReadMcpResourceParams;

/** 插件 UI：UI 回调本插件工具；不进审批流，归属由 agent 侧 catalog fail closed。 */
export interface AIbuddyAgentCallMcpToolForUiParams extends AIbuddyAgentWorkspaceTarget {
  instance: import("@aibuddy/shared/mcp-apps").McpAppInstance;
  sessionId: string;
  pluginId: string;
  serverName: string;
  toolName: string;
  arguments?: Record<string, unknown>;
  /** 宿主生成的调用 id，配合 cancelMcpToolCallForUi。 */
  callId: string;
}
/** 插件 UI 页面发起的 resources/list、resources/templates/list、subscribe、unsubscribe。 */
export interface AIbuddyAgentListMcpResourcesForUiParams extends AIbuddyAgentWorkspaceTarget {
  instance: import("@aibuddy/shared/mcp-apps").McpAppInstance;
  sessionId: string;
  pluginId: string;
  serverName: string;
  cursor?: string;
}
/** App-Provided Tools：实例身份 = 会话 + 沙箱作用域 + 代际。 */
export interface AIbuddyAgentAppToolInstanceForUiParams extends AIbuddyAgentWorkspaceTarget {
  instance: import("@aibuddy/shared/mcp-apps").McpAppInstance;
  sessionId: string;
  pluginId: string;
  serverName: string;
  scopeId: string;
  generation: number;
}
export interface AIbuddyAgentRegisterAppToolsForUiParams extends AIbuddyAgentAppToolInstanceForUiParams {
  tools: McpAppsAppToolDescriptor[];
}
export interface AIbuddyAgentAppToolCallForUiParams extends AIbuddyAgentAppToolInstanceForUiParams {
  callId: string;
}
export interface AIbuddyAgentResolveAppToolCallForUiParams extends AIbuddyAgentAppToolCallForUiParams {
  result?: McpAppsAppToolCallResult;
  error?: { message: string };
}
export interface AIbuddyAgentMcpResourceSubscriptionForUiParams extends AIbuddyAgentWorkspaceTarget {
  instance: import("@aibuddy/shared/mcp-apps").McpAppInstance;
  sessionId: string;
  pluginId: string;
  serverName: string;
  scopeId: string;
  generation: number;
  uri: string;
}
export interface AIbuddyAgentCancelMcpToolCallForUiParams extends AIbuddyAgentWorkspaceTarget {
  instance: import("@aibuddy/shared/mcp-apps").McpAppInstance;
  sessionId: string;
  pluginId: string;
  serverName: string;
  callId: string;
}
export interface AIbuddyAgentResolveSuggestedPluginReferenceParams extends AIbuddyAgentWorkspaceTarget {
  stableId: string;
  operationId: string;
  clientMode: "desktop-continuous" | "web-remote-replayable";
  deliveryKind: "desktop-continuous" | "web-remote-replayable";
}

// ---- 定时任务(automation)管理参数 ----

export interface AIbuddyAgentCreateAutomationParams extends AIbuddyAgentWorkspaceTarget {
  projectId?: string | null;
  title: string;
  cronExpr: string;
  relativeDelayMinutes?: number;
  prompt: string;
  modelSelection?: ModelSelection;
  mode?: string;
  recurring?: boolean;
  maxRuns?: number;
  endAt?: number;
  scheduleRule?: AIbuddyAutomationScheduleRule;
}

export interface AIbuddyAgentUpdateAutomationParams extends AIbuddyAgentWorkspaceTarget {
  automationId: string;
  title?: string;
  cronExpr?: string;
  prompt?: string;
  modelSelection?: ModelSelection | null;
  mode?: string | null;
  recurring?: boolean;
  maxRuns?: number | null;
  endAt?: number | null;
  scheduleRule?: AIbuddyAutomationScheduleRule | null;
  scheduleEditedByUser?: boolean;
}

export interface AIbuddyAgentAutomationIdParams extends AIbuddyAgentWorkspaceTarget {
  automationId: string;
}

export interface AIbuddyAgentSetAutomationEnabledParams extends AIbuddyAgentWorkspaceTarget {
  automationId: string;
  enabled: boolean;
}

export interface AIbuddyAgentDeleteAutomationRunParams extends AIbuddyAgentWorkspaceTarget {
  runId: string;
}
