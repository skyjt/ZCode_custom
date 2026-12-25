/**
 * useSettingService —— 设置服务 hooks
 */
import { useState, useEffect, useCallback } from "react";
import {
  APP_RUNTIME_PREFERENCES_CHANGED_BROADCAST_CHANNEL,
  type AppSettings,
} from "@aibuddy/shared";
import { jsonValueEqual } from "@aibuddy/shared/aibuddy-protocol-v4";
import type { IServiceAccessor, ISettingService } from "@aibuddy/services";
import { useServices } from "./useServices.js";
import { usePlatform } from "./usePlatform.js";

type SettingsSnapshot = {
  settings: AppSettings | null;
  loading: boolean;
  error: unknown | null;
};

const INITIAL_SETTINGS_SNAPSHOT: SettingsSnapshot = {
  settings: null,
  loading: true,
  error: null,
};
const snapshots = new Map<string, SettingsSnapshot>();
type SettingsRead = () => Promise<AppSettings>;
type SettingsRefresh = { next?: SettingsRead; done: Promise<void> };
const inflightRefreshes = new Map<string, SettingsRefresh>();
const listenersByKey = new Map<string, Set<(snapshot: SettingsSnapshot) => void>>();
const defaultCacheKeyByServices = new WeakMap<object, string>();
let nextDefaultCacheKey = 0;

function resolveSettingsCacheKey(
  explicitCacheKey: string | undefined,
  settingService: object | undefined,
): string {
  const explicit = explicitCacheKey?.trim();
  if (explicit) return explicit;

  // 测试/SSR 的最小 ServiceAccessor 可能暂时没有 settingService；不要把 undefined
  // 作为 WeakMap key 抛出同步异常，真实 Host 服务就绪后仍会使用按服务隔离的缓存键。
  if (!settingService) return "settings-services:missing";

  const existing = defaultCacheKeyByServices.get(settingService);
  if (existing) return existing;

  // Bug 原因：默认 cacheKey 曾固定为 "local"。远端 workspace 的 SessionPane 与
  // Controller SettingsPage 同时挂载时会互相覆盖同一快照，使 Source 选择器消失，
  // 也可能把本机运行偏好投影到远端。缓存必须跟服务 accessor 的权威边界一致。
  const created = `settings-services:${++nextDefaultCacheKey}`;
  defaultCacheKeyByServices.set(settingService, created);
  return created;
}

function getSettingsSnapshot(cacheKey: string): SettingsSnapshot {
  return snapshots.get(cacheKey) ?? INITIAL_SETTINGS_SNAPSHOT;
}

function setSettingsSnapshot(cacheKey: string, snapshot: SettingsSnapshot): void {
  snapshots.set(cacheKey, snapshot);
  for (const listener of listenersByKey.get(cacheKey) ?? []) {
    listener(snapshot);
  }
}

function refreshSharedSettings(
  cacheKey: string,
  getSettings: SettingsRead,
  reason: "refresh" | "mount" = "refresh",
) {
  const previous = getSettingsSnapshot(cacheKey);
  // 新挂载的设置项也会重读配置。只有主动刷新才让已有窗口组件一起进入加载态。
  if (reason === "refresh" && !previous.loading) {
    setSettingsSnapshot(cacheKey, { ...previous, loading: true, error: null });
  }

  const current = inflightRefreshes.get(cacheKey);
  if (current) {
    // 已发出的读取可能早于最新保存或跨窗口通知。补读合并到下一轮，不能复用过期结果。
    if (reason === "refresh") current.next = getSettings;
    return current.done;
  }
  const request: SettingsRefresh = {
    next: getSettings,
    // 同一轮的多个订阅者收到广播时，在调用服务前合为一次。
    done: Promise.resolve().then(async () => {
      try {
        while (request.next) {
          const read = request.next;
          request.next = undefined;
          try {
            const result = await read();
            if (request.next) continue;
            const snapshot = getSettingsSnapshot(cacheKey);
            const settings = jsonValueEqual(snapshot.settings, result) ? snapshot.settings : result;
            if (snapshot.loading || snapshot.error || settings !== snapshot.settings) {
              setSettingsSnapshot(cacheKey, { settings, loading: false, error: null });
            }
          } catch (error) {
            if (request.next) continue;
            // 读取失败仍保留上一次可用的配置。
            setSettingsSnapshot(cacheKey, {
              settings: getSettingsSnapshot(cacheKey).settings,
              loading: false,
              error,
            });
          }
        }
      } finally {
        inflightRefreshes.delete(cacheKey);
      }
    }),
  };
  inflightRefreshes.set(cacheKey, request);
  return request.done;
}

export async function updateSettingsAndRefreshSnapshot(params: {
  settingService: Pick<ISettingService, "get" | "update">;
  patch: Partial<AppSettings>;
}): Promise<void> {
  const cacheKey = resolveSettingsCacheKey(undefined, params.settingService);
  await params.settingService.update(params.patch);
  await refreshSharedSettings(cacheKey, () => params.settingService.get());
}

/** 获取和更新应用设置 */
export function useSettings(options: { cacheKey?: string; services?: IServiceAccessor } = {}) {
  const contextualServices = useServices();
  // Bug 原因：SettingsPage 可在远端 workspace 的 ServiceProvider 下渲染；若继续隐式取当前
  // context，“记住 Source 选择”会写入远端 setting，Controller 本地快照随后把选择重置为本机。
  const settingsServices = options.services ?? contextualServices;
  const { botsService, broadcastService, settingService, aibuddyAgentService } = settingsServices;
  const platform = usePlatform();
  const cacheKey = resolveSettingsCacheKey(options.cacheKey, settingService);
  const [observed, setObserved] = useState<{ key: string; value: SettingsSnapshot }>();
  const snapshot =
    observed?.key === cacheKey
      ? observed.value
      : { settings: getSettingsSnapshot(cacheKey).settings, loading: true, error: null };

  const refresh = useCallback(async () => {
    await refreshSharedSettings(cacheKey, () => settingService.get());
  }, [cacheKey, settingService]);

  useEffect(() => {
    const listener = (value: SettingsSnapshot) => {
      setObserved((old) =>
        old?.key === cacheKey && old.value === value ? old : { key: cacheKey, value },
      );
    };

    const listeners = listenersByKey.get(cacheKey) ?? new Set();
    listeners.add(listener);
    listenersByKey.set(cacheKey, listeners);
    void refreshSharedSettings(cacheKey, () => settingService.get(), "mount").then(() => {
      // 快照未变化时只结束当前控件的等待，不重绘 Root、工作区和输入框。
      if (listeners.has(listener)) listener(getSettingsSnapshot(cacheKey));
    });

    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) listenersByKey.delete(cacheKey);
    };
  }, [cacheKey, settingService]);

  useEffect(() => {
    return (
      platform.onSettingsChanged?.(() => {
        void refresh();
      }) ?? (() => {})
    );
  }, [platform, refresh]);

  const update = useCallback(
    async (
      patch: Partial<AppSettings>,
      expectedAccountSettings?: Parameters<ISettingService["update"]>[1],
    ) => {
      try {
        if (expectedAccountSettings) await settingService.update(patch, expectedAccountSettings);
        else await settingService.update(patch);
      } catch (error) {
        // 原因：CAS 失败后页面仍持有旧快照；重读事实后报告失败，下一次用户重试才有新预期。
        if (expectedAccountSettings) await refresh();
        throw error;
      }
      platform.syncAppSettings?.(patch);
      await refresh();
      if (
        typeof patch.askUserQuestionAutoResolutionEnabled === "boolean" ||
        typeof patch.modelIoFullRetentionEnabled === "boolean" ||
        typeof patch.pluginAutoRecommendationEnabled === "boolean"
      ) {
        const currentSettings = getSettingsSnapshot(cacheKey).settings;
        const preferences = {
          pluginAutoRecommendationEnabled:
            patch.pluginAutoRecommendationEnabled ??
            currentSettings?.pluginAutoRecommendationEnabled === true,
          askUserQuestionAutoResolutionEnabled:
            patch.askUserQuestionAutoResolutionEnabled ??
            currentSettings?.askUserQuestionAutoResolutionEnabled !== false,
          modelIoFullRetentionEnabled:
            patch.modelIoFullRetentionEnabled ??
            currentSettings?.modelIoFullRetentionEnabled === true,
        };
        const syncResults = await Promise.allSettled([
          aibuddyAgentService.syncAppRuntimePreferences(preferences),
          botsService.syncAppRuntimePreferences(preferences),
        ]);
        const syncError = syncResults.find(
          (result): result is PromiseRejectedResult => result.status === "rejected",
        )?.reason;
        await broadcastService.send({
          channel: APP_RUNTIME_PREFERENCES_CHANGED_BROADCAST_CHANNEL,
          payload: preferences,
        });
        if (syncError) {
          throw syncError;
        }
      }
    },
    [
      botsService,
      broadcastService,
      cacheKey,
      settingService,
      aibuddyAgentService,
      platform,
      refresh,
    ],
  );

  return {
    settings: snapshot.settings,
    loading: snapshot.loading,
    error: snapshot.error,
    update,
    refresh,
  };
}

/** 最近项目列表的便捷 hook */
export function useRecentProjects() {
  const { settings, loading, update } = useSettings();
  return {
    recentProjects: settings?.recentProjects ?? [],
    loading,
    addProject: async (path: string) => {
      const current = settings?.recentProjects ?? [];
      const updated = [path, ...current.filter((p) => p !== path)].slice(0, 10);
      await update({ recentProjects: updated });
    },
  };
}
