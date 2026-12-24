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
const empty = process.argv.includes("--empty");
const home = await mkdtemp(join(tmpdir(), "aibuddy-session-performance-"));
const prefix = "sess_probe_retention_";
const netLog = join(home, "net-log.json");
let app;
try {
  if (!empty)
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
    args: [
      ...(process.platform === "linux" ? ["--no-sandbox", "--disable-gpu"] : []),
      ...(empty ? ["--log-net-log=" + netLog] : []),
    ],
  });
  const page = await app.firstWindow();
  if (empty) {
    await testFreshWindow(page);
    // Chromium 在应用退出时才完成日志。日志仅在合成目录中分析，不保留 URL。
    await app.close();
    app = undefined;
    const { events } = JSON.parse(await readFile(netLog, "utf8"));
    assert(events.length > 0, "Chromium 网络日志为空");
    const external = events.filter(({ params }) => {
      if (!/^https?:\/\//.test(params?.url)) return false;
      return !["localhost", "127.0.0.1", "[::1]"].includes(new URL(params.url).hostname);
    });
    assert.equal(external.length, 0, "检测到非本机 HTTP 请求，请检查离线资源");
    console.log("PASS: no non-local HTTP(S) URLs in the Chromium startup log");
  } else await testSessions(page);
} finally {
  await app?.close();
  await rm(home, { recursive: true, force: true });
}

async function testFreshWindow(page) {
  await page.locator('[contenteditable="true"]:visible').first().waitFor({ timeout: 60000 });
  console.log(JSON.stringify({ phase: "first", pid: app.process().pid }));
  // 只记录主进程 PID 和服务名，不主动执行 GC。先完整测量，再触发 IPC。
  const services = () =>
    app.evaluate(({ app }) =>
      app.getAppMetrics().flatMap(({ name }) => (name?.startsWith("aibuddy-") ? [name] : [])),
    );
  for (const ms of [12000, 33000, 22000]) {
    await pause(ms);
    const names = await services();
    console.log(JSON.stringify({ services: names }));
    assert(!names.includes("aibuddy-extension-host"));
    if (process.platform === "linux") assert(!names.includes("aibuddy-preinstalled-tools"));
  }
  if (process.platform === "linux") {
    const dictionaries = await readdir(join(home, "session", "Dictionaries"));
    assert(dictionaries.some((file) => /^en-US-.*\.bdic$/.test(file)));
    const enabled = await app.evaluate(({ session }) =>
      session.defaultSession.isSpellCheckerEnabled(),
    );
    assert.equal(enabled, true);
  }
  const [first, second] = await page.evaluate(() =>
    Promise.all([
      window.aibuddy.getPreinstalledToolsState(),
      window.aibuddy.getPreinstalledToolsState(),
    ]),
  );
  assert.deepEqual(first, second);
  assert.equal(
    (await services()).filter((name) => name === "aibuddy-preinstalled-tools").length,
    1,
  );
  console.log("PASS: fresh window and concurrent requests for preinstalled tools");
}

async function testSessions(page) {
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
  // 连接池可在未启动服务时登记办公目录，不能用连接池大小判断实际进程数。
  async function checkIdleProcesses() {
    const services = await app.evaluate(({ app }) =>
      app.getAppMetrics().flatMap(({ name }) => (name?.startsWith("aibuddy-") ? [name] : [])),
    );
    console.log(JSON.stringify({ services }));
    assert(!services.includes("aibuddy-extension-host"));
    if (process.platform !== "linux") return;
    assert(!services.includes("aibuddy-preinstalled-tools"));
    const children = new Map();
    for (const entry of await readdir("/proc")) {
      if (!/^\d+$/.test(entry)) continue;
      const stat = await readFile("/proc/" + entry + "/stat", "utf8").catch((error) => {
        if (["ENOENT", "ESRCH", "EACCES"].includes(error.code)) return "";
        throw error;
      });
      if (!stat) continue;
      const close = stat.lastIndexOf(") ");
      const parent = stat.slice(close + 2).split(" ")[1];
      const name = stat.slice(stat.indexOf("(") + 1, close);
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push({ pid: entry, name });
    }
    const descendants = new Set([String(app.process().pid)]);
    for (const pid of descendants) {
      for (const child of children.get(pid) ?? []) {
        descendants.add(child.pid);
        // Linux comm 最多只有 15 字节。全新工作区没有用户 MCP。
        assert(!child.name.startsWith("aibuddy-mcp-"), "unexpected worker: " + child.name);
      }
    }
    assert(descendants.size > 1, "未能读取 Electron 子进程");
    console.log(JSON.stringify({ processes: descendants.size }));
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
  await checkIdleProcesses();
  if (process.argv.includes("--wait-for-idle")) {
    // 最后一次退订可能延后 10 秒，回收阈值 120 秒，CLI 巡检间隔 60 秒。
    await pause(48000);
    await checkIdleProcesses();
    await pause(120000);
    await sample("idle200s");
    await checkIdleProcesses();
    const logDir = join(home, ".aibuddy/cli/log");
    const released = new Map();
    const onlineConnections = [];
    for (const name of await readdir(logDir)) {
      if (!name.endsWith(".jsonl")) continue;
      const lines = await readFile(join(logDir, name), "utf8");
      for (const line of lines.split("\n")) {
        if (!line.includes("resident_deactivated") && !line.includes("mcp.pool.connection.created"))
          continue;
        const event = JSON.parse(line);
        if (
          event.event === "mcp.pool.connection.created" &&
          /^plugin:(?:zcode-site|image-search):/.test(event.context.mcpServerName)
        ) {
          onlineConnections.push(event.context.mcpServerName);
        }
        if (
          event.event === "aibuddy_protocol.session.resident_deactivated" &&
          event.sessionId?.startsWith(prefix)
        ) {
          released.set(event.sessionId, event.context.reason);
        }
      }
    }
    console.log(JSON.stringify({ released: Object.fromEntries(released), onlineConnections }));
    assert.deepEqual(onlineConnections, []);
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
}
