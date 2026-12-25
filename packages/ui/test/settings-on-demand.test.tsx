// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsSearch } from "@/settings-search/index.js";
import { createSettingsPageConfig } from "@/settings/settingsPageConfig.js";

const workflow = vi.hoisted(() => vi.fn());
const indexed = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/useDynamicWorkflowAvailability.js", () => ({
  useDynamicWorkflowAvailability: workflow,
}));
vi.mock("@/settings/DynamicWorkflowModeSetting.js", () => ({
  resolveDynamicWorkflowModeSettingView: () => null,
}));
vi.mock("@/i18n/IntlProvider.js", async () => {
  const { default: zh } = await import("@/i18n/locales/zh-CN.js");
  const intl = {
    formatMessage({ id }: { id: string }) {
      if (id === "settings.notificationSound") indexed();
      return zh[id] ?? id;
    },
  };
  return { useAIbuddyIntl: () => ({ intl }) };
});

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("设置搜索只在弹窗内构建索引、订阅可见性，输入与关闭不重复构建", async () => {
  const { settingsSections } = createSettingsPageConfig({ isDesktop: true });
  const select = vi.fn();
  const render = () =>
    act(() =>
      root.render(
        <SettingsSearch
          sections={settingsSections}
          availability={{
            desktop: true,
            macDesktop: false,
            windowsHost: false,
            notWindows: true,
            tray: true,
            computerUse: true,
          }}
          onSelect={select}
        />,
      ),
    );
  render();
  expect(indexed).not.toHaveBeenCalled();
  expect(workflow).not.toHaveBeenCalled();
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[data-testid="settings-search-open"]')!.click(),
  );
  expect(indexed).toHaveBeenCalled();
  const builds = indexed.mock.calls.length;
  const input = document.querySelector<HTMLInputElement>('[data-testid="settings-search-input"]')!;
  for (const value of [
    "通声",
    "tongzhishengyin",
    "TZSY",
    " ＮＯＴＩＦＩＣＡＴＩＯＮ ＳＯＵＮＤ ",
  ]) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(
      document.querySelector('[data-settings-search-result="settings.notificationSound"]'),
    ).not.toBeNull();
    expect(document.querySelector('[data-settings-search-result="settings.themeMode"]')).toBeNull();
  }
  expect(indexed.mock.calls).toHaveLength(builds);
  await act(async () => {
    document
      .querySelector<HTMLElement>('[data-settings-search-result="settings.notificationSound"]')!
      .click();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
  expect(document.querySelector('[data-testid="settings-search-dialog"]')).toBeNull();
  await vi.waitFor(() =>
    expect(select).toHaveBeenCalledWith(
      expect.objectContaining({ section: "general", setting: "settings.notificationSound" }),
    ),
  );
  vi.clearAllMocks();
  render();
  expect(indexed).not.toHaveBeenCalled();
  expect(workflow).not.toHaveBeenCalled();
});

const zoom = vi.hoisted(() => ({
  getDesktopZoomLevel: vi.fn(async () => ({ zoomLevel: 1 })),
  onDesktopZoomLevelChanged: vi.fn(() => vi.fn()),
}));
vi.mock("@/hooks/usePlatform.js", () => ({ usePlatform: () => zoom }));
vi.mock("@/hooks/useSettingService.js", () => ({ useSettings: () => ({}) }));
vi.mock("@/lib/appTelemetry.js", () => ({ useSetInterfaceModeWithTelemetry: () => vi.fn() }));
vi.mock("@/store/StoreProvider.js", () => ({ useAIbuddyStore: () => "coding" }));
vi.mock("@/WorkspaceWebRemoteControlTrigger.js", () => ({
  WorkspaceWebRemoteControlTrigger: () => null,
}));
vi.mock("@/ControlHintTooltip.js", () => ({
  ControlHintTooltip: ({ children }: { children: React.ReactNode }) => children,
}));

it("菜单关闭时不订阅缩放，按键打开时读取一次，退出时释放", async () => {
  const { WorkspaceSidebarFooter } = await import("@/WorkspaceSidebarFooter.js");
  await act(async () =>
    root.render(
      <WorkspaceSidebarFooter
        isDesktop
        theme="zai-light"
        localeMenuValue="system"
        onLocaleChange={vi.fn()}
        onThemeChange={vi.fn()}
      />,
    ),
  );
  expect(zoom.getDesktopZoomLevel).not.toHaveBeenCalled();
  expect(zoom.onDesktopZoomLevelChanged).not.toHaveBeenCalled();
  const trigger = document.querySelector<HTMLButtonElement>(
    '[data-testid="app-preferences-trigger"]',
  )!;
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(zoom.getDesktopZoomLevel).toHaveBeenCalledTimes(1);
  expect(zoom.onDesktopZoomLevelChanged).toHaveBeenCalledTimes(1);
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(zoom.onDesktopZoomLevelChanged.mock.results[0]!.value).toHaveBeenCalledTimes(1);
});
