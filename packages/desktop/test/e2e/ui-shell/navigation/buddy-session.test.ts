import { TID_AUTOMATIONS_OPEN } from "@aibuddy/shared/test-ids";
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
    await $(`[data-testid="${TID_AUTOMATIONS_OPEN}"]`).click();
    await $('[data-testid="buddy-background"]').waitForDisplayed();
    await open.click();
    await main.waitForDisplayed();
    expect(await main.getAttribute("data-session-id")).toBe(id);
    await main.$('[contenteditable="true"]').waitForDisplayed();
  });
});
