import { isBuddyMainSessionId, isBuddyWorkSessionId } from "@aibuddy/shared";
import type { ProjectTask, ProjectTree } from "./contract.js";
import {
  getTaskListAttention,
  getTaskListRowActivity,
  isTaskListRowActive,
} from "@/v4/taskListRowActivity.js";

/** 主会话是独立入口，已存在的导航与任务状态仍可在原目录查到它。 */
export function selectBuddySidebarTree(tree: ProjectTree): ProjectTree {
  const tasks = tree.tasks.filter((task) => !isBuddyMainSessionId(task.taskId));
  return tasks.length === tree.tasks.length ? tree : { ...tree, tasks };
}

export type BuddyRowStatus =
  | "waiting"
  | "blocked"
  | "running"
  | "completed"
  | "cancelled"
  | "failed"
  | "lost"
  | "paused"
  | "unknown"
  | "attention"
  | "queued"
  | "claimed"
  | "dispatched";

function workStatus(task: ProjectTask): BuddyRowStatus {
  if (task.pendingInteraction || getTaskListAttention(task)) return "attention";
  if (isTaskListRowActive(task)) return "running";
  const phase = getTaskListRowActivity(task)?.phase;
  if (phase === "error") return "failed";
  if (phase === "completedInterrupted") return "cancelled";
  if (phase === "completedSuccess") return "completed";
  if (task.status === "error") return "failed";
  if (task.status === "completed") return "completed";
  // 旧 tasks-index 的 running 可能来自已退出的宿主，不能当作实时状态。
  return "unknown";
}

export function selectBuddyWorkRows(tasks: readonly ProjectTask[]) {
  return tasks.flatMap((task) => {
    if (task.archived || !isBuddyWorkSessionId(task.taskId)) return [];
    return [{ task, status: workStatus(task) }];
  });
}
