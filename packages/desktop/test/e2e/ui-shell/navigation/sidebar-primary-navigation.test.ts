import { join } from "node:path";
import { TID_AUTOMATIONS_OPEN, TID_TASK_NEW_BUTTON } from "@aibuddy/shared/test-ids";
import { prepareV4ConversationE2E } from "#e2e/helpers/v4-conversation";

describe("桌面侧栏主导航", () => {
  before(async () => {
    await prepareV4ConversationE2E({ skipProvider: true });
  });

  it("SNAV01：桌面首行提供 Buddy 和自动化，保留手动新会话和插件市场", async () => {
    for (const theme of ["zai-light", "zai-dark"]) {
      for (const locale of ["zh-CN", "en-US"]) {
        await browser.execute(
          (theme, locale) => {
            const actions = (
              window as typeof window & {
                __testActions?: {
                  setTheme(value: string): void;
                  setLocale(value: string): void;
                };
              }
            ).__testActions;
            if (!actions) throw new Error("缺少界面测试入口");
            actions.setTheme(theme);
            actions.setLocale(locale);
          },
          theme,
          locale,
        );
        const navigation = $('[data-testid="sidebar-primary-navigation"]');
        await navigation.waitForDisplayed();
        const automation = navigation.$(`[data-testid="${TID_AUTOMATIONS_OPEN}"]`);
        const buddy = navigation.$('[data-testid="buddy-open"]');
        await buddy.waitForDisplayed();
        await buddy.$("svg.lucide-bot").waitForDisplayed();
        expect(await navigation.$$("button").length).toBe(2);
        const plugins = $('[data-testid="plugin-store-sidebar-open"]');
        await automation.waitForDisplayed();
        await plugins.waitForDisplayed();
        const create = $(`[data-testid="${TID_TASK_NEW_BUTTON}"]`);
        await create.waitForDisplayed();
        expect(await create.getTagName()).toBe("button");
        expect(await create.getAttribute("type")).toBe("button");
        expect(await create.isEnabled()).toBe(true);
        expect(
          await browser.execute((id) => {
            const button = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
            button.focus();
            return (
              document.activeElement === button && button.scrollWidth <= button.clientWidth + 1
            );
          }, TID_TASK_NEW_BUTTON),
        ).toBe(true);
        await automation.click();
        await browser.waitUntil(
          async () => (await automation.getAttribute("aria-pressed")) === "true",
        );
        const background = $('[data-testid="buddy-background"]');
        const scheduled = $('[data-testid="buddy-scheduled"]');
        await background.waitForDisplayed();
        expect(await background.getAttribute("aria-pressed")).toBe("true");
        await scheduled.click();
        expect(await scheduled.getAttribute("aria-pressed")).toBe("true");
        await background.click();
        expect(await background.getAttribute("aria-pressed")).toBe("true");
        await plugins.click();
        await browser.waitUntil(
          async () => (await plugins.getAttribute("aria-pressed")) === "true",
        );
        expect(await automation.getAttribute("aria-pressed")).toBe("false");
        await browser.saveScreenshot(
          join(process.env.AIBUDDY_E2E_ARTIFACT_DIR!, `sidebar-navigation-${theme}-${locale}.png`),
        );
      }
    }
  });
});
