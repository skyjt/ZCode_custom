import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("../../../../../../", import.meta.url));
const entry = "/packages/ui/test/browser/manual-review/pending/task-recovery.fixture.tsx";
const artifacts = join(root, "packages/desktop/.e2e-artifacts/task-recovery-browser");
let server, browser, origin;
before(async () => {
  await mkdir(artifacts, { recursive: true });
  server = await createServer({
    root,
    configFile: false,
    plugins: [
      {
        name: "task-recovery-fixture",
        enforce: "pre",
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith("/fixture?")) return next();
            res.setHeader("Content-Type", "text/html");
            res.end(
              await vite.transformIndexHtml(
                req.url,
                `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"/></head><body><div id="root"></div><script type="module" src="${entry}"></script></body></html>`,
              ),
            );
          });
        },
      },
      react(),
      tailwindcss(),
    ],
    resolve: { alias: { "@": `${root}packages/ui/src` } },
    cacheDir: join(root, "node_modules/.vite/ui-task-recovery"),
    optimizeDeps: {
      entries: [entry.slice(1)],
      include: ["class-variance-authority", "clsx", "radix-ui", "tailwind-merge", "lucide-react"],
    },
    server: {
      host: "127.0.0.1",
      port: 0,
      hmr: false,
      watch: { ignored: ["**/packages/desktop/out/**", "**/.e2e-artifacts/**"] },
    },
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

async function open(light = false) {
  const page = await browser.newPage({ viewport: { width: light ? 910 : 390, height: 740 } });
  const errors = page.waitForEvent("pageerror", { timeout: 90000 }).then((error) => {
    throw error;
  });
  await page.goto(origin + "fixture?" + (light ? "light" : "dark"), { waitUntil: "commit" });
  await Promise.race([errors, page.locator("select").waitFor({ timeout: 90000 })]);
  return page;
}

test("resume creates one fresh request, preserving drafts and ignoring stale receipts", async () => {
  const page = await open();
  try {
    const card = page.getByTestId("task-recovery");
    const run = page.getByTestId("continue-task");
    const mode = page.locator("select");
    await page.locator("textarea").fill("草稿不提交");
    assert.match(await card.innerText(), /生成报表/);
    assert.match(await card.innerText(), /Read/);
    assert.doesNotMatch(await card.innerText(), /Bash|RAW_ARG/);
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: join(artifacts, "mobile-dark.png") });
    await mode.selectOption("deferred");
    await run.evaluate((el) => {
      el.click();
      el.click();
    });
    const calls = JSON.parse(await page.locator("body").getAttribute("data-calls"));
    assert.equal(calls.length, 1);
    assert.match(calls[0], /先核对当前任务的实际进展/);
    assert.doesNotMatch(calls[0], /OPAQUE_INPUT|草稿|RAW_ARG/);
    await mode.selectOption("other");
    await page.evaluate(() => document.dispatchEvent(new Event("ack")));
    assert.equal(await run.isEnabled(), true);
    assert.equal(await page.locator("textarea").inputValue(), "草稿不提交");
    await card.getByRole("button", { name: "关闭" }).click();
    assert.equal(await card.count(), 0);
  } finally {
    await page.close();
  }
});

test("pending work, active queue and stale checklists never trigger resumption", async () => {
  const page = await open(true);
  try {
    const card = page.getByTestId("task-recovery");
    const mode = page.locator("select");
    for (const state of [
      "success",
      "old",
      "busy",
      "cold",
      "auto",
      "edit",
      "queued",
      "ask",
      "command",
      "background",
    ]) {
      await mode.selectOption(state);
      assert.equal(await card.count(), 0, state);
    }
    await mode.selectOption("todo");
    assert.match(await card.innerText(), /1\s*\/\s*3/);
    assert.match(await card.innerText(), /核对合计/);
    assert.equal(await page.locator("body").getAttribute("data-calls"), null);
    await page.screenshot({ path: join(artifacts, "desktop-light.png") });
    await page.getByTestId("continue-task").click();
    await card.waitFor({ state: "detached" });
  } finally {
    await page.close();
  }
});

test("rejected followup can retry and paused goals reuse goal controls", async () => {
  const page = await open();
  try {
    const run = page.getByTestId("continue-task");
    const mode = page.locator("select");
    await mode.selectOption("blocked");
    await run.click();
    await page.getByRole("alert").waitFor();
    assert.equal(await run.isEnabled(), true);
    await mode.selectOption("pause");
    assert.match(await run.innerText(), /继续/);
    await mode.selectOption("check");
    assert.match(await run.innerText(), /重新核验/);
    await run.click();
    await run.waitFor({ state: "detached" });
    assert.equal(
      JSON.parse(await page.locator("body").getAttribute("data-calls"))[1],
      "resumeGoal",
    );
  } finally {
    await page.close();
  }
});
