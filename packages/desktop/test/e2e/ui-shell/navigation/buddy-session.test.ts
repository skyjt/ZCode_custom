import {
  TID_AUTOMATIONS_OPEN,
  TID_CHAT_ATTACHMENT_BUTTON,
  TID_CHAT_MODE_SELECT_TRIGGER,
  TID_CHAT_MODEL_SELECT_TRIGGER,
  TID_CHAT_THOUGHT_LEVEL_SELECT_TRIGGER,
  TID_V4_COMPOSER_SEND,
  TID_V4_COMPOSER_CUA_ENTRY,
  TID_V4_PANE_WORKSPACE_BADGE,
  TID_WORKSPACE_HEADER,
  TID_WORKSPACE_PATH,
  TID_WORKSPACE_MORE_BUTTON,
  TID_TERMINAL_TOGGLE,
} from "@aibuddy/shared/test-ids";
import { prepareV4ConversationE2E } from "#e2e/helpers/v4-conversation";

describe("Buddy 主对话", () => {
  before(async () => {
    await prepareV4ConversationE2E();
  });
  it("从自动化回到同一个可写的 Buddy 主会话", async () => {
    const open = $('[data-testid="buddy-open"]');
    await open.waitForDisplayed();
    await open.click();
    const main = $('[data-session-id^="sess_buddy_main_"]');
    await main.waitForDisplayed({ timeout: 30000 });
    const id = await main.getAttribute("data-session-id");
    await main.$('[contenteditable="true"]').waitForDisplayed();
    expect(await main.$("[data-composer-action-menu]").isExisting()).toBe(false);
    const header = $(`[data-testid="${TID_WORKSPACE_HEADER}"]`);
    await header.$('[data-testid="buddy-open-settings"]').waitForDisplayed();
    for (const control of [TID_WORKSPACE_PATH, TID_WORKSPACE_MORE_BUTTON, TID_TERMINAL_TOGGLE]) {
      expect(await header.$(`[data-testid="${control}"]`).isExisting()).toBe(false);
    }
    for (const control of [TID_CHAT_ATTACHMENT_BUTTON, TID_V4_COMPOSER_SEND]) {
      await main.$(`[data-testid="${control}"]`).waitForDisplayed();
    }
    for (const control of [
      TID_CHAT_MODE_SELECT_TRIGGER,
      TID_CHAT_MODEL_SELECT_TRIGGER,
      TID_CHAT_THOUGHT_LEVEL_SELECT_TRIGGER,
      TID_V4_COMPOSER_CUA_ENTRY,
      TID_V4_PANE_WORKSPACE_BADGE,
    ]) {
      expect(await main.$(`[data-testid="${control}"]`).isExisting()).toBe(false);
    }
    await $(`[data-testid="${TID_AUTOMATIONS_OPEN}"]`).click();
    await $('[data-testid="buddy-background"]').waitForDisplayed();
    await open.click();
    await main.waitForDisplayed();
    expect(await main.getAttribute("data-session-id")).toBe(id);
    await main.$('[contenteditable="true"]').waitForDisplayed();
  });
});
