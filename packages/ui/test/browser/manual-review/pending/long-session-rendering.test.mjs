import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build, preview } from "vite";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("../../../../../../", import.meta.url));
const entry = "/packages/ui/test/browser/manual-review/pending/long-session-rendering.fixture.tsx";
const artifacts =
  process.env.AIBUDDY_E2E_ARTIFACT_DIR ||
  join(root, "packages/desktop/.e2e-artifacts/long-session-rendering");
let server, browser, origin;
before(async () => {
  await mkdir(artifacts, { recursive: true });
  await writeFile(
    join(artifacts, "index.html"),
    '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"><div id="root"></div><script type="module" src="/long-session-fixture.tsx"></script>',
  );
  // 用同一夹具加载指定基线的实现，比较生产 React，排除开发检查与热更新开销。
  const baseline = new Map();
  for (const path of process.env.AIBUDDY_LONG_SESSION_BASELINE_REF
    ? [
        "packages/ui/src/v4/ConversationTimeline.tsx",
        "packages/ui/src/components/ui/code-viewer.tsx",
      ]
    : []) {
    const { stdout } = await promisify(execFile)(
      "git",
      ["show", `${process.env.AIBUDDY_LONG_SESSION_BASELINE_REF}:${path}`],
      { cwd: root },
    );
    baseline.set(root + path, stdout);
  }
  await build({
    root: artifacts,
    configFile: false,
    base: "./",
    // diff worker 靠 side effect 注册消息监听；与 web 生产构建保持一致。
    worker: { rollupOptions: { treeshake: false } },
    logLevel: "warn",
    publicDir: join(root, "packages/web/public"),
    plugins: [
      { name: "long-session-baseline", enforce: "pre", load: (id) => baseline.get(id) ?? null },
      react(),
      tailwindcss(),
    ],
    resolve: {
      alias: { "@": `${root}packages/ui/src`, "/long-session-fixture.tsx": root + entry.slice(1) },
    },
    build: {
      outDir: join(artifacts, "out"),
      emptyOutDir: true,
      minify: false,
      chunkSizeWarningLimit: 10000,
    },
  });
  server = await preview({
    root: artifacts,
    configFile: false,
    build: { outDir: join(artifacts, "out") },
    preview: { host: "127.0.0.1", port: 0 },
  });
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
const metricNames = [
  "TaskDuration",
  "ScriptDuration",
  "LayoutDuration",
  "RecalcStyleDuration",
  "LayoutCount",
  "RecalcStyleCount",
];
const delta = (before, after) =>
  Object.fromEntries(metricNames.map((name) => [name, after[name] - before[name]]));
const frames = (page) =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
const percentile = (values, ratio) =>
  [...values].sort((a, b) => a - b)[
    Math.min(values.length - 1, Math.floor(values.length * ratio))
  ] ?? 0;

const pageWithHistory = async () => {
  const page = await browser.newPage({ viewport: { width: 1300, height: 830 } });
  page.setDefaultTimeout(6000);
  page.on("pageerror", (error) => console.error(error.message));
  await page.goto(origin + (process.env.AIBUDDY_LONG_SESSION_FALLBACK ? "?fallback" : ""));
  await page.getByTestId("v4-timeline").waitFor();
  await page
    .locator('[data-v4-turn-unit][data-turn-id="perf-299"] diffs-container [data-line]')
    .first()
    .waitFor();
  await page.evaluate(() => document.fonts.ready);
  await frames(page);
  return page;
};
test("LSR01 scroll through code and tools twice", async (t) => {
  const page = await pageWithHistory();
  t.after(() => page.close());
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const metrics = async () =>
    Object.fromEntries(
      (await cdp.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value]),
    );
  const timeline = page.getByTestId("v4-timeline");
  assert.equal(await timeline.getAttribute("data-window-row-count"), "1500");
  await timeline.hover();
  await page.mouse.wheel(0, -300);
  await page.waitForFunction(
    () => document.querySelector('[data-testid="v4-timeline"]').dataset.following === "false",
  );
  await frames(page);
  if (process.env.AIBUDDY_LONG_SESSION_PROFILE) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.start");
  }
  const results = [];
  for (const pass of ["first", "repeat"]) {
    for (const dy of [-140, 140]) {
      const initial = await metrics();
      const { times, mounted, firstIndex, created, peak } = await timeline.evaluate(
        async (element, dy) => {
          const times = [];
          const history = element.querySelector("[data-v4-timeline-virtual-history]");
          const seen = new WeakSet(history.children);
          let created = 0;
          let peak = history.childElementCount;
          const observer = new MutationObserver((records) => {
            for (const record of records)
              for (const node of record.addedNodes) {
                if (!seen.has(node)) {
                  seen.add(node);
                  created++;
                }
              }
            peak = Math.max(peak, history.childElementCount);
          });
          observer.observe(history, { childList: true });
          element.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: dy }));
          let prev = performance.now();
          for (let i = 0; i < 45; i++) {
            element.scrollTop += dy;
            await new Promise(requestAnimationFrame);
            const now = performance.now();
            times.push(now - prev);
            prev = now;
          }
          observer.disconnect();
          return {
            times,
            created,
            peak,
            mounted: element.querySelectorAll("[data-v4-turn-unit]").length,
            firstIndex: Number(element.querySelector("[data-v4-turn-unit]").dataset.index),
          };
        },
        dy,
      );
      await frames(page);
      const changes = delta(initial, await metrics());
      assert.ok(peak <= 8 && mounted > 1);
      if (dy < 0) assert.ok(firstIndex < 295);
      const result = {
        pass,
        dy,
        mounted,
        firstIndex,
        created,
        peak,
        p95: percentile(times, 0.95),
        ...changes,
      };
      results.push(result);
      console.log(JSON.stringify(result));
    }
  }
  if (process.env.AIBUDDY_LONG_SESSION_PROFILE) {
    const { profile } = await cdp.send("Profiler.stop");
    await writeFile(join(artifacts, "scroll.cpuprofile"), JSON.stringify(profile));
  }
  await writeFile(join(artifacts, "scroll.json"), JSON.stringify(results, null, 2));
  // 同一段历史连续回看只需增量挂载。停下后恢复标准两轮 overscan。
  await page.evaluate(() => window.__longSession.bottom());
  await page.waitForFunction(() => document.querySelectorAll("[data-v4-turn-unit]").length <= 5);
  if (!process.env.AIBUDDY_LONG_SESSION_BASELINE_REF) {
    assert.ok(results[2].created < results[0].created, JSON.stringify(results));
  }
});
test("LSR02 jump, expand tools, revisit changed code and return to bottom", async (t) => {
  const page = await pageWithHistory();
  t.after(() => page.close());
  const jump = async (index, fn = "calculateTotal") => {
    await page.evaluate((index) => window.__longSession.jump(index), index);
    const unit = page.locator('[data-v4-turn-unit][data-turn-id="perf-' + index + '"]');
    await unit
      .getByText("LSR query " + index, { exact: true })
      .first()
      .waitFor();
    const lines = unit.locator("diffs-container [data-line]");
    await lines.last().waitFor();
    assert.equal(await lines.count(), 32);
    assert.match(await lines.last().textContent(), new RegExp(fn + "\\(" + index + ", 31\\)"));
    return unit;
  };
  const start = await jump(0);
  const summary = start.locator('[aria-expanded="false"]').first();
  await summary.click();
  await start.locator("[data-summary-group-trigger]").click();
  await start
    .getByText(/row-0-0\.ts/)
    .first()
    .waitFor();
  const middle = await jump(150);
  await page.evaluate(() => window.__longSession.stream());
  await page.locator("[data-v4-live-tail]").getByText("LSR_LIVE_APPEND").first().waitFor();
  await frames(page);
  assert.equal(await page.getByTestId("v4-timeline").getAttribute("data-following"), "false");
  assert.equal(await middle.count(), 1);
  await page.evaluate(() => window.__longSession.revise(0));
  await jump(0, "adjustTotal");
  await page.evaluate(() => window.__longSession.bottom());
  await page.waitForFunction(
    () => document.querySelector('[data-testid="v4-timeline"]').dataset.following === "true",
  );
});

test("LSR03 code highlight contents, theme and cache budget", async (t) => {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(8000);
  await page.goto(origin + "?cache");
  const ready = async (text) => {
    await page.waitForFunction((text) => {
      const stats = window.__cache?.stats();
      const root = document.querySelector("diffs-container")?.shadowRoot;
      return (
        stats?.managerState === "initialized" &&
        !stats.pendingTasks &&
        !stats.queuedTasks &&
        !stats.busyWorkers &&
        root?.querySelector("[data-line]")?.textContent.startsWith(text)
      );
    }, text);
    await frames(page);
    return page.evaluate(() => window.__cache.stats().fileCacheSize);
  };
  assert.equal(await ready("const X7ps"), 1);
  // 两段等长代码会命中相同的旧 32 位摘要，高亮缓存必须按原文区分。
  await page.evaluate(() => window.__cache.setCode("const X7r1=1;"));
  assert.equal(await ready("const X7r1"), 2);
  await page.evaluate(() => window.__cache.setLight(true));
  await page.waitForFunction(() => window.__cache.stats().fileCacheSize === 3);
  await page.evaluate(() => window.__cache.setCode("const large=1; //" + "A".repeat(33 * 1024)));
  assert.equal(await ready("const large"), 3);
  await page.evaluate(() => window.__cache.setCode("const lines=1;" + "\n// x".repeat(1001)));
  assert.equal(await ready("const lines"), 3);
  await page.evaluate(() => {
    window.__cache.setHighlight(false);
    window.__cache.setCode("const streaming=1;");
  });
  assert.equal(await ready("const streaming"), 3);
});
