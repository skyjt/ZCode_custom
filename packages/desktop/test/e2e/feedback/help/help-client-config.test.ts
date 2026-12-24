import type { Locale } from "@aibuddy/shared";
import { writeFile } from "node:fs/promises";
import {
  pinE2ELocale,
  readSettings,
  seedSettings,
  waitForDefaultWorkspaceReady,
} from "#e2e/helpers/desktop-app";
import { writeE2EJsonFileAtomically } from "#e2e/helpers/e2e-atomic-json-file";
import {
  buildHelpBrowserFixture,
  readHelpFixture,
  snapshotLocalHelpConfig,
  startHelpConfigFixture,
} from "#e2e/helpers/help-client-config-fixture";

type DesktopBridge = {
  executeDesktopCommand(command: string): Promise<void>;
  canOpenCommunity(locale: "zh-CN" | "en-US"): Promise<boolean>;
  setApplicationLocale(locale: Locale): Promise<void>;
  getDeviceId(): Promise<string>;
};

async function command(command: string) {
  await browser.execute(async (value) => {
    await (window as unknown as { aibuddy: DesktopBridge }).aibuddy.executeDesktopCommand(value);
  }, command);
}
async function available(locale: "zh-CN" | "en-US") {
  return browser.execute(
    async (value) =>
      (window as unknown as { aibuddy: DesktopBridge }).aibuddy.canOpenCommunity(value),
    locale,
  );
}
async function english() {
  await browser.execute(async () => {
    await (window as unknown as { aibuddy: DesktopBridge }).aibuddy.setApplicationLocale("en-US");
  });
}

describe("内网帮助配置", () => {
  let originalSettings: Awaited<ReturnType<typeof readSettings>>;
  let localPath: string;
  let local: Awaited<ReturnType<typeof snapshotLocalHelpConfig>>;
  let fixture: Awaited<ReturnType<typeof readHelpFixture>>;
  let server: Awaited<ReturnType<typeof startHelpConfigFixture>>;
  let external: Awaited<ReturnType<typeof browser.electron.mock>>;

  before(async () => {
    await waitForDefaultWorkspaceReady(30000);
    originalSettings = await readSettings();
    fixture = await readHelpFixture();
    local = await snapshotLocalHelpConfig();
    localPath = local.path;
    // Main 的 setApplicationLocale 只更新原生菜单，不修改 Renderer 的持久语言。
    // 先为隔离副本设置界面语言再加载，避免中文系统下用英文选择器误报帮助入口缺失。
    await seedSettings({ locale: "en-US", localePreference: "en-US" });
    await browser.refresh();
    await waitForDefaultWorkspaceReady(30000);
    // 实测：refresh 不会重读 setting.json 的 locale，renderer 仍按系统语言渲染。
    // 这里补一次真实 setLocale，否则 Help 按钮的 aria-label 是「帮助」，英文选择器必然失败。
    await pinE2ELocale("en-US");
  });
  beforeEach(async () => {
    await english();
    await writeE2EJsonFileAtomically(localPath, fixture.local);
    external = await browser.electron.mock("shell", "openExternal");
    await external.mockResolvedValue(undefined);
    server = await startHelpConfigFixture(fixture.remote);
    await seedSettings({ aibuddyEndpointOrigin: server.origin });
  });
  afterEach(async () => {
    await browser.keys("Escape");
    await browser.electron.restoreAllMocks();
    await seedSettings({ aibuddyEndpointOrigin: originalSettings.aibuddyEndpointOrigin });
    await server?.close();
    expect(server.requests).toHaveLength(0);
  });
  after(async () => {
    await local?.restore();
    await seedSettings(originalSettings);
    await browser.execute(async (locale) => {
      await (window as unknown as { aibuddy: DesktopBridge }).aibuddy.setApplicationLocale(locale);
    }, originalSettings.locale ?? "en-US");
  });

  async function expectExternal(url: string) {
    await browser.waitUntil(
      async () => {
        try {
          await expect(external).toHaveBeenCalledWith(url);
          return true;
        } catch {
          return false;
        }
      },
      { timeout: 10000, timeoutMsg: `未打开外链 ${url}` },
    );
  }

  it("HC-01: 真实帮助菜单按语言打开本地配置，忽略产品端点", async () => {
    expect(await available("en-US")).toBe(true);
    await $('button[aria-label="Help"]').click();
    await $('//*[@role="menuitem" and contains(.,"User community")]').click();
    await expectExternal(fixture.local.community_urls!["en-US"]!);
    expect(await available("zh-CN")).toBe(true);
    await browser.execute(async () => {
      await (window as unknown as { aibuddy: DesktopBridge }).aibuddy.setApplicationLocale("zh-CN");
    });
    await command("openCommunity");
    await expectExternal(fixture.local.community_urls!["zh-CN"]!);
  });

  it("HC-01-copy-device-mid: 真实帮助菜单复制当前设备 MID", async () => {
    const expected = await browser.execute(async () => {
      return (window as unknown as { aibuddy: DesktopBridge }).aibuddy.getDeviceId();
    });
    await $('button[aria-label="Help"]').click();
    await $('[role="menuitem"]*=Copy device MID').click();
    await browser.waitUntil(
      async () =>
        (await browser.electron.execute((electron) => electron.clipboard.readText())) === expected,
      { timeout: 10_000, timeoutMsg: "系统剪贴板没有收到当前设备 MID" },
    );
  });

  it("HC-02: 仅配置中文时隐藏英文，不使用远端的英文地址", async () => {
    await writeE2EJsonFileAtomically(localPath, {
      community_urls: { "zh-CN": fixture.local.community_urls!["zh-CN"] },
    });
    expect(await available("zh-CN")).toBe(true);
    expect(await available("en-US")).toBe(false);
    await $('button[aria-label="Help"]').click();
    await $('[role="menuitem"]*=Report an issue').waitForDisplayed();
    await expect($('[role="menuitem"]*=User community')).not.toExist();
  });

  it("HC-03: 本地配置决定打开反馈弹窗还是配置的表单", async () => {
    await writeE2EJsonFileAtomically(localPath, {
      ...fixture.local,
      feedback_use_external_form: false,
    });
    await command("openFeedback");
    await $('[role="dialog"]').waitForDisplayed({ timeout: 10000 });
    await expect($('[role="dialog"]')).toHaveText(expect.stringContaining("Submit feedback"));
    if (process.platform === "linux") {
      const overlayTop = await browser.execute(() => {
        const overlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]');
        if (!overlay) throw new Error("反馈弹窗遮罩不存在");
        return overlay.getBoundingClientRect().top;
      });
      expect(overlayTop).toBe(0);
    }
    await expect(external).not.toHaveBeenCalled();
    await browser.keys("Escape");
    await writeE2EJsonFileAtomically(localPath, fixture.local);
    await command("openFeedback");
    await expectExternal(fixture.local.feedback_url!);
  });

  it("HC-04: 缺失或无效配置不访问网络，修复后无需重启", async () => {
    for (const raw of ["{}", "invalid json", '{"community_urls":{}}']) {
      await writeFile(localPath, raw, "utf8");
      expect(await available("en-US")).toBe(false);
      expect(await available("zh-CN")).toBe(false);
    }
    await writeE2EJsonFileAtomically(localPath, fixture.local);
    expect(await available("en-US")).toBe(true);
  });

  it("HC-05: 窄屏 Chromium Web 帮助解析和重载均不请求远端", async () => {
    const webServer = await startHelpConfigFixture(fixture.remote, await buildHelpBrowserFixture());
    const mainHandle = await browser.getWindowHandle();
    const existing = await browser.getWindowHandles();
    const id = await browser.electron.execute(async (electron, url) => {
      const win = new electron.BrowserWindow({
        width: 390,
        height: 844,
        show: false,
        webPreferences: { sandbox: true, nodeIntegration: false },
      });
      await win.loadURL(url);
      return win.id;
    }, webServer.origin);
    try {
      await browser.waitUntil(
        async () => (await browser.getWindowHandles()).length > existing.length,
        { timeout: 10000 },
      );
      const handle = (await browser.getWindowHandles()).find((item) => !existing.includes(item))!;
      await browser.switchToWindow(handle);
      const read = () =>
        browser.execute(async (localConfig) => {
          const help = (
            window as unknown as {
              helpFixture: {
                resolveWebCommunityUrl(
                  locale: string,
                  options: { localConfig: unknown },
                ): Promise<string>;
              };
            }
          ).helpFixture;
          return Promise.all(
            ["zh-CN", "en-US"].map((locale) =>
              help.resolveWebCommunityUrl(locale, { localConfig }),
            ),
          );
        }, fixture.local);
      const expected = [
        fixture.local.community_urls!["zh-CN"],
        fixture.local.community_urls!["en-US"],
      ];
      expect(await read()).toEqual(expected);
      await browser.refresh();
      expect(await read()).toEqual(expected);
      expect(webServer.requests).toHaveLength(0);
    } finally {
      await browser.electron.execute(
        (electron, windowId) => electron.BrowserWindow.fromId(windowId)?.destroy(),
        id,
      );
      await browser.switchToWindow(mainHandle);
      await webServer.close();
    }
  });
});
