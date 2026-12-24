// node --import tsx scripts/session-performance-smoke.mjs <已打包的 Electron 可执行文件>
// 使用全新的合成数据库。仅测试进程通过 CDP 采样，产品没有强制 GC 或常驻采样循环。
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { _electron } from "playwright-core";
import { seedSessionPaneRetentionFixture } from "../packages/desktop/test/e2e/helpers/session-pane-retention-fixture.ts";

assert(process.argv[2], "需要指定打包后的桌面可执行文件");
const executablePath = resolve(process.argv[2]);
const home = await mkdtemp(join(tmpdir(), "aibuddy-session-performance-"));
const prefix = "sess_probe_retention_";
let app;
try {
  await seedSessionPaneRetentionFixture({
    e2eHomeDir: home,
    cliEntryPoint: resolve(
      import.meta.dirname,
      "../apps/aibuddy-cli/packages/cli/dist/aibuddy.cjs",
    ),
  });
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    AIBUDDY_DATA_BASE_DIR: home,
    AIBUDDY_DESKTOP_HOME_DIR: home,
    AIBUDDY_DESKTOP_USER_DATA_DIR: join(home, "profile"),
    AIBUDDY_DESKTOP_SESSION_DATA_DIR: join(home, "session"),
    AIBUDDY_DISABLE_FIXED_REMOTE_DEBUGGING_PORT: "1",
  };
  delete env.ELECTRON_RENDERER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath,
    cwd: home,
    env,
    args: process.platform === "linux" ? ["--no-sandbox", "--disable-gpu"] : [],
  });
  const page = await app.firstWindow();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const pane = page.getByTestId("v4-session-pane-workspace-main");
  const editor = pane.locator('[contenteditable="true"]').first();
  async function select(index) {
    const id = prefix + index;
    const start = performance.now();
    await page.getByTestId("task-item-" + id).click();
    await page.waitForFunction(
      ({ id, index }) => {
        const current = document.querySelector('[data-testid="v4-session-pane-workspace-main"]');
        return (
          current?.getAttribute("data-session-id") === id &&
          current.textContent.includes("RETENTION_REPLY_" + index)
        );
      },
      { id, index },
      { timeout: 60000 },
    );
    return Math.round(performance.now() - start);
  }
  async function sample(phase) {
    const metrics = await cdp.send("Performance.getMetrics");
    const taskMs = Math.round(metrics.metrics.find((m) => m.name === "TaskDuration").value * 1000);
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    await cdp.send("HeapProfiler.collectGarbage");
    const heap = await cdp.send("Runtime.getHeapUsage");
    const { nodes, jsEventListeners } = await cdp.send("Memory.getDOMCounters");
    const mib = (bytes) => Math.round(bytes / 104857.6) / 10;
    console.log(
      JSON.stringify({
        phase,
        heapMiB: mib(usedSize),
        retainedMiB: mib(heap.usedSize),
        nodes,
        jsEventListeners,
        taskMs,
      }),
    );
  }
  await page.getByTestId("task-item-" + prefix + 7).waitFor({ timeout: 60000 });
  for (const more of await page.locator("[data-task-list-show-more]").all()) {
    if (await more.isVisible()) await more.click();
  }
  await select(0);
  await editor.fill("未发送的草稿");
  await pause(400);
  await sample("first");
  const elapsed = [];
  for (let index = 1; index < 8; index++) elapsed.push(await select(index));
  console.log(JSON.stringify({ switchMs: elapsed }));
  await sample("eight");
  await pause(12000);
  await sample("idle12s");
  await pause(20000);
  await sample("idle32s");
  if (process.argv.includes("--wait-for-idle")) {
    // 最后一次退订可能延后 10 秒，回收阈值 120 秒，CLI 巡检间隔 60 秒。
    await pause(168000);
    await sample("idle200s");
    const logDir = join(home, ".aibuddy/cli/log");
    const released = new Map();
    const sitesConnections = [];
    for (const name of await readdir(logDir)) {
      if (!name.endsWith(".jsonl")) continue;
      const lines = await readFile(join(logDir, name), "utf8");
      for (const line of lines.split("\n")) {
        if (!line.includes("resident_deactivated") && !line.includes("mcp.pool.connection.created"))
          continue;
        const event = JSON.parse(line);
        if (
          event.event === "mcp.pool.connection.created" &&
          event.context.mcpServerName === "plugin:zcode-site:sites"
        ) {
          sitesConnections.push(event.context.mcpIsolation);
        }
        if (
          event.event === "aibuddy_protocol.session.resident_deactivated" &&
          event.sessionId?.startsWith(prefix)
        ) {
          released.set(event.sessionId, event.context.reason);
        }
      }
    }
    console.log(JSON.stringify({ released: Object.fromEntries(released), sitesConnections }));
    assert.deepEqual(sitesConnections, ["workspace"]);
    assert.deepEqual(
      [...released.keys()].sort(),
      Array.from({ length: 7 }, (_, i) => prefix + i),
    );
  }
  console.log(JSON.stringify({ reopenMs: await select(0) }));
  await page.waitForFunction(() =>
    document
      .querySelector('[data-testid="v4-session-pane-workspace-main"] [contenteditable="true"]')
      ?.textContent.includes("未发送的草稿"),
  );
  await sample("reopen");
  console.log("PASS: eight histories opened, original message and unsent draft recovered");
} finally {
  await app?.close();
  await rm(home, { recursive: true, force: true });
}
