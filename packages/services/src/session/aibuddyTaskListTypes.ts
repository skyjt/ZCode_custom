import type { WorkspacePurpose, AIbuddyTaskMeta } from "@aibuddy/shared";

export type AIbuddyTaskListKind = "pinned" | "archived" | "timeline" | "active";
export type AIbuddyTaskListSortBy = "created" | "updated";

export interface AIbuddyTaskListWorkspaceScope {
  workspacePath: string;
  workspaceIdentity?: string;
  workspacePurpose?: WorkspacePurpose;
}

export interface AIbuddyTaskListQuery {
  kind: AIbuddyTaskListKind | "all";
  /** host 由存储 owner 确定全部范围，不接受 UI 已打开工作区作为历史目录。 */
  workspaceScopes: AIbuddyTaskListWorkspaceScope[] | "host";
  sortBy: AIbuddyTaskListSortBy;
  search?: string;
  limit?: number;
  /** 只返回这些会话（例如分享管理按来源会话 ID 解析跳转目标）；空数组返回空结果。 */
  taskIds?: readonly string[];
}

export type AIbuddyTaskListItem = AIbuddyTaskMeta & {
  searchSnippet?: string;
  searchSnippets?: string[];
};

export interface AIbuddyTaskListResult {
  items: AIbuddyTaskListItem[];
  total: number;
  hasMore: boolean;
}

export interface AIbuddyWorkspaceEventSubscriptionParams {
  workspacePath: string;
  workspaceIdentity?: string;
}
