// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resolveDraftSuggestedPluginFlowStage } from "@/v4/ConversationDraftSuggestedPluginFlow.js";
import { PluginUiLauncherItems } from "@/plugin-ui/components/PluginUiLauncherItems.js";
import { PluginAddMenu } from "@/conversation-workspace-target/PluginAddMenu.js";
import { WorkspacePluginPreview } from "@/workspace-plugin-preview/WorkspacePluginPreview.js";

const fakes = vi.hoisted(() => ({
  listSurfaces: vi.fn(),
  pluginCatalog: vi.fn(),
  create: vi.fn(),
}));
vi.mock("@/hooks/useServices.js", () => {
  const services = { pluginUiBridgeService: { listSurfaces: fakes.listSurfaces } };
  return { useOptionalServices: () => services };
});
vi.mock("@/hooks/usePlatform.js", () => ({
  useOptionalPlatform: () => ({ pluginSandbox: {} }),
}));
vi.mock("@/hooks/usePluginReferenceCatalog.js", () => ({
  usePluginReferenceCatalog: fakes.pluginCatalog,
}));
vi.mock("@/conversation-workspace-target/usePluginCreator.js", () => ({
  usePluginCreator: () => ({ available: true, busy: false, create: fakes.create }),
}));
vi.mock("@/i18n/IntlProvider.js", () => ({
  useAIbuddyIntl: () => ({
    locale: "zh-CN",
    intl: { formatMessage: ({ id }: { id: string }) => id },
  }),
}));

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

it("侧栏只请求当前本机会话的已启用面板，换项目时隔离旧清单", async () => {
  const surface = {
    pluginName: "report",
    pluginId: "report@local",
    id: "dashboard",
    title: { "zh-CN": "本地报表" },
    server: "plugin:report:dashboard",
    resourceUri: "ui://report/dashboard",
  };
  const onOpen = vi.fn();
  fakes.listSurfaces.mockResolvedValue([surface]);
  const render = (workspacePath: string, sessionId: string | null, remoteSessionId?: string) =>
    act(async () =>
      root.render(
        <PluginUiLauncherItems
          workspacePath={workspacePath}
          sessionId={sessionId}
          remoteSessionId={remoteSessionId}
          onOpenPluginUi={onOpen}
        />,
      ),
    );
  await render("/local", null);
  await render("/local", "remote", "remote");
  expect(fakes.listSurfaces).not.toHaveBeenCalled();
  await render("/local", "session");
  expect(fakes.listSurfaces).toHaveBeenCalledExactlyOnceWith({ workspacePath: "/local" });
  expect(document.body.textContent).toContain("本地报表");
  act(() => document.querySelector<HTMLButtonElement>("button")!.click());
  expect(onOpen).toHaveBeenCalledWith(
    expect.objectContaining({
      surfaceId: "dashboard",
      parentSessionId: "session",
      workspacePath: "/local",
    }),
  );
  const request = Promise.withResolvers<unknown[]>();
  fakes.listSurfaces.mockReturnValueOnce(request.promise);
  await render("/second", "next");
  expect(document.body.textContent).not.toContain("本地报表");
  await render("/local", "session");
  await act(async () => request.resolve([]));
  expect(document.body.textContent).toContain("本地报表");
});

it("只在点击办公插件菜单后读取工作区目录，选择时插入原有插件引用", async () => {
  const select = vi.fn();
  fakes.pluginCatalog.mockReturnValue({
    entries: [
      {
        enabled: true,
        pluginId: "report@local",
        name: "report",
        conflictingPluginIds: [],
        marketplace: "local",
      },
      {
        enabled: false,
        pluginId: "other@local",
        name: "other",
        conflictingPluginIds: [],
        marketplace: "local",
      },
    ],
  });
  await act(async () =>
    root.render(<WorkspacePluginPreview workspacePath="/local" onSelectPlugin={select} />),
  );
  expect(fakes.pluginCatalog.mock.calls.every((args) => args[3] === false)).toBe(true);
  await act(async () => document.querySelector<HTMLButtonElement>("button")!.click());
  expect(fakes.pluginCatalog.mock.calls.at(-1)?.[3]).toBe(true);
  expect(document.body.textContent).not.toContain("browseMarketplace");
  expect(document.body.textContent).not.toContain("other");
  await act(async () => document.querySelector<HTMLElement>("[cmdk-item]")!.click());
  expect(select).toHaveBeenCalledWith(expect.objectContaining({ value: "report@local" }));
});

it("设置中直接创建本地插件，缺少的推荐插件不提供安装，已安装的保留启用", async () => {
  await act(async () => root.render(<PluginAddMenu testId="create" />));
  act(() => document.querySelector<HTMLButtonElement>("button")!.click());
  expect(fakes.create).toHaveBeenCalledOnce();
  const ref = {
    marketplace: "zcode-plugins-official",
    sourceTrust: "official",
    pluginName: "reports",
  } as const;
  const stage = (status: "ready" | "missing" | "disabled") =>
    resolveDraftSuggestedPluginFlowStage({ ...ref, status } as Parameters<
      typeof resolveDraftSuggestedPluginFlowStage
    >[0]);
  expect(stage("missing")).toBe("unavailable");
  expect(stage("disabled")).toBe("disabled");
  expect(stage("ready")).toBe("checking");
});
