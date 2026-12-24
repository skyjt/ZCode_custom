import { SESSION_ENTRY_TARGET_COMPLETION_VERIFICATION } from "@aibuddy/contracts";
import type { AgentRuntimeInternal } from "../internal.js";
export type VerificationProgress = { iteration: number; needsCheck: boolean };

export async function readVerificationProgress(
  runtime: Pick<AgentRuntimeInternal, "rebuildProjection" | "sessionStore" | "sessionId">,
  targetId: string,
): Promise<VerificationProgress> {
  const projection = await runtime.rebuildProjection();
  let iteration = 0;
  let needsCheck = false;
  for (const item of projection.targetCompletionVerificationTimeline) {
    if (item.targetId !== targetId) continue;
    const current = item.goalIteration ?? iteration + 1;
    if (current < iteration) continue;
    iteration = current;
    needsCheck = item.status === "failed_closed" || item.status === "started";
  }
  if (iteration || !runtime.sessionStore?.sessionEntries) return { iteration, needsCheck };

  // 冷恢复时进程内事件可能为空。沿用既有持久化校验记录，不从聊天文字推断是否应重做。
  const entries = await runtime.sessionStore.sessionEntries({
    sessionID: runtime.sessionId,
    type: SESSION_ENTRY_TARGET_COMPLETION_VERIFICATION,
  });
  for (const entry of entries) {
    const item = (
      entry.data as {
        payload?: { targetId?: unknown; goalIteration?: unknown; status?: unknown };
      } | null
    )?.payload;
    if (
      item?.targetId !== targetId ||
      typeof item.goalIteration !== "number" ||
      !Number.isSafeInteger(item.goalIteration) ||
      item.goalIteration < 1 ||
      item.goalIteration < iteration
    )
      continue;
    iteration = item.goalIteration;
    needsCheck = item.status === "failed_closed" || item.status === "started";
  }
  return { iteration, needsCheck };
}
