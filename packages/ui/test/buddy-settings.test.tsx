// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings } from "@aibuddy/shared";
import { BuddySettingsSection } from "@/settings/BuddySettingsSection.js";
import zh from "@/i18n/locales/zh-CN.js";

const probe = vi.fn();
const update = vi.fn();
let settings: Partial<AppSettings>;
let revision = 1;
const selection = {
  preferredSelection: { providerId: "lan", modelId: "chat", options: { reasoningLevel: "low" } },
  providers: [
    {
      providerId: "lan",
      models: [
        {
          modelId: "chat",
          config: { optionSpecs: { reasoningLevel: { values: ["low", "自定义", "high"] } } },
        },
        { modelId: "fixed", config: { optionSpecs: { reasoningLevel: { values: ["off"] } } } },
      ],
    },
  ],
};
vi.mock("@/hooks/useServices.js", () => ({ useServices: () => ({ modelSelectionService: {} }) }));
vi.mock("@/hooks/useModelSelectionView.js", () => ({
  useModelSelectionServiceView: () => ({ state: { status: "ready", view: selection } }),
}));
vi.mock("@/i18n/IntlProvider.js", () => ({
  useAIbuddyIntl: () => ({
    intl: {
      formatMessage: ({ id }: { id: string }, vars?: { level: string }) =>
        (zh[id] ?? id).replace("{level}", vars?.level ?? ""),
    },
  }),
}));
vi.mock("@/hooks/useConfirmDialog.js", () => ({ useYoloModeConfirmation: () => vi.fn() }));
vi.mock("@/hooks/useSettingService.js", () => ({ useSettings: () => ({ settings, update }) }));
vi.mock("@/hooks/useModelProviders.js", () => ({
  useModelProviders: () => ({
    modelProviders: [
      {
        providerId: "lan",
        providerName: "Example",
        enabled: true,
        executable: true,
        models: selection.providers[0]!.models.map(({ modelId }) => ({
          modelId,
          selectable: true,
          executable: true,
        })),
        hasPersonalConfig: true,
        config: {
          api: { baseUrl: "https://example.test/v1" },
          access: { type: "api-key", apiKey: "should-not-appear" },
        },
      },
    ],
    providerSettingsView: { revision },
    testBuddyRetrieval: probe,
  }),
}));
vi.mock("@/components/ai-elements/code-block.js", () => ({ CodeBlock: () => null }));

let root: Root;
const render = () => act(() => root.render(<BuddySettingsSection onManageProviders={vi.fn()} />));
const control = (id: string) =>
  document.querySelector<HTMLButtonElement>(`[data-testid="buddy-hindsight-${id}"]`);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  settings = { buddyRetrieval: { hindsight: { providerId: "lan", bankId: "travel" } } };
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("Buddy memory settings", () => {
  it.each([
    ["notFound", /Hindsight.*ID/],
    ["format", /Hindsight/],
    ["tls", /证书/],
    ["network", /网络|连接/],
    ["busy", /繁忙/],
    ["invalid", /ID/],
    ["redirect", /重定向/],
  ])("explains a %s error on the selected Hindsight service", async (reason, message) => {
    probe.mockResolvedValueOnce(reason);
    render();
    expect(document.body.textContent).toContain("只读");
    await act(async () => control("test")!.click());
    expect(probe).toHaveBeenCalledWith({
      kind: "hindsight",
      providerId: "lan",
      targetId: "travel",
    });
    expect(control("result")!.textContent).toMatch(message);
    expect(document.body.textContent).not.toContain("should-not-appear");
    expect(update).not.toHaveBeenCalled();
  });

  it("does not reuse a response after the selected provider has changed", async () => {
    const response = Promise.withResolvers<string>();
    probe.mockReturnValueOnce(response.promise);
    render();
    act(() => control("test")!.click());
    expect(control("test")!.disabled).toBe(true);
    revision++;
    render();
    await act(async () => response.resolve("ok"));
    expect(control("result")).toBeNull();
    expect(control("test")!.disabled).toBe(false);
  });
});

describe("Built-in Hindsight", () => {
  const embedding = { providerId: "lan", modelId: "vector" };
  const rerank = { providerId: "lan", modelId: "rerank" };
  it("waits for the vector model without requesting a service URL or starting a server", () => {
    settings = {};
    render();
    expect(control("mode")!.textContent).toContain("本机内嵌");
    expect(control("needs-embedding")!.textContent).toContain("向量模型");
    expect(control("test")).toBeNull();
    expect(control("provider")).toBeNull();
    expect(control("target")).toBeNull();
    expect(probe).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
  it("uses only saved references for a local test and invalidates stale results", async () => {
    settings = { buddyRetrieval: { localHindsight: true, embedding, rerank } };
    probe.mockResolvedValueOnce("ok");
    render();
    expect(probe).not.toHaveBeenCalled();
    await act(async () => control("test")!.click());
    expect(probe).toHaveBeenCalledWith({
      kind: "localHindsight",
      providerId: "local",
      targetId: "buddy",
      embedding,
      rerank,
    });
    expect(control("result")!.textContent).toMatch(/本机.*可用/);
    settings = { buddyRetrieval: { localHindsight: true, embedding }, buddyMemoryEnabled: false };
    render();
    expect(control("result")).toBeNull();
    expect(control("test")!.disabled).toBe(true);
  });
  it("keeps earlier index-only services from receiving case contents by default", () => {
    settings = { buddyRetrieval: { embedding } };
    render();
    expect(control("mode")!.textContent).toContain("仅索引检索");
    expect(control("test")).toBeNull();
    expect(probe).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
  it("preserves explicit files-only settings without starting local Hindsight", () => {
    settings = { buddyRetrieval: { localHindsight: false, embedding } };
    render();
    expect(control("mode")!.textContent).toContain("仅本地文件");
    expect(control("target")).toBeNull();
    expect(control("test")).toBeNull();
    expect(probe).not.toHaveBeenCalled();
  });
});

const choose = async (label: string, trigger = control("mode")!) => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  try {
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
      (item) => item.textContent === label,
    );
    expect(option).toBeDefined();
    await act(async () => {
      option!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
  } finally {
    HTMLElement.prototype.scrollIntoView = scroll;
  }
};

describe("Buddy 思考强度", () => {
  const level = () =>
    document.querySelector<HTMLButtonElement>('[data-testid="buddy-reasoning-level"]')!;
  it("跟随首选模型时支持改档、原样显示自定义档位并允许恢复默认", async () => {
    render();
    expect(level().textContent).toContain("低");
    const initial = level().textContent!;
    await choose("自定义", level());
    expect(update).toHaveBeenCalledWith({ buddyReasoningLevel: "自定义" });
    settings = { ...settings, buddyReasoningLevel: "自定义" };
    render();
    expect(level().textContent).toBe("自定义");
    await choose(initial, level());
    expect(update).toHaveBeenLastCalledWith({ buddyReasoningLevel: null });
  });
  it("切换对话模型同时清除档位，单档模型不允许选无效值", async () => {
    settings = { buddyReasoningLevel: "low" };
    render();
    const trigger = document.querySelector<HTMLButtonElement>('[data-testid="buddy-chat-model"]')!;
    await choose("Example / fixed", trigger);
    const buddyModel = { providerId: "lan", modelId: "fixed" };
    expect(update).toHaveBeenCalledWith({ buddyModel, buddyReasoningLevel: null });
    settings = { buddyModel };
    render();
    expect(level().disabled).toBe(true);
    expect(level().textContent).toContain("关闭");
  });
  it("支持从失效档位恢复默认，直接保存其他可用档位失败时保留原设置", async () => {
    settings = { buddyReasoningLevel: "removed" };
    render();
    await choose("恢复默认", level());
    expect(update).toHaveBeenLastCalledWith({ buddyReasoningLevel: null });
    settings = { buddyReasoningLevel: "low" };
    render();
    update.mockRejectedValueOnce(new Error("test failed save"));
    await choose("高", level());
    expect(update).toHaveBeenLastCalledWith({ buddyReasoningLevel: "high" });
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(level().textContent).toBe("低");
  });
  it("目录删除旧档位时显示模型默认值，失效供应商不展示其他模型能力", () => {
    settings = {
      buddyModel: { providerId: "lan", modelId: "chat" },
      buddyReasoningLevel: "removed",
    };
    render();
    expect(level().textContent).toContain("高");
    expect(document.body.textContent).toContain("已不支持");
    settings = { buddyModel: { providerId: "removed", modelId: "chat" } };
    render();
    expect(level().disabled).toBe(true);
    expect(level().textContent).not.toContain("低");
    expect(update).not.toHaveBeenCalled();
  });
});

describe("Hindsight mode changes", () => {
  it.each([
    ["本机内嵌", true],
    ["仅本地文件", false],
  ] as const)(
    "switches external mode to %s without losing model references",
    async (mode, enabled) => {
      const embedding = { providerId: "lan", modelId: "vector" };
      settings = {
        buddyRetrieval: { embedding, hindsight: { providerId: "lan", bankId: "travel" } },
      };
      render();
      await choose(mode);
      expect(control("provider")).toBeNull();
      expect(control("target")).toBeNull();
      expect(update).not.toHaveBeenCalled();
      await act(async () => control("save")!.click());
      expect(update).toHaveBeenCalledWith({
        buddyRetrieval: { embedding, localHindsight: enabled },
      });
    },
  );
});
