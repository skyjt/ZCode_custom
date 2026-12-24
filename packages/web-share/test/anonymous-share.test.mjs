import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";

let server, browser, origin;
before(async () => {
  const root = resolve(import.meta.dirname, "..");
  server = await createServer({
    root,
    configFile: resolve(root, "vite.config.ts"),
    base: "/",
    define: { "import.meta.env.VITE_CONVERSATION_SHARE_PREVIEW_MOCK": '"true"' },
    server: { host: "127.0.0.1", port: 0, hmr: false },
  });
  await server.listen();
  origin = server.resolvedUrls.local[0];
  browser = await chromium.launch(
    process.env.CHROME_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROME_EXECUTABLE_PATH }
      : { channel: "chrome" },
  );
});
after(async () => {
  await browser?.close();
  await server?.close();
});

for (const [path, width, theme] of [
  ["cn/share/", 390, "zai-dark"],
  ["share/", 1280, "zai-light"],
]) {
  test(`分享仅使用匿名权限，不恢复旧帐号或下载上游客户端 ${path} ${width}`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    page.setDefaultTimeout(90000);
    const errors = [];
    const external = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route(
      (url) => /^https?:$/.test(url.protocol) && url.origin !== new URL(origin).origin,
      async (route) => {
        const url = route.request().url();
        external.push(url);
        await route.abort();
      },
    );
    await page.addInitScript((preference) => {
      localStorage.setItem("aibuddy-theme", preference);
      sessionStorage.setItem("aibuddy:share:mock-auth", "owner");
    }, theme);
    try {
      await page.goto(origin + path + "mock-public");
      const open = page
        .locator('a[href="aibuddy://share/import?code=mock-public"]:visible')
        .first();
      await open.waitFor();
      // 只校验深链，浏览器测试不应唤起用户的本机应用。
      assert.equal(await page.locator('a[href*="zcode.z.ai"]').count(), 0);
      assert.doesNotMatch(
        await page.locator("body").innerText(),
        /下载 AIbuddy|Download AIbuddy|ZCode/i,
      );
      await page.locator("[data-share-theme-toggle]").click();
      assert.notEqual(await page.evaluate(() => localStorage.getItem("aibuddy-theme")), theme);
      assert.equal(await page.locator("[data-share-manage-link]").count(), 0);
      for (const code of ["mock-private", "manage", "callback?state=obsolete&code=old"]) {
        await page.goto(origin + path + code);
        await page.locator('a[href="/"]').waitFor();
        assert.doesNotMatch(await page.locator("body").innerText(), /登录|Sign in|Private share/i);
        assert.equal(await page.locator('a[href^="aibuddy://"]').count(), 0);
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
    } finally {
      await page.close();
    }
  });
}
