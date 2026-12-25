import { isBuddyMainSessionId, type IPlatformService } from "@aibuddy/shared";
import { useAIbuddyIntl } from "@/i18n/IntlProvider.js";
import { toast } from "@/components/ui/toast.js";
import { useAIbuddyStore } from "@/store/StoreProvider.js";
import { useBaseWorkspaceServices } from "@/hooks/useWorkspaceServices.js";
import type {
  OpenScopedSubagentSideTabRequest,
  SyncSubagentSessionTabsRequest,
} from "@/lib/workspaceSidePane.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AIbuddySessionEndedSubagent, AIbuddySessionSubagentsResult } from "@aibuddy/shared";
import { useServices } from "@/hooks/useServices.js";
import { logger } from "@/logger.js";

const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export interface SessionSubagentsViewState {
  revision: number;
  ended: AIbuddySessionSubagentsResult["ended"];
  error: string | null;
  loading: boolean;
}

function emptyState(): SessionSubagentsViewState {
  return {
    revision: 0,
    ended: { total: 0, items: [] },
    error: null,
    loading: false,
  };
}

export function mergeEndedSubagentPages(
  current: readonly AIbuddySessionEndedSubagent[],
  incoming: readonly AIbuddySessionEndedSubagent[],
): AIbuddySessionEndedSubagent[] {
  const currentIds = new Set(current.map((item) => item.childSessionId));
  return [...current, ...incoming.filter((item) => !currentIds.has(item.childSessionId))];
}

export function resolveEndedSubagentRefreshTargetCount(options: {
  loadedItemCount: number;
  nextTotal: number;
  previousTotal: number;
  requestedCount: number;
}): number {
  if (options.loadedItemCount === 0) return options.requestedCount;
  return options.requestedCount + Math.max(0, options.nextTotal - options.previousTotal);
}

export function useSessionSubagents(options: {
  enabled?: boolean;
  refreshKey?: string | number | null;
  remoteSessionId?: string;
  sessionId?: string | null;
  workspaceIdentity?: string;
  workspacePath: string;
}) {
  const services = useServices();
  const aibuddyAgentService = services.aibuddyAgentService;
  const [state, setState] = useState<SessionSubagentsViewState>(emptyState);
  const requestVersionRef = useRef(0);
  const requestInFlightRef = useRef(false);
  const loadedEndedCountRef = useRef(PAGE_SIZE);
  const stateRef = useRef(state);
  stateRef.current = state;
  const enabled = options.enabled !== false && Boolean(options.sessionId);

  const requestPage = useCallback(
    (endedLimit: number, endedCursor?: string): Promise<AIbuddySessionSubagentsResult> => {
      if (!options.sessionId) return Promise.reject(new Error("session_id_missing"));
      if (typeof aibuddyAgentService?.listSessionSubagents !== "function") {
        return Promise.resolve({
          revision: 0,
          childSessionIds: [],
          running: [],
          ended: { total: 0, items: [] },
        });
      }
      return aibuddyAgentService.listSessionSubagents({
        workspacePath: options.workspacePath,
        ...(options.workspaceIdentity ? { workspaceIdentity: options.workspaceIdentity } : {}),
        ...(options.remoteSessionId ? { remoteSessionId: options.remoteSessionId } : {}),
        sessionId: options.sessionId,
        endedLimit,
        ...(endedCursor ? { endedCursor } : {}),
      });
    },
    [
      options.remoteSessionId,
      options.sessionId,
      options.workspaceIdentity,
      options.workspacePath,
      aibuddyAgentService,
    ],
  );

  const refresh = useCallback(async () => {
    if (!enabled) {
      setState(emptyState());
      return;
    }
    if (requestInFlightRef.current) return;
    requestInFlightRef.current = true;
    const requestVersion = ++requestVersionRef.current;
    setState((current) => ({ ...current, loading: current.revision === 0, error: null }));
    try {
      const requestedCount = Math.max(PAGE_SIZE, loadedEndedCountRef.current);
      let response = await requestPage(Math.min(requestedCount, MAX_PAGE_SIZE));
      const previous = stateRef.current;
      // 新完成项会插入 ended 顶部。多取同样数量的旧项，避免刷新时把用户已经
      // 加载到目录底部的项目挤出当前内存页；浏览器滚动锚点可继续保持可见行。
      const targetCount = resolveEndedSubagentRefreshTargetCount({
        loadedItemCount: previous.ended.items.length,
        nextTotal: response.ended.total,
        previousTotal: previous.ended.total,
        requestedCount,
      });
      let items = response.ended.items;
      let cursor = response.ended.nextCursor;
      while (items.length < targetCount && cursor) {
        const page = await requestPage(Math.min(PAGE_SIZE, targetCount - items.length), cursor);
        items = mergeEndedSubagentPages(items, page.ended.items);
        cursor = page.ended.nextCursor;
        response = page;
      }
      if (requestVersion !== requestVersionRef.current) return;
      loadedEndedCountRef.current = Math.max(PAGE_SIZE, items.length);
      setState({
        revision: response.revision,
        ended: {
          total: response.ended.total,
          items,
          ...(cursor ? { nextCursor: cursor } : {}),
        },
        error: null,
        loading: false,
      });
    } catch (error) {
      if (requestVersion !== requestVersionRef.current) return;
      const message = error instanceof Error ? error.message : String(error);
      logger.warn("[subagent-directory] 读取子智能体目录失败", {
        error: message,
        sessionId: options.sessionId,
        workspaceKey: options.workspaceIdentity?.trim() || options.workspacePath,
      });
      setState((current) => ({ ...current, error: message, loading: false }));
    } finally {
      requestInFlightRef.current = false;
    }
  }, [
    enabled,
    options.remoteSessionId,
    options.sessionId,
    options.workspaceIdentity,
    options.workspacePath,
    requestPage,
  ]);

  const loadMore = useCallback(async () => {
    const current = stateRef.current;
    if (!enabled || current.loading || requestInFlightRef.current || !current.ended.nextCursor) {
      return;
    }
    requestInFlightRef.current = true;
    const requestVersion = ++requestVersionRef.current;
    setState((value) => ({ ...value, loading: true, error: null }));
    try {
      const response = await requestPage(PAGE_SIZE, current.ended.nextCursor);
      if (requestVersion !== requestVersionRef.current) return;
      const items = mergeEndedSubagentPages(current.ended.items, response.ended.items);
      loadedEndedCountRef.current = Math.max(PAGE_SIZE, items.length);
      setState({
        revision: response.revision,
        ended: {
          total: response.ended.total,
          items,
          ...(response.ended.nextCursor ? { nextCursor: response.ended.nextCursor } : {}),
        },
        error: null,
        loading: false,
      });
    } catch (error) {
      if (requestVersion !== requestVersionRef.current) return;
      setState((value) => ({
        ...value,
        error: error instanceof Error ? error.message : String(error),
        loading: false,
      }));
    } finally {
      requestInFlightRef.current = false;
    }
  }, [enabled, requestPage]);

  useEffect(() => {
    loadedEndedCountRef.current = PAGE_SIZE;
    setState(emptyState());
    return () => {
      requestVersionRef.current += 1;
    };
  }, [
    options.remoteSessionId,
    options.sessionId,
    options.workspaceIdentity,
    options.workspacePath,
  ]);

  useEffect(() => {
    void refresh();
  }, [options.refreshKey, refresh]);

  return { ...state, loadMore, refresh };
}

interface BuddySelection {
  taskId: string;
  workspacePath: string;
}

type BuddyChild = Pick<AIbuddySessionEndedSubagent, "childSessionId" | "title" | "subagentType"> & {
  status: string;
};

/** 目录仅在主会话发布分支变更时更新。切走后保留标题和 ID，不持有主会话 lease。 */
export function useBuddyNavigation({
  enabled,
  currentId,
  locationKey,
  selectTask,
  openChild,
  syncTabs,
  platform,
}: {
  enabled: boolean;
  currentId: string | null;
  locationKey: string;
  selectTask: (workspacePath: string, id: string) => void;
  openChild: (request: OpenScopedSubagentSideTabRequest) => void;
  syncTabs: (request: SyncSubagentSessionTabsRequest) => void;
  platform?: Pick<IPlatformService, "showTaskNotification" | "onTaskNotificationClick"> | null;
}) {
  const { aibuddyTaskService: tasks, aibuddyAgentService: agent } = useBaseWorkspaceServices();
  const { intl } = useAIbuddyIntl();
  const notifications = useAIbuddyStore((state) => state.notificationEnabled);
  const [main, setMain] = useState<BuddySelection | null>(null);
  const [unread, setUnread] = useState(false);
  const [children, setChildren] = useState<BuddyChild[]>([]);
  const [pendingChild, setPendingChild] = useState<string | null>(null);
  const requests = useRef({ activation: 0, directory: 0 });
  const [opening, setOpening] = useState(false);
  const location = useRef(locationKey);
  location.current = locationKey;
  const active = enabled && isBuddyMainSessionId(currentId);
  const navigate = useCallback(
    async (create: boolean, expectedId?: string) => {
      if (!enabled || !tasks?.getBuddySession) return;
      const request = ++requests.current.activation;
      const origin = location.current;
      if (create) setOpening(true);
      try {
        const target = await tasks.getBuddySession({ create });
        if (request !== requests.current.activation) return;
        if (
          !target ||
          !isBuddyMainSessionId(target.taskId) ||
          target.workspaceIdentity ||
          (expectedId && expectedId !== target.taskId)
        ) {
          if (create) throw Error("buddy.unavailable");
          return;
        }
        setMain({ taskId: target.taskId, workspacePath: target.workspacePath });
        setUnread(!create && !!target.unreadAt);
        if (create && location.current === origin) selectTask(target.workspacePath, target.taskId);
      } catch (error) {
        if (request !== requests.current.activation) return;
        logger.warn("[Buddy] 本地会话不可用", { error });
        if (create) toast(intl.formatMessage({ id: "buddy.session.unavailable" }));
      } finally {
        if (create && request === requests.current.activation) setOpening(false);
      }
    },
    [enabled, tasks, selectTask, intl],
  );
  const nav = useRef(navigate);
  nav.current = navigate;
  useEffect(() => {
    setMain(null);
    setChildren([]);
    setPendingChild(null);
    setUnread(false);
    setOpening(false);
    const owner = requests.current;
    if (enabled) void nav.current(false);
    return () => {
      owner.activation++;
      owner.directory++;
    };
  }, [enabled, tasks]);
  const open = useCallback(() => {
    setPendingChild(null);
    void nav.current(true);
  }, []);
  useEffect(() => {
    if (!enabled || !platform?.onTaskNotificationClick) return;
    return platform.onTaskNotificationClick((id) => {
      if (isBuddyMainSessionId(id)) void nav.current(true, id);
    });
  }, [enabled, platform]);
  useEffect(() => {
    if (active) setUnread(false);
  }, [active, main]);
  useEffect(() => {
    if (!main || !tasks.onDynamicTaskTerminalOutcome) return;
    const listener = tasks.onDynamicTaskTerminalOutcome(main.taskId)((event) => {
      if (event.taskId !== main.taskId || event.outcome === "stopped") return;
      if (!active) setUnread(true);
      if (!platform || !notifications) return;
      const failed = event.outcome === "failed";
      platform.showTaskNotification({
        taskId: event.taskId,
        title: "Buddy",
        status: failed ? "failed" : "completed",
        body: intl.formatMessage({ id: failed ? "buddy.session.failed" : "buddy.session.result" }),
      });
    });
    return () => listener.dispose();
  }, [main, active, notifications, platform, tasks, intl]);

  const sync = useCallback(
    (request: SyncSubagentSessionTabsRequest) => {
      syncTabs(request);
      const snap = request.buddyProjection;
      if (!main || request.parentSessionId !== main.taskId || !snap) return;
      const version = ++requests.current.directory;
      const valid = new Set(snap.childSessionIds);
      const runningIds = new Set(snap.running.map((r) => r.childSessionId));
      const rows = (ended: readonly BuddyChild[]) =>
        [...snap.running, ...ended.filter((r) => !runningIds.has(r.childSessionId)).slice(0, 12)]
          .filter((r) => valid.has(r.childSessionId))
          .map(({ childSessionId, subagentType, title, status }) => ({
            childSessionId,
            subagentType,
            title,
            status,
          }));
      setChildren(rows(snap.ended ?? []));
      if (!snap.endedTotal || (snap.ended?.length ?? 0) >= Math.min(snap.endedTotal, 12)) return;
      void agent
        .listSessionSubagents({
          sessionId: main.taskId,
          workspacePath: main.workspacePath,
          endedLimit: 12,
        })
        .then((result) => {
          if (version === requests.current.directory) setChildren(rows(result.ended.items));
        })
        .catch((error) => logger.warn("[Buddy] 无法读取已结束的分工", { error }));
    },
    [agent, main, syncTabs],
  );
  const showChild = useCallback(
    (id: string) => {
      if (!main || !children.some((row) => row.childSessionId === id)) return;
      setPendingChild(id);
      if (!active) selectTask(main.workspacePath, main.taskId);
    },
    [main, children, active, selectTask],
  );
  useEffect(() => {
    if (!pendingChild || !main || currentId !== main.taskId) return;
    setPendingChild(null);
    const row = children.find((r) => r.childSessionId === pendingChild);
    if (row)
      openChild({
        workspacePath: main.workspacePath,
        rootSessionId: main.taskId,
        parentSessionId: main.taskId,
        childSessionId: row.childSessionId,
        title: row.title,
        subagentType: row.subagentType,
      });
  }, [main, currentId, children, pendingChild, openChild]);
  const entries = useMemo(
    () =>
      children.map((r) => ({
        sessionId: r.childSessionId,
        title: r.title,
        status: r.status === "success" ? "completed" : r.status,
        active: ["running", "waiting", "blocked"].includes(r.status),
      })),
    [children],
  );
  return {
    sync,
    active,
    unread,
    navigation: enabled
      ? {
          buddyOpening: opening,
          onOpenBuddy: open,
          onOpenBuddySideSession: showChild,
          buddySideSessions: entries,
        }
      : {},
  };
}
