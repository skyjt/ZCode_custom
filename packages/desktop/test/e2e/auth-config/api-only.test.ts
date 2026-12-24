import assert from "node:assert/strict";
import { TID_LOGIN_TRIGGER, TID_OAUTH_LOGIN_BUTTON } from "@aibuddy/shared/test-ids";
import { dismissOccupationOnboarding } from "#e2e/helpers/occupation-onboarding";

describe("AIbuddy 首次启动", () => {
  it("进入工作区时不要求登录产品账号", async () => {
    await dismissOccupationOnboarding();
    await $('[data-testid="root-startup-loading"]').waitForExist({ reverse: true });
    await $(
      '[data-testid="sidebar"], [data-testid="chat-view"], [data-testid="sidebar-settings"]',
    ).waitForExist();
    for (const id of [TID_LOGIN_TRIGGER, TID_OAUTH_LOGIN_BUTTON]) {
      assert.equal(await $(`[data-testid="${id}"]`).isExisting(), false);
    }
  });
});
