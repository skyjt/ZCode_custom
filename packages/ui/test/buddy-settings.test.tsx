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
vi.mock("@/i18n/IntlProvider.js", () => ({
  useAIbuddyIntl: () => ({
    intl: { formatMessage: ({ id }: { id: string }) => zh[id] ?? id },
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

describe("Hindsight mode changes", () => {
  const choose = async (label: string) => {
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
        control("mode")!.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
        );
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
