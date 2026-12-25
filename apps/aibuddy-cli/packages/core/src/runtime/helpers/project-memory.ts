import { dirname, join } from "node:path";
import { isBuddyMainSessionId } from "@aibuddy/shared";
import type { AgentRuntimeInternal } from "../internal.js";
import type { AgentRuntimeConfig } from "../types.js";
import { resolveProjectMemoryRoot } from "../../memory/project-root.js";

export function isLocalBuddy(runtime: AgentRuntimeInternal): boolean {
  return (
    isBuddyMainSessionId(runtime.sessionId) &&
    !runtime.config.remoteSessionId &&
    !runtime.isRemoteWorkspace() &&
    !runtime.config.subagentContext &&
    (runtime.config.taskType === undefined || runtime.config.taskType === "interactive")
  );
}

export function resolveEnabledProjectMemoryRoot(runtime: AgentRuntimeInternal): string | undefined {
  const { config, workspaceRoot: workspacePath } = runtime;
  const memory = config.memory;
  if (!memory?.enabled || memory.use === false || !memory.cliStorageRoot) return undefined;
  if (!isMainMemoryTaskType(config.taskType)) return undefined;

  const ordinary = resolveProjectMemoryRoot({
    cliStorageRoot: memory.cliStorageRoot,
    workspaceIdentity: memory.workspaceIdentity,
    // 受管 worktree 会话与源仓库共用项目记忆（docs/git/worktree.md §6.6.3）。
    workspacePath: config.projectDirectory ?? workspacePath,
  });
  // 与项目共用清理边界，独立存放，用户手动打开同一路径也不会注入 Buddy 记忆。
  return isLocalBuddy(runtime) ? join(dirname(ordinary), "buddy-memory") : ordinary;
}

export function isMainMemoryTaskType(taskType: AgentRuntimeConfig["taskType"]): boolean {
  return (
    taskType === undefined ||
    taskType === "interactive" ||
    taskType === "fork" ||
    taskType === "selection_side_chat" ||
    taskType === "workflow_parent"
  );
}
