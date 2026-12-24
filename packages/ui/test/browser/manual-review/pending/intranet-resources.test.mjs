import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, preview } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright-core";

const ui = fileURLToPath(new URL("../../../../src", import.meta.url));
const entry = fileURLToPath(new URL("./intranet-resources.fixture.tsx", import.meta.url));
let server, browser, directory;
before(async () => {
  directory = await mkdtemp(join(tmpdir(), "aibuddy-intranet-ui-"));
  await writeFile(
    join(directory, "index.html"),
    '<meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><div id="root"></div><script type="module" src="/resources.tsx"></script>',
  );
  await build({
    root: directory,
    configFile: false,
    base: "./",
    logLevel: "warn",
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": ui, "/resources.tsx": entry } },
    build: { minify: false, chunkSizeWarningLimit: 10000 },
  });
  server = await preview({
    root: directory,
    configFile: false,
    preview: { host: "127.0.0.1", port: 0 },
  });
  browser = await chromium.launch(
    process.env.CHROME_EXECUTABLE_PATH
      ? { executablePath: process.env.CHROME_EXECUTABLE_PATH }
      : { channel: "chrome" },
  );
});
after(async () => {
  await browser?.close();
  await server?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

for (const width of [1280, 390]) {
  test("内网推荐、插件图标与按需渲染 " + width, async () => {
    const origin = server.resolvedUrls.local[0];
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    const errors = [];
    try {
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/*", (route) => {
        const url = route.request().url();
        if (new URL(url).origin === new URL(origin).origin) return route.continue();
        errors.push(url);
        return route.abort();
      });
      await page.goto(origin);
      await page.waitForFunction(() => window.offlineResult !== undefined);
      const { store, counts, ...rendered } = await page.evaluate(() => window.offlineResult);
      assert.deepEqual(rendered, { code: true, formula: true, diagram: true, remote: false });
      assert.deepEqual(store, [
        "documents@zcode-plugins-official",
        "intranet-skills@zcode-plugins-official",
        "image-search@personal",
      ]);
      for (const [i, count] of counts.entries()) {
        assert.ok(count >= 3);
        const choices = page.locator("section").nth(i).locator("[data-draft-suggested-prompt]");
        assert.equal(await choices.count(), count);
        const button = choices.first();
        await button.click();
        assert.equal(
          await page.locator("body").getAttribute("data-selected"),
          await button.getAttribute("data-draft-suggested-prompt"),
        );
      }
      assert.equal(await page.locator("#models img").count(), 1);
      assert.equal(await page.locator("#icons img").count(), 1);
      await page.waitForFunction(() =>
        Array.from(document.images).every((img) => img.complete && img.naturalWidth > 0),
      );
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
}
