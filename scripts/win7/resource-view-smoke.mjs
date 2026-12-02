import assert from "node:assert/strict";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";

// 在真实组件的桥接边界控制快照和 visibilitychange，使不同机器都能复现 CPU/RAM 排序冲突和迟到采样。
const source = `
import React from "react";
import { createRoot } from "react-dom/client";
import { ResourceManagerApp } from "./packages/ui/src/resource-manager/ResourceManagerApp.js";
import { ZCodeIntlProvider } from "./packages/ui/src/i18n/IntlProvider.js";
const row = (pid, name, cpuPercent, memoryBytes, sampled = true) => ({
  pid, name, cpuPercent, memoryBytes, sampled, category: "base", groupKey: "base", groupLabel: "base",
});
const rows = [row(9,"unmeasured",0,0,false), row(3,"cpu-first",9,40), row(2,"memory-first",3,80),row(1,"tie-first",3,80)];
const state = window.fixture = { calls: 0, leases: [], hold: false, release: null };
let hidden = false;
Object.defineProperty(document, "hidden", { get: () => hidden });
state.hide = (next) => { hidden = next; document.dispatchEvent(new Event("visibilitychange")); };
async function snapshot() {
  const n = ++state.calls;
  let processes = rows;
  if (state.hold) {
    await new Promise((done) => { state.release = done; });
    processes = [row(99, "stale", 1, 10)];
  }
  return { sampledAt: n, logicalCpuCount: 2, system: { cpuPercent: 30, memoryTotalBytes: 800, memoryUsedBytes: 320 },
    app: { cpuPercent: 15, memoryBytes: 200 }, processes };
}
const active = (on) => state.leases.push(on);
createRoot(document.getElementById("root")).render(
  <ZCodeIntlProvider initialLocale="en-US"><ResourceManagerApp getSnapshot={snapshot} setSamplingActive={active} refreshIntervalMs={75}/></ZCodeIntlProvider>
);
`;
const { outputFiles } = await build({
  stdin: { contents: source, resolveDir: resolve(import.meta.dirname, "../.."), loader: "tsx" },
  bundle: true,
  minify: true,
  write: false,
  format: "iife",
  platform: "browser",
  tsconfig: "packages/ui/tsconfig.json",
  define: {
    "process.env.NODE_ENV": '"production"',
    __ZCODE_WIN7_EDITION__: "true",
    "import.meta.env": "{}",
  },
  loader: { ".svg": "dataurl", ".png": "dataurl" },
});
const server = createServer((req, res) => {
  if (req.url === "/ui.js") {
    res.setHeader("Content-Type", "text/javascript");
    res.end(outputFiles[0].contents);
  } else {
    res.setHeader("Content-Type", "text/html");
    res.end('<div id="root"></div><script src="/ui.js"></script>');
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.argv[2], headless: true });
  const page = await browser.newPage({ locale: "en-US" });
  page.on("pageerror", (error) => console.error(error));
  await page.goto("http://127.0.0.1:" + server.address().port);
  const rows = page.getByTestId("resource-manager-process-row");
  await rows.first().waitFor();
  const names = () => rows.evaluateAll((items) => items.map((el) => el.dataset.processName));
  assert.deepEqual(await names(), ["cpu-first", "tie-first", "memory-first", "unmeasured"]);
  await page.getByRole("tab", { name: "Memory", exact: true }).click();
  assert.deepEqual(await names(), ["tie-first", "memory-first", "cpu-first", "unmeasured"]);
  await page.evaluate(() => {
    window.fixture.hold = true;
  });
  await page.waitForFunction(() => Boolean(window.fixture.release));
  await page.getByRole("button", { name: "Pause sampling" }).click();
  await page.waitForFunction(() => window.fixture.leases.at(-1) === false);
  const paused = await page.evaluate(() => {
    window.fixture.hold = false;
    window.fixture.release();
    return window.fixture.calls;
  });
  await page.getByRole("tab", { name: "Network" }).click();
  await page.getByRole("tab", { name: "Memory", exact: true }).click();
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => window.fixture.calls), paused);
  assert.equal((await names()).includes("stale"), false);
  await page.getByRole("button", { name: "Resume sampling" }).press("Space");
  await page.waitForFunction((n) => window.fixture.calls > n, paused);
  await page.evaluate(() => window.fixture.hide(true));
  await page.waitForFunction(() => window.fixture.leases.at(-1) === false);
  const hidden = await page.evaluate(() => window.fixture.calls);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.fixture.calls), hidden);
  await page.evaluate(() => window.fixture.hide(false));
  await page.waitForFunction((n) => window.fixture.calls > n, hidden);
  assert.deepEqual(await page.evaluate(() => window.fixture.leases), [
    true,
    false,
    true,
    false,
    true,
  ]);
  console.log(
    "PASS CPU/memory order, ties, unsampled rows, pause, stale response, tab switch, hidden sampling and resume",
  );
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
