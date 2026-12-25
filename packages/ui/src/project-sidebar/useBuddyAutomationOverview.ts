import { useCallback, useEffect, useState } from "react";
import type { AIbuddyAutomation } from "@aibuddy/shared";
import { useServices } from "@/hooks/useServices.js";
import { useOffPeakTaskStore } from "@/store/offPeakTaskStore.js";
import { useAutomationManagementStore } from "@/store/automationManagementStore.js";
import { useOptionalProjectDirectory } from "./ProjectDirectoryProvider.js";

export function useBuddyAutomationOverview(workspacePath: string, workspaceIdentity?: string) {
  const { aibuddyAgentService: agent, offPeakTaskService } = useServices();
  const directory = useOptionalProjectDirectory();
  const refreshDirectory = directory?.refresh;
  const tasks = directory?.tree.tasks ?? [];
  const automations = useAutomationManagementStore((s) => s.automations);
  const initialize = useAutomationManagementStore((s) => s.initialize);
  const refreshSchedules = useAutomationManagementStore((s) => s.refresh);
  const setEnabled = useAutomationManagementStore((s) => s.setEnabled);
  const operation = useAutomationManagementStore((s) => s.operationId);
  const loading = useAutomationManagementStore((s) => s.loading);
  const error = useAutomationManagementStore((s) => s.error);
  const offPeakTasks = useOffPeakTaskStore((s) => s.tasks);
  const refreshIdle = useOffPeakTaskStore((s) => s.refresh);
  const idleError = useOffPeakTaskStore((s) => s.error);
  const [refreshing, setRefreshing] = useState(false);

  // 只读已有目录和本地定义。首页不查询模板、闲时额度或全量运行历史。
  useEffect(() => {
    void initialize({ workspacePath, workspaceIdentity, agentService: agent });
    void refreshIdle(offPeakTaskService);
  }, [initialize, agent, workspacePath, workspaceIdentity, refreshIdle, offPeakTaskService]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refreshSchedules(agent),
        refreshIdle(offPeakTaskService),
        refreshDirectory?.(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [agent, offPeakTaskService, refreshSchedules, refreshIdle, refreshDirectory]);

  const toggle = (item: AIbuddyAutomation) => setEnabled(item.automationId, !item.enabled, agent);
  return {
    tasks,
    automations,
    offPeakTasks,
    toggle,
    refresh,
    error: Boolean(error || directory?.error || idleError),
    loading: loading || Boolean(directory?.loading),
    pending: Boolean(operation) || refreshing,
  };
}
