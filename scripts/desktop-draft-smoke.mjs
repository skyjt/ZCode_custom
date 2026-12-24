// 用全新用户目录检查打包后的桌面新任务入口，不接入模型或读取真实项目。
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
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
  await writeFile(
    join(dir, "setting.json"),
    JSON.stringify({ uiLocale: locale, uiLocalePreference: locale }),
  );
  app = await _electron.launch({
    executablePath,
    args: ["--no-sandbox", "--disable-gpu", "--lang=" + locale],
    cwd: home,
    env: {
      ...process.env,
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
  const copy = page.locator("button[data-copy-uos-mcp]");
  await copy.waitFor({ timeout: 4000 });
  if (screenshots) await page.screenshot({ path: join(screenshots, "uos-" + locale + ".png") });
  await copy.click();
  // Renderer clipboard writes complete asynchronously on X11.
  let clipboard = "";
  for (let attempt = 0; attempt < 40 && !clipboard; attempt++) {
    await page.waitForTimeout(50);
    clipboard = await app.evaluate(({ clipboard }) => clipboard.readText());
  }
  assert(clipboard, "Clipboard empty after clicking Copy MCP configuration");
  const config = JSON.parse(clipboard).mcpServers.uos_desktop;
  assert.equal(config.command, "/usr/bin/python3");
  assert.equal(config.args.at(-1), "/opt/AIbuddy/resources/uos-desktop/server.py");
  console.log("PASS", locale, "MCP configuration copied");
} finally {
  await app?.close();
  await rm(home, { recursive: true, force: true });
}
