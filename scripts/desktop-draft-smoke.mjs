// 用全新用户目录检查打包后的桌面新任务入口，不接入模型或读取真实项目。
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { _electron } from "playwright-core";

const executablePath = resolve(process.argv[2]);
const home = await mkdtemp(join(tmpdir(), "aibuddy-draft-"));
const dir = join(home, ".aibuddy", "v2");
const locale = process.argv[3] ?? "zh-CN";
const screenshots = process.argv[4];
let app;
try {
  await mkdir(dir, { recursive: true });
  const project = join(home, "Local Project");
  const configPath = join(project, ".aibuddy", "config.json");
  await mkdir(project);
  await writeFile(
    join(dir, "setting.json"),
    JSON.stringify({
      uiLocale: locale,
      uiLocalePreference: locale,
      recentProjects: [project],
      lastWorkspaceSession: [
        { kind: "local", workspacePath: project, workspacePurpose: "project" },
      ],
      lastActiveTabIndex: 0,
    }),
  );
  app = await _electron.launch({
    executablePath,
    args: ["--no-sandbox", "--disable-gpu", "--lang=" + locale],
    cwd: home,
    env: {
      ...process.env,
      // xvfb-run 只设置 DISPLAY，隔离的 X11 测试会话还需明确桌面类型。
      XDG_SESSION_TYPE: process.env.XDG_SESSION_TYPE ?? "x11",
      HOME: home,
      USERPROFILE: home,
      AIBUDDY_DATA_BASE_DIR: home,
      AIBUDDY_DESKTOP_HOME_DIR: home,
      AIBUDDY_DESKTOP_USER_DATA_DIR: join(home, "profile"),
      AIBUDDY_DESKTOP_SESSION_DATA_DIR: join(home, "session"),
      AIBUDDY_DISABLE_FIXED_REMOTE_DEBUGGING_PORT: "1",
    },
  });
  const page = await app.firstWindow();
  const input = page.locator('[contenteditable="true"]:visible').first();
  await input.waitFor();
  const banner = page.locator("[data-error-code]:visible").first();
  await banner.waitFor({ timeout: 15000 });
  const buttons = page.locator("button[data-draft-template]:visible");
  for (const [width, height, dark] of [
    [1200, 800, false],
    [976, 668, true],
  ]) {
    await app.evaluate(
      ({ BrowserWindow, nativeTheme }, { width, height, dark }) => {
        nativeTheme.themeSource = dark ? "dark" : "light";
        BrowserWindow.getAllWindows()
          .find((w) => w.isVisible())
          .setSize(width, height);
      },
      { width, height, dark },
    );
    await page.evaluate(
      (dark) => localStorage.setItem("aibuddy-theme", dark ? "zai-dark" : "zai-light"),
      dark,
    );
    await page.reload();
    await banner.waitFor({ timeout: 15000 });
    await page.waitForFunction(
      (dark) =>
        document.documentElement.classList.contains(dark ? "theme-zai-dark" : "theme-zai-light"),
      dark,
      { timeout: 5000 },
    );
    await page.waitForTimeout(500);
    if (screenshots)
      await page.screenshot({ path: join(screenshots, "draft-" + locale + "-" + width + ".png") });
    assert.equal(await buttons.count(), 4);
    assert.equal(
      await banner.evaluate((b) =>
        [b, ...b.querySelectorAll("div")].every((el) => el.scrollWidth <= el.clientWidth + 1),
      ),
      true,
    );
    assert.equal(
      await buttons.evaluateAll((bs) =>
        bs.every(
          (b) =>
            b.getBoundingClientRect().bottom <= innerHeight &&
            b.getBoundingClientRect().right <= innerWidth &&
            b.scrollWidth <= b.clientWidth + 1,
        ),
      ),
      true,
    );
  }
  // 最近项目仅用于启动预热，草稿仍可能处于全局范围。先明确选择隔离的测试项目。
  const projectButton = page.getByTestId("composer-workspace-trigger").first();
  if (!(await projectButton.innerText()).includes("Local Project")) {
    await projectButton.click();
    await page
      .getByTestId("composer-project-menu")
      .locator('[data-project-name="Local Project"]')
      .click();
    await page
      .getByTestId("composer-workspace-trigger")
      .filter({ hasText: "Local Project" })
      .first()
      .waitFor();
    await banner.waitFor();
  }
  await input.click();
  await page.keyboard.insertText("保留这行草稿");
  for (let i = 0; i < 4; i++) {
    const button = buttons.nth(i);
    const previous = await input.innerText();
    if (i % 2) {
      await button.focus();
      await page.keyboard.press("Enter");
    } else await button.click();
    await page.waitForFunction(
      (old) => document.querySelector('[contenteditable="true"]').innerText.length > old.length,
      previous,
      { timeout: 3000 },
    );
    assert((await input.innerText()).startsWith(previous));
    assert.equal(await input.evaluate((el) => el.contains(document.activeElement)), true);
  }
  assert.equal(await buttons.count(), 4);
  console.log("PASS", locale, "templates append to draft, no automatic send");
  await banner.getByRole("button").first().click();
  const nav = page.locator('[data-settings-section-nav="computerUse"]');
  await nav.click({ timeout: 12000 });
  const vision = page.locator("[data-uos-vision-switch]");
  const controls = page.locator("button[data-copy-uos-mcp]");
  await vision.waitFor({ timeout: 12000 });
  const full = page.locator("[data-uos-full-access]");
  const fullState = (checked) =>
    page
      .locator('[data-uos-full-access][aria-checked="' + checked + '"]:enabled')
      .waitFor({ timeout: 25000 });
  const legacy = page.locator("summary[data-uos-controls]");
  await legacy.waitFor({ timeout: 4000 });
  assert(await controls.isHidden(), "Manual setup should be collapsed by default");
  assert((await page.locator("body").innerText()).includes("Cua Driver"));
  const warning = page.locator("#uos-vision-privacy");
  assert(await warning.isVisible());
  const privacy = (await warning.innerText()).trim();
  assert(privacy.includes("15"));
  if (locale === "zh-CN") {
    assert(privacy.includes("允许本次任务"));
    assert(privacy.includes("剪贴板"));
  }
  assert.equal(await vision.getAttribute("aria-describedby"), "uos-vision-privacy");
  const state = (enabled) =>
    page
      .locator('[data-uos-vision-switch][aria-checked="' + enabled + '"]:enabled')
      .waitFor({ timeout: 25000 });
  await state(false);
  await full.waitFor({ timeout: 4000 });
  assert(await full.isDisabled());
  assert.equal(await full.getAttribute("aria-checked"), "false");
  assert((await page.locator("body").innerText()).includes(project), "Wrong project in settings");
  assert(
    await vision.evaluate(
      (b) =>
        b.getBoundingClientRect().right <= innerWidth &&
        b.getBoundingClientRect().bottom <= innerHeight,
    ),
  );
  if (screenshots) await page.screenshot({ path: join(screenshots, "uos-" + locale + ".png") });
  const script = "/opt/AIbuddy/resources/uos-desktop/server.py";
  const readProject = async () => JSON.parse(await readFile(configPath, "utf8"));
  const readVision = async () => (await readProject()).mcp.servers.uos_vision;
  const trust = page.locator('[data-confirm-intent="workspace-mcp-trust"]');
  await vision.click();
  await trust.waitFor({ timeout: 30000 });
  assert((await trust.innerText()).includes("uos_vision"));
  assert((await trust.innerText()).includes(privacy));
  assert.deepEqual(await readVision(), {
    type: "stdio",
    command: "/usr/bin/python3",
    args: ["-I", "-B", "-S", script, "--vision"],
    protocolVersion: "legacy",
    isolation: "session",
    alwaysLoad: false,
    timeoutMs: 55000,
    enabled: false,
  });
  await page.keyboard.press("Escape");
  await state(false);
  assert.equal((await readVision()).enabled, false);
  await vision.click();
  await trust.getByTestId("confirm-dialog-confirm").click({ timeout: 30000 });
  await state(true);
  assert.notEqual((await readVision()).enabled, false);
  await fullState(false);
  const initialProject = await readProject();
  const warningDialog = page.locator('[data-confirm-intent="uos-full-access"]');
  const enableFullAccess = async () => {
    await full.click();
    await warningDialog.waitFor();
    assert((await warningDialog.innerText()).includes(project));
    await warningDialog.getByTestId("confirm-dialog-confirm").click();
    await fullState(true);
  };
  await full.click();
  await warningDialog.waitFor();
  if (screenshots)
    await page.screenshot({ path: join(screenshots, "uos-full-confirm-" + locale + ".png") });
  if (locale === "zh-CN") {
    const text = await warningDialog.innerText();
    for (const phrase of ["所有任务", "整屏截图", "鼠标", "键盘", "剪贴板"])
      assert(text.includes(phrase));
  }
  await page.keyboard.press("Escape");
  await fullState(false);
  await enableFullAccess();
  assert.deepEqual(await readProject(), initialProject);
  assert.notEqual((await warning.innerText()).trim(), privacy);
  if (screenshots)
    await page.screenshot({ path: join(screenshots, "uos-full-" + locale + ".png") });
  await page.locator('[data-settings-section-nav="general"]').click();
  await full.waitFor({ state: "hidden" });
  await nav.click();
  await fullState(true);
  await full.click();
  await fullState(false);
  assert.equal((await warning.innerText()).trim(), privacy);
  await enableFullAccess();
  await vision.click();
  await state(false);
  assert.equal((await readVision()).enabled, false);
  await vision.focus();
  await page.keyboard.press("Space");
  await state(true);
  await fullState(false);
  console.log("PASS", locale, "full access cancel, grant, reopen, revoke and disable cleanup");
  await vision.click();
  await state(false);
  console.log("PASS", locale, "project-only vision setup, cancel, trust, disable and re-enable");
  // 仅修改独立临时项目，模拟用户从外部手动调整声明。
  const custom = await readProject();
  custom.mcp.servers.uos_vision.env = { TEST_CUSTOM_SETTING: "keep" };
  await writeFile(configPath, JSON.stringify(custom));
  await vision.click();
  await page.locator("[data-uos-vision-conflict]").waitFor();
  assert.deepEqual(await readProject(), custom);
  assert((await full.isHidden()) || (await full.isDisabled()));
  await legacy.focus();
  await page.keyboard.press("Enter");
  await controls.waitFor({ timeout: 4000 });
  await controls.click();
  let clipboard = "";
  for (let i = 0; i < 40; i++) {
    clipboard = await app.evaluate(({ clipboard }) => clipboard.readText());
    if (clipboard.includes('"uos_desktop"')) break;
    await page.waitForTimeout(50);
  }
  assert(clipboard.includes('"uos_desktop"'), "Clipboard did not receive uos_desktop");
  const { mcpServers } = JSON.parse(clipboard);
  assert.deepEqual(Object.keys(mcpServers), ["uos_desktop"]);
  assert.deepEqual(mcpServers.uos_desktop.args, ["-I", "-B", "-S", script]);
  assert.equal(mcpServers.uos_desktop.command, "/usr/bin/python3");
  console.log("PASS", locale, "custom configuration preserved and controls MCP copied");
} catch (error) {
  const page = app?.windows()[0];
  if (page && screenshots)
    await page
      .screenshot({ path: join(screenshots, "uos-failed-" + locale + ".png") })
      .catch(() => {});
  throw error;
} finally {
  await app?.close();
  await rm(home, { recursive: true, force: true });
}
