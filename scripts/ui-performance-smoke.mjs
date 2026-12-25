import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "vite";
import { chromium, _electron } from "playwright-core";

// 用真实浏览器验证按需加载与绘制；不依赖模型服务或用户数据。
const root = resolve(import.meta.dirname, "..");
const output = await mkdtemp(join(tmpdir(), "aibuddy-ui-performance-"));
const fixtureId = "virtual:ui-performance-smoke";
const fixtureSource = `
import { createElement as h, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AIbuddyIntlProvider, useAIbuddyIntl } from "@/i18n/IntlProvider.js";
import { MermaidBlock } from "@/components/ai-elements/mermaid-block.js";
import { useCodingPlanBillingDiscountFromService } from "@/CodingPlanBillingDiscount.js";
import { applyTheme } from "@/useTheme.js";
import { ClientSceneLucideIcon } from "@/components/ClientSceneLucideIcon.js";
import { CodeViewer } from "@/components/ui/code-viewer.js";
import { DiffViewer } from "@/components/ui/diff-viewer.js";
import { DiffsWorkerPoolProvider } from "@/root/DiffsWorkerPoolProvider.js";
import { StoreProvider } from "@/store/StoreProvider.js";
import "@/styles.css";
function StartupProbe() {
  const { intl, setLocale } = useAIbuddyIntl();
  const [views, setViews] = useState(0);
  return h(StoreProvider, { broadcastService: { send: async () => {}, onMessage: () => ({dispose() {}}) } },
    h(DiffsWorkerPoolProvider, null,
      h("button", { id: "en", onClick: () => setLocale("en-US") }, "English"),
      h("button", { id: "cn", onClick: () => setLocale("zh-CN") }, "中文"),
      h("output", { id: "locale" }, intl.formatMessage({ id: "appError.retry" }), " ",
        intl.formatMessage({ id: "settings.buddy.testLocal" })),
      views > 0 && h(ClientSceneLucideIcon, { name: "bot", fallback: "…" }),
      h("button", { id: "views", onClick: () => setViews(n => (n+1)%4) }, "代码预览"),
      (views === 1 || views === 2) && h(CodeViewer, { code: "let visible = 1", language: "javascript" }),
      (views === 2 || views === 3) && h(DiffViewer, {
        oldFile: { name: "a.js", contents: "let before = 1" },
        newFile: { name: "a.js", contents: "let after = 2" },
      })
    ));
}
let discountRequests = 0;
const billingService = {
  async getBillingDiscount() {
    discountRequests += 1;
    return { "zh-CN": { badgeBody: "不应出现" } };
  },
};
function DiscountProbe() {
  const { active, loading, refresh } = useCodingPlanBillingDiscountFromService(billingService);
  const [refreshed, setRefreshed] = useState(false);
  useEffect(() => {
    void refresh().then(() => setRefreshed(true));
  }, [refresh]);
  return refreshed && h("output", { id: "billing", hidden: true },
    JSON.stringify({ active, loading, discountRequests }));
}
function Fixture() {
  const [code, setCode] = useState(null);
  const theme = "light";
  const [previews, setPreviews] = useState(0);
  return h(AIbuddyIntlProvider, { initialLocale: "zh-CN" },
    h("div", { style: { padding: 16 } },
      h(DiscountProbe),
      h(StartupProbe),
      h("button", { id: "show", onClick: () => setCode("graph TD; A[开始]-->B[完成]") }, "图表"),
      h("button", { id: "theme", onClick: () => applyTheme("zai-dark") }, "主题"),
      h("button", { id: "invalid", onClick: () => setCode("invalid diagram") }, "无效语法"),
      h("button", { id: "replace", onClick: () => setCode("graph LR; C[更新]-->D[最新]") }, "替换"),
      h("output", { id: "previews" }, previews),
      ...["animated-gradient-text", "cua-group-gradient-text", "wf-ws-shine"].map(className =>
        h("p", { key: className, className, "data-status": true }, "正在执行工具")),
      code && h(MermaidBlock, { code, theme, onOpenPreview: () => setPreviews(value => value + 1) })
    ));
}
applyTheme("light");
createRoot(document.getElementById("root")).render(h(Fixture));
`;
const server = await createServer({
  configFile: resolve(root, "packages/desktop/vite.config.ts"),
  server: { host: "127.0.0.1", port: 0, strictPort: false, open: false, hmr: false },
  // 首次打开代码块时由 Worker 导入。开发服务器重做预打包会重载正在验证的页面。
  optimizeDeps: { include: ["@pierre/diffs/worker/worker.js"] },
  plugins: [
    {
      name: "ui-performance-smoke",
      resolveId(id) {
        if (id === fixtureId) return `\0${fixtureId}`;
      },
      load(id) {
        if (id === `\0${fixtureId}`) return fixtureSource;
      },
      configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (req.url !== "/__ui-performance") return next();
          try {
            res.setHeader("Content-Type", "text/html");
            res.end(
              await vite.transformIndexHtml(
                req.url,
                `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@id/${fixtureId}"></script></body></html>`,
              ),
            );
          } catch (error) {
            next(error);
          }
        });
      },
    },
  ],
});
let browser;
try {
  await server.listen();
  const executablePath = process.env.CHROME_EXECUTABLE_PATH;
  browser = await chromium.launch({
    ...(executablePath ? { executablePath } : { channel: "chrome" }),
    headless: true,
  });
  const page = await browser.newPage();
  const requests = [];
  const errors = [];
  page.on("request", (request) => requests.push(request.url()));
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${server.resolvedUrls.local[0]}__ui-performance`, { timeout: 120_000 });
  await page.locator("[data-status]").first().waitFor();
  // API 模式即使拿到完整 Host 服务，也不应在会话初始化或主动刷新时拉取套餐活动。
  assert.deepEqual(JSON.parse(await page.locator("#billing").textContent()), {
    active: false,
    loading: false,
    discountRequests: 0,
  });
  assert.equal(
    requests.some((url) => /@streamdown_mermaid|mermaid_dist|mermaid\.js/.test(url)),
    false,
    "Mermaid must stay unloaded before a diagram is requested",
  );
  const diffsWorkers = () =>
    page.workers().filter((worker) => worker.url().includes("diffs.worker"));
  assert.equal(diffsWorkers().length, 0, "Home must not start code workers");
  assert.equal(
    requests.some((url) => url.includes("/locales/ja-JP")),
    false,
  );
  assert.equal(
    requests.some((url) => url.includes("lucide-react_dynamic")),
    false,
  );
  await page.locator("#en").click();
  await page.locator("#locale").filter({ hasText: "Test local memory" }).waitFor();
  await page.locator("#cn").click();
  await page.locator("#locale").filter({ hasText: "测试本机记忆" }).waitFor();
  const nextView = () => page.locator("#views").click();
  const started = page.waitForEvent("worker", (worker) => worker.url().includes("diffs.worker"));
  await nextView();
  await started;
  await page.locator('[data-client-scene-lucide-icon="bot"]').waitFor();
  await page.locator("diffs-container").getByText("visible", { exact: false }).first().waitFor();
  await nextView();
  await page.locator("[data-diff-viewer]").getByText("after", { exact: false }).first().waitFor();
  const sharedWorkers = diffsWorkers();
  assert.ok(sharedWorkers.length > 0 && sharedWorkers.length <= 2);
  await nextView();
  assert.deepEqual(diffsWorkers(), sharedWorkers);
  const closed = Promise.all(
    sharedWorkers.map((worker) => new Promise((resolve) => worker.once("close", resolve))),
  );
  await nextView();
  await closed;
  assert.equal(diffsWorkers().length, 0);
  for (const theme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: theme });
    if (theme === "dark") await page.locator("#theme").click();
    assert.equal(
      await page
        .locator("html")
        .evaluate(
          (el) => el.classList.contains("theme-zai-light") && !el.classList.contains("dark"),
        ),
      true,
    );
    for (const reducedMotion of ["no-preference", "reduce"]) {
      await page.emulateMedia({ reducedMotion });
      const statuses = await page.locator("[data-status]").evaluateAll((elements) =>
        elements.map((element) => {
          const style = getComputedStyle(element);
          return {
            animation: style.animationName,
            color: style.color,
            fill: style.webkitTextFillColor,
            text: element.textContent,
          };
        }),
      );
      for (const status of statuses) {
        assert.equal(status.animation, "none");
        assert.notEqual(status.color, "rgba(0, 0, 0, 0)");
        assert.notEqual(status.fill, "rgba(0, 0, 0, 0)");
        assert.equal(status.text, "正在执行工具");
      }
    }
  }
  // 在首次下载尚未完成时替换内容，验证旧异步结果不会覆盖当前图表。
  const importGate = Promise.withResolvers();
  await page.route(/@streamdown_mermaid\.js/, async (route) => {
    await importGate.promise;
    await route.continue();
  });
  const importRequest = page.waitForRequest((request) =>
    /@streamdown_mermaid\.js/.test(request.url()),
  );
  await page.locator("#show").click();
  await importRequest;
  await page.locator("#replace").click();
  importGate.resolve();
  const diagram = page.locator('[data-mermaid-block] [role="img"] svg');
  await diagram.waitFor({ timeout: 30_000 });
  assert.match(await diagram.textContent(), /最新/);
  await page.locator("#show").click();
  await page.waitForFunction(() =>
    document.querySelector('[data-mermaid-block] [role="img"] svg')?.textContent.includes("开始"),
  );
  assert.match(await diagram.textContent(), /开始/);
  await page.locator('[data-mermaid-block] [role="img"]').dblclick();
  assert.equal(await page.locator("#previews").textContent(), "1");
  assert.ok(await diagram.locator(".node rect").first().isVisible());
  await page.locator("#invalid").click();
  await page.locator("[data-mermaid-block] pre").waitFor();
  assert.equal(await page.locator("[data-mermaid-block] pre").textContent(), "invalid diagram");
  await page.locator("#show").click();
  await page.locator("#replace").click();
  await diagram.waitFor();
  await page.waitForFunction(() =>
    document.querySelector('[data-mermaid-block] [role="img"] svg')?.textContent.includes("最新"),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(output, "browser.png") });
  await writeFile(
    join(output, "result.json"),
    JSON.stringify({ passed: true, requests: requests.length }),
  );
  console.log(`UI performance smoke passed: ${output}`);
} finally {
  await browser?.close();
  await server.close();
}

if (process.argv.includes("--desktop")) {
  // 纯浏览器回归不依赖本机已下载的 Electron，桌面验证才解析其可执行文件。
  const { default: electron } = await import("electron");
  const desktopHome = join(output, "desktop-home");
  const env = {
    ...process.env,
    AIBUDDY_DATA_BASE_DIR: desktopHome,
    AIBUDDY_DESKTOP_HOME_DIR: desktopHome,
    AIBUDDY_DESKTOP_USER_DATA_DIR: join(desktopHome, "user-data"),
    AIBUDDY_DESKTOP_SESSION_DATA_DIR: join(desktopHome, "session"),
    AIBUDDY_DISABLE_FIXED_REMOTE_DEBUGGING_PORT: "1",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_RENDERER_URL;
  const application = await _electron.launch({
    executablePath: electron,
    args: [resolve(root, "packages/desktop")],
    env,
    timeout: 60_000,
  });
  try {
    const page = await application.firstWindow();
    // Electron file:// 下 Resource Timing 为空，直接检查 V8 实际加载的模块。
    const cdp = await page.context().newCDPSession(page);
    const settingsModules = new Set();
    let hasTerminal = false;
    cdp.on("Debugger.scriptParsed", ({ url }) => {
      if (/\/TerminalSession-[^/]+\.js/.test(url)) hasTerminal = true;
      if (/\/SettingsPage-[^/]+\.js/.test(url)) settingsModules.add(url);
    });
    await cdp.send("Debugger.enable");
    await page.locator("[data-v4-draft-greeting]").waitFor({ timeout: 60_000 });
    assert.ok(!page.workers().some((worker) => worker.url().includes("diffs.worker")));
    assert.equal(hasTerminal, false);
    assert.equal(settingsModules.size, 0, "Settings must stay unloaded on the home screen");
    await page.keyboard.press(process.platform === "darwin" ? "Meta+," : "Control+,");
    await page.getByTestId("settings-page").waitFor();
    assert.ok(settingsModules.size > 0, "Opening settings must load its deferred module");
    const settingsLoads = settingsModules.size;
    const section = page.locator('[data-testid^="settings-section-nav-"]').nth(1);
    await section.click();
    assert.equal(await section.getAttribute("aria-current"), "page");
    await page.getByTestId("settings-back-button").click();
    await page.getByTestId("settings-page").waitFor({ state: "hidden" });
    await page.keyboard.press(process.platform === "darwin" ? "Meta+," : "Control+,");
    await page.getByTestId("settings-page").waitFor();
    assert.equal(settingsModules.size, settingsLoads, "Reopening settings must reuse the module");
    await page.screenshot({ path: join(output, "desktop-settings.png") });
    await page.getByTestId("settings-back-button").click();
    await page.getByTestId("terminal-toggle").click();
    await page.locator(".xterm-screen").first().waitFor();
    assert.equal(hasTerminal, true);
    await page.getByTestId("terminal-close-button").click();
    await page.getByTestId("terminal-toggle").click();
    await page.locator(".xterm-screen").first().waitFor();
    await writeFile(
      join(output, "desktop-result.json"),
      JSON.stringify({ passed: true, settingsLoads }),
    );
    console.log(`Desktop settings smoke passed: ${output}`);
  } finally {
    await application.close();
  }
}
