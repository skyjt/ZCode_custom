// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IServiceAccessor } from "@aibuddy/services";
import type { AppSettings, IPlatformService } from "@aibuddy/shared";
import { TabStoreProvider, useTabStoreApi } from "@/store/TabStoreProvider.js";
import { useTabPersistence } from "@/hooks/useTabPersistence.js";
import { PlatformProvider } from "@/hooks/usePlatform.js";
import { ServiceProvider } from "@/hooks/useServices.js";
import { useSettings, updateSettingsAndRefreshSnapshot } from "@/hooks/useSettingService.js";

const listeners = new Set<() => void>();
const platform = {
  onSettingsChanged: (fn: () => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
} as IPlatformService;
const value = (locale: AppSettings["locale"] = "zh-CN"): AppSettings => ({
  locale,
  recentProjects: ["project"],
});
function backend() {
  const service = { get: vi.fn(async () => value()), update: vi.fn(async () => {}) };
  return { service, services: { settingService: service } as unknown as IServiceAccessor };
}
let root: Root;
const seen = vi.fn<(result: ReturnType<typeof useSettings>) => void>();
const last = () => seen.mock.calls.at(-1)![0];
function Reader({ observe = false }: { observe?: boolean }) {
  const state = useSettings();
  if (observe) seen(state);
  return <span>{state.loading ? "pending" : state.settings?.locale}</span>;
}
const render = (services: IServiceAccessor, extra = false) =>
  act(async () =>
    root.render(
      <PlatformProvider platform={platform}>
        <ServiceProvider services={services}>
          <Reader observe />
          {extra && <Reader />}
        </ServiceProvider>
      </PlatformProvider>,
    ),
  );
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  expect(listeners.size).toBe(0);
  document.body.replaceChildren();
  seen.mockClear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("挂载设置页仍读最新配置，不把未变化的状态广播给工作区", async () => {
  const { service, services } = backend();
  await render(services);
  const before = last().settings;
  seen.mockClear();
  await render(services, true);
  expect(service.get).toHaveBeenCalledTimes(2);
  expect(seen.mock.calls).toHaveLength(1); // 仅父级 render
  expect(last().settings).toBe(before);
  expect(document.body.textContent).toBe("zh-CNzh-CN");
  await render(services);
  service.get.mockResolvedValueOnce(value("en-US"));
  await render(services, true);
  expect(last().settings?.locale).toBe("en-US");
});

it("服务保存、页面保存和跨窗口通知在读取中到达时合并补读，旧结果不发布", async () => {
  const { services, service } = backend();
  await render(services);
  const pending = Promise.withResolvers<AppSettings>();
  const stale = value("zh-CN");
  service.get.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(value("en-US"));
  let refresh!: Promise<void>;
  await act(async () => {
    refresh = last().refresh();
  });
  expect(last().loading).toBe(true);
  let updates!: Promise<void[]>;
  await act(async () => {
    const patch = { locale: "en-US" as const };
    updates = Promise.all([
      last().update(patch),
      updateSettingsAndRefreshSnapshot({ settingService: service, patch }),
    ]);
    for (const listener of listeners) listener();
  });
  await act(async () => {
    pending.resolve(stale);
    await Promise.all([updates, refresh]);
  });
  expect(service.get).toHaveBeenCalledTimes(3);
  expect(service.update).toHaveBeenCalledTimes(2);
  expect(last().settings?.locale).toBe("en-US");
  expect(seen.mock.calls.some(([state]) => state.settings === stale)).toBe(false);
});

it("服务隔离、失败保留快照、跨窗口重试，迟到旧服务不能覆盖当前环境", async () => {
  const local = backend();
  const remote = backend();
  await render(local.services);
  const pending = Promise.withResolvers<AppSettings>();
  local.service.get.mockReturnValueOnce(pending.promise);
  await render(local.services, true);
  remote.service.get.mockResolvedValue(value("en-US"));
  await render(remote.services, true);
  await act(async () => pending.resolve(value()));
  expect(last().settings?.locale).toBe("en-US");
  remote.service.get.mockRejectedValueOnce(new Error("offline"));
  await act(async () => last().refresh());
  expect(last().settings?.locale).toBe("en-US");
  expect(last().error).toBeInstanceOf(Error);
  await act(async () => {
    for (const listener of listeners) listener();
  });
  expect(remote.service.get).toHaveBeenCalledTimes(3);
  expect(last().error).toBeNull();
  expect(last().loading).toBe(false);
});

it("打开和退出设置不读写工作区，也不推迟已经排队的实际切换", async () => {
  vi.useFakeTimers();
  const { service, services } = backend();
  let tabs!: ReturnType<typeof useTabStoreApi>;
  function Persistence() {
    tabs = useTabStoreApi();
    useTabPersistence({
      settingService: services.settingService,
      restoreSession: false,
      persistSession: true,
    });
    return null;
  }
  await act(async () =>
    root.render(
      <TabStoreProvider>
        <Persistence />
      </TabStoreProvider>,
    ),
  );
  const workspace = tabs.getState().addTab("/one");
  await vi.advanceTimersByTimeAsync(320);
  expect(service.update).toHaveBeenCalledTimes(1);
  service.get.mockClear();
  service.update.mockClear();
  tabs.getState().openSettingsTab();
  await vi.advanceTimersByTimeAsync(320);
  tabs.getState().activateTab(workspace);
  await vi.advanceTimersByTimeAsync(320);
  expect(service.get).not.toHaveBeenCalled();
  expect(service.update).not.toHaveBeenCalled();
  tabs.getState().addTab("/two");
  await vi.advanceTimersByTimeAsync(280);
  tabs.getState().openSettingsTab();
  await vi.advanceTimersByTimeAsync(40);
  expect(service.update).toHaveBeenCalledWith({
    lastActiveWorkspace: expect.objectContaining({ workspacePath: "/two" }),
  });
});
