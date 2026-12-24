import { fileURLToPath } from "node:url";
import { SUPPORTED_LOCALES, type Locale } from "@aibuddy/shared";
import {
  TID_SETTINGS_BACK_BUTTON,
  TID_SETTINGS_LOCALE_SELECT_ITEM,
  TID_SETTINGS_LOCALE_SELECT_TRIGGER,
  TID_SETTINGS_PAGE,
  TID_SETTINGS_SECTION_NAV,
  TID_TASK_SETTINGS_BUTTON,
  testId,
} from "@aibuddy/shared/test-ids";
import {
  DEFAULT_WORKSPACE,
  clearAppData,
  clickTestIdByDom,
  clickTestIdByWebDriver,
  quitElectronAppGracefully,
  readSettings,
  seedSettings,
  waitForDefaultWorkspaceReady,
  waitForWorkspaceApp,
} from "#e2e/helpers/desktop-app";
import { writeE2EJsonFileAtomically } from "#e2e/helpers/e2e-atomic-json-file";
import {
  snapshotLocalHelpConfig,
  startHelpConfigFixture,
} from "#e2e/helpers/help-client-config-fixture";
import { openFaultInjectedHostWindow } from "#e2e/helpers/subagent-host-window";

type HelpServer = Awaited<ReturnType<typeof startHelpConfigFixture>>;
const localLinks = {
  "zh-CN": "https://docs.example.internal/zh",
  "en-US": "https://docs.example.internal/en",
};

const HELP_MENU_TRIGGER = 'button[data-testid="workspace-help-menu-trigger"]';
// 选用不同于默认中文的持久化语言，核对重启和旧格式迁移。
const PERSISTED: Locale = "en-US";
const SWITCHED: Locale = "zh-CN";
// 中英以外的语言没有专属社群渠道，统一走英文渠道；逐个验证真实界面语言与打开的本地配置。
const NON_ZH_EN_LOCALES = SUPPORTED_LOCALES.filter(
  (locale) => locale !== "zh-CN" && locale !== "en-US",
);
const HOST_PRELOAD = fileURLToPath(
  new URL("../../helpers/subagent-host-faults.cjs", import.meta.url),
);

/**
 * setting.json 落盘格式：旧字段 locale/localePreference 只写 v3.17.x 等旧版本认识的中英值
 * （否则降级后旧版本 schema 校验失败会重置全部设置），真实语言写 uiLocale/uiLocalePreference。
 */
async function expectPersistedLocale(locale: Locale) {
  const legacy = locale === "zh-CN" ? "zh-CN" : "en-US";
  const expected = {
    locale: legacy,
    localePreference: legacy,
    uiLocale: locale,
    uiLocalePreference: locale,
  };
  let last: Record<string, unknown> = {};
  await browser
    .waitUntil(
      async () => {
        const raw: Record<string, unknown> = await readSettings();
        last = {
          locale: raw.locale,
          localePreference: raw.localePreference,
          uiLocale: raw.uiLocale,
          uiLocalePreference: raw.uiLocalePreference,
        };
        return JSON.stringify(last) === JSON.stringify(expected);
      },
      { timeout: 15000, interval: 300 },
    )
    .catch(() => undefined);
  expect(last).toEqual(expected);
}

describe("内网帮助随界面语言切换，不发送 client/configs", () => {
  let external: Awaited<ReturnType<typeof browser.electron.mock>>;
  const servers: HelpServer[] = [];

  let local: Awaited<ReturnType<typeof snapshotLocalHelpConfig>>;
  before(async () => {
    local = await snapshotLocalHelpConfig();
    await writeE2EJsonFileAtomically(local.path, { community_urls: localLinks });
  });

  async function mockExternal() {
    external = await browser.electron.mock("shell", "openExternal");
    await external.mockResolvedValue(undefined);
  }
  afterEach(async () => {
    await browser.keys("Escape");
    await browser.electron.restoreAllMocks();
  });
  after(async () => {
    await local?.restore();
    for (const server of servers) await server.close();
    await clearAppData();
    for (const server of servers) expect(server.requests).toHaveLength(0);
  });

  async function startServer() {
    const server = await startHelpConfigFixture({
      community_urls: {
        "zh-CN": "https://example.com/E2E_CLIENT_LANGUAGE_ZH",
        "en-US": "https://example.com/E2E_CLIENT_LANGUAGE_EN",
      },
    });
    servers.push(server);
    return server;
  }

  async function expectOfflineHelp(server: HelpServer, locale: Locale) {
    await browser.waitUntil(
      async () => (await browser.execute(() => document.documentElement.lang)) === locale,
      { timeout: 15000, timeoutMsg: `帮助入口语言未切为 ${locale}` },
    );
    await $(HELP_MENU_TRIGGER).click();
    await $('[role="menu"]').waitForDisplayed();
    await $('[role="menuitem"][aria-busy="true"]').waitForExist({ reverse: true });
    await browser.keys("Escape");
    await $('[role="menu"]').waitForDisplayed({ reverse: true });
    expect(server.requests).toHaveLength(0);
  }

  async function expectLocalCommunity(server: HelpServer, locale: Locale) {
    await external.update();
    const callsBefore = external.mock.calls.length;
    await browser.execute(async () => {
      await (
        window as unknown as { aibuddy: { executeDesktopCommand(command: string): Promise<void> } }
      ).aibuddy.executeDesktopCommand("openCommunity");
    });
    await browser.waitUntil(
      async () => {
        await external.update();
        return external.mock.calls.length > callsBefore;
      },
      { timeout: 15000, timeoutMsg: "未打开当前语言对应的本地配置地址" },
    );
    expect(external.mock.calls[callsBefore]?.[0]).toBe(
      localLinks[locale === "zh-CN" ? "zh-CN" : "en-US"],
    );
    expect(server.requests).toHaveLength(0);
  }

  async function selectLocaleInSettings(locale: Locale) {
    await clickTestIdByDom(TID_TASK_SETTINGS_BUTTON, {
      timeout: 15000,
      timeoutMsg: "没有找到设置入口按钮",
    });
    await $(`[data-testid="${TID_SETTINGS_PAGE}"]`).waitForDisplayed({ timeout: 15000 });
    await clickTestIdByDom(testId(TID_SETTINGS_SECTION_NAV, "general"), {
      timeout: 15000,
      timeoutMsg: "设置页没有出现通用分区入口",
    });
    await clickTestIdByWebDriver(TID_SETTINGS_LOCALE_SELECT_TRIGGER, {
      timeout: 15000,
      timeoutMsg: "界面语言下拉触发器没有出现",
    });
    await clickTestIdByDom(testId(TID_SETTINGS_LOCALE_SELECT_ITEM, locale), {
      timeout: 15000,
      timeoutMsg: `界面语言下拉项没有出现: ${locale}`,
    });
    await clickTestIdByDom(TID_SETTINGS_BACK_BUTTON, {
      timeout: 15000,
      timeoutMsg: "设置页没有返回按钮",
    });
  }

  it("CLH-01: 重启后界面和主进程使用持久化语言，均不请求远端配置", async function () {
    this.timeout(120000);
    await waitForDefaultWorkspaceReady(30000);
    const server = await startServer();
    await quitElectronAppGracefully();
    await seedSettings({
      locale: PERSISTED,
      localePreference: PERSISTED,
      aibuddyEndpointOrigin: server.origin,
      lastWorkspaceSession: [
        { kind: "local", workspacePath: DEFAULT_WORKSPACE, workspacePurpose: "project" },
      ],
      lastActiveTabIndex: 0,
    });
    await browser.reloadSession();
    await waitForDefaultWorkspaceReady(30000);
    await waitForWorkspaceApp(DEFAULT_WORKSPACE, 30000);
    await mockExternal();

    await expectOfflineHelp(server, PERSISTED);
    await expectLocalCommunity(server, PERSISTED);
  });

  it("CLH-02: 语言写入失败时，切换仍实时到达 Main 与两个窗口的界面", async function () {
    this.timeout(150000);
    await mockExternal();
    const firstHandle = await browser.getWindowHandle();
    // 只让第二个窗口的 Host 写 setting.json 失败；语言由该窗口的设置页切换，持久化必然失败。
    const second = await openFaultInjectedHostWindow(HOST_PRELOAD, {
      AIBUDDY_E2E_FS_FAULTS: JSON.stringify([
        {
          id: "client-language-settings-write",
          code: "EACCES",
          operations: ["writeFile"],
          pathEndsWith: "setting.json",
          // 默认只故障一次，会被启动写入消耗；本例要求该 Host 全程无法持久化。
          maxMatches: 0,
        },
      ]),
    });
    try {
      await waitForWorkspaceApp(DEFAULT_WORKSPACE, 30000);
      await selectLocaleInSettings(SWITCHED);
      // 写入失败不回滚界面语言；以帮助按钮文案确认 UI 已切到中文。
      await expect($(HELP_MENU_TRIGGER)).toHaveAttribute("aria-label", "帮助");

      const server = await startServer();
      await seedSettings({ aibuddyEndpointOrigin: server.origin });
      await expectOfflineHelp(server, SWITCHED);
      await browser.switchToWindow(firstHandle);
      await expectOfflineHelp(server, SWITCHED);
      await expectLocalCommunity(server, SWITCHED);
      // 磁盘仍是旧语言，证明本地链接根据实时界面语言解析。
      expect((await readSettings()).locale).toBe(PERSISTED);
    } finally {
      await browser.electron.execute(
        (electron, id) => electron.BrowserWindow.fromId(id)?.destroy(),
        second.windowId,
      );
      await browser.switchToWindow(firstHandle);
    }
  });

  it("CLH-03: 切到中英以外的每种界面语言后，保留真实 BCP-47 语言并使用本地英文渠道", async function () {
    this.timeout(480000);
    await mockExternal();
    await waitForWorkspaceApp(DEFAULT_WORKSPACE, 30000);
    for (const locale of NON_ZH_EN_LOCALES) {
      await selectLocaleInSettings(locale);
      // 降级兼容（docs/i18n/ui-locales.md）：旧字段只存中英，真实选择在 uiLocale 新字段。
      await expectPersistedLocale(locale);
      const server = await startServer();
      await seedSettings({ aibuddyEndpointOrigin: server.origin });
      await expectOfflineHelp(server, locale);
      await expectLocalCommunity(server, locale);
    }
  });
  async function restartWithSeed(seed: Record<string, unknown>) {
    await waitForDefaultWorkspaceReady(30000);
    const server = await startServer();
    // 渲染进程的 localStorage 偏好优先于 setting.json，且跨重启保留；清掉上一个用例（CLH-03 最后切到
    // 的语言）的残留，本例只验证 setting.json 的读取。
    await browser.execute(() => localStorage.removeItem("aibuddy-locale-preference"));
    await quitElectronAppGracefully();
    await seedSettings({
      ...seed,
      aibuddyEndpointOrigin: server.origin,
      lastWorkspaceSession: [
        { kind: "local", workspacePath: DEFAULT_WORKSPACE, workspacePurpose: "project" },
      ],
      lastActiveTabIndex: 0,
    } as Parameters<typeof seedSettings>[0]);
    await browser.reloadSession();
    await waitForDefaultWorkspaceReady(30000);
    await waitForWorkspaceApp(DEFAULT_WORKSPACE, 30000);
    await mockExternal();
    expect(server.requests).toHaveLength(0);
    return server;
  }

  it("CLH-04: 新格式（旧字段降级为 en-US、uiLocale=ja-JP）冷启动后保留 ja-JP", async function () {
    this.timeout(120000);
    // Main 冷启动同步读 setting.json 必须新字段优先；读到旧字段会把界面退化成 en-US。
    const server = await restartWithSeed({
      locale: "en-US",
      localePreference: "en-US",
      uiLocale: "ja-JP",
      uiLocalePreference: "ja-JP",
    });
    await expectOfflineHelp(server, "ja-JP");
    await expectLocalCommunity(server, "ja-JP");
    await expectPersistedLocale("ja-JP");
  });

  it("CLH-05: 旧字段直接存 ja-JP（开发期内部版本写入）仍识别，并迁移成降级格式", async function () {
    this.timeout(120000);
    const server = await restartWithSeed({ locale: "ja-JP", localePreference: "ja-JP" });
    await expectOfflineHelp(server, "ja-JP");
    await expectLocalCommunity(server, "ja-JP");
    // 读到旧版本不认识的旧字段值会立即迁移落盘，避免之后降级时旧版本重置整份设置。
    await expectPersistedLocale("ja-JP");
  });
});
