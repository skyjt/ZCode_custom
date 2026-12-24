// Linux: xvfb-run -a node scripts/single-session-performance.mjs <打包后的 aibuddy> [10,50,100,200,300]
// 所有文件操作限于新建的临时目录，回环模型只请求读取合成代码。测试结束后清理。
import assert from "node:assert/strict";
import { once } from "node:events";
import { readdir, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { _electron } from "playwright-core";

assert.equal(process.platform, "linux", "PSS 采样依赖 Linux 的 /proc");
assert(process.argv[2], "请指定已打包的 AIbuddy 可执行文件");
const executablePath = resolve(process.argv[2]);
const steps = (process.argv[3] || "10,50,100,200,300").split(",").map(Number);
assert(steps.every((n, i) => Number.isSafeInteger(n) && n > (steps[i - 1] || 0)));
assert.equal(process.argv[4], undefined, "仅测试默认入口，不额外注入内存参数");
const home = await mkdtemp(join(tmpdir(), "aibuddy-long-"));
const workspace = join(home, "Sample");
const config = join(home, ".aibuddy", "v2");
const model = "example-model";
const reads = new Set();
const replies = new Set();
let maxBody = 0;
function code(n) {
  return Array.from(
    { length: 32 },
    (_, i) =>
      "export const field" +
      n +
      "_" +
      i +
      " = (value: number) => value * " +
      (i + 1) +
      " + " +
      n +
      ";",
  ).join("\n");
}
const fence = "```";
const marker = (n) => "BENCH_END_" + n + "_OK";
const filePath = (n, i) => join(workspace, "mod" + n + "_" + i + ".ts");
async function respond(req, res) {
  assert.equal(req.headers.authorization, "Bearer mock-only");
  assert.equal(req.url, "/v1/chat/completions");
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const data = Buffer.concat(chunks);
  maxBody = Math.max(maxBody, data.length);
  const { messages, tools } = JSON.parse(data.toString());
  const tail = messages.at(-1);
  const n = Number(
    JSON.stringify(messages.findLast((m) => m.role === "user"))?.match(/BENCH_USER_(\d+)/)?.[1],
  );
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (delta, finish_reason = null) =>
    res.write(
      "data: " +
        JSON.stringify({
          id: "chatcmpl-" + n,
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        "\n\n",
    );
  if (!n || !tools?.length) {
    send({ role: "assistant", content: "分析本地代码" });
  } else if (tail.role === "tool") {
    for (const i of [0, 1]) {
      const key = n + "_" + i;
      assert(
        JSON.stringify(messages.slice(-2)).includes("SAMPLE_" + key + "_OK"),
        "Read failed " + key + " " + JSON.stringify(tail).slice(-220),
      );
      assert(!reads.has(key));
      reads.add(key);
    }
    send({
      role: "assistant",
      content:
        "## 第 " + n + " 轮分析\n\n已读取两个模块。示例实现如下。\n\n" + fence + "typescript\n",
    });
    for (const block of code(n).match(/[\s\S]{1,520}/g)) {
      await pause(8);
      send({ content: block });
    }
    send({ content: "\n" + fence + "\n\n" + marker(n) });
    replies.add(n);
  } else {
    assert(
      tools.some((t) => t.function.name === "Read"),
      "Read unavailable",
    );
    send({
      role: "assistant",
      content: null,
      tool_calls: [0, 1].map((i) => ({
        index: i,
        id: "call_" + n + "_" + i,
        type: "function",
        function: { name: "Read", arguments: JSON.stringify({ file_path: filePath(n, i) }) },
      })),
    });
    send({}, "tool_calls");
    return res.end("data: [DONE]\n\n");
  }
  send({}, "stop");
  res.end("data: [DONE]\n\n");
}
const server = createServer((req, res) =>
  respond(req, res).catch((error) => {
    console.error(error);
    res.destroy();
  }),
);
async function prepare() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  await mkdir(config, { recursive: true });
  await mkdir(workspace);
  for (let n = 1; n <= steps.at(-1); n++)
    for (const i of [0, 1])
      await writeFile(filePath(n, i), "// SAMPLE_" + n + "_" + i + "_OK\n" + code(n * 2 + i));
  const providerId = "example";
  const providerRules = [
    {
      providerId,
      providerName: "Example API",
      config: {
        group: "standard-personal",
        access: { type: "api-key", apiKey: "mock-only" },
        api: {
          type: "openai-chat-completions",
          baseUrl: "http://127.0.0.1:" + server.address().port + "/v1",
        },
        personalModelIds: [model],
      },
    },
  ];
  await writeFile(
    join(config, "provider_config.json"),
    JSON.stringify({
      schemaVersion: 1,
      config: {
        providerConfigRules: { providerRules },
        modelConfigRules: {
          providerModelRules: [
            { providerId, modelId: model, config: { properties: { contextWindow: 4000000 } } },
          ],
          manualProviderModelRules: [],
        },
        defaultModelSelection: { providerId, modelId: model },
      },
    }),
  );
  await writeFile(
    join(config, "setting.json"),
    JSON.stringify({
      recentProjects: [workspace],
      lastWorkspaceSession: [
        { kind: "local", workspacePath: workspace, workspacePurpose: "project" },
      ],
      lastActiveTabIndex: 0,
      providerFamilyDomain: "zai",
      providerFamilyDomainMigrated: true,
      providerFamilyDomainUpdatedAt: Date.now(),
      providerFamilyConnectionSelections: {},
    }),
  );
}
const round = (n) => Math.round(n * 10) / 10;
const percentile = (values, q) =>
  round(values.toSorted((a, b) => a - b)[Math.ceil(q * values.length) - 1]);
async function memory(pid) {
  const seen = new Set();
  const parents = new Map();
  const renderers = await app.evaluate(({ app }) =>
    app
      .getAppMetrics()
      .filter((p) => p.type === "Tab")
      .map((p) => p.pid),
  );
  for (const id of await readdir("/proc")) {
    if (!/^\d+$/.test(id)) continue;
    const stat = await readFile("/proc/" + id + "/stat", "utf8").catch(() => "");
    if (!stat) continue;
    const parent = Number(stat.slice(stat.lastIndexOf(") ") + 2).split(" ")[1]);
    if (!parents.has(parent)) parents.set(parent, []);
    parents.get(parent).push(Number(id));
  }
  const totals = { total: 0, renderer: 0, main: 0, cli: 0, host: 0, other: 0 };
  let cliCount = 0;
  let pluginCliPss = 0;
  async function visit(id) {
    if (seen.has(id)) return;
    seen.add(id);
    const dir = "/proc/" + id + "/";
    try {
      const pss =
        Number((await readFile(dir + "smaps_rollup", "utf8")).match(/^Pss:\s+(\d+)/m)[1]) / 1024;
      const name = (await readFile(dir + "comm", "utf8")).trim();
      const role =
        id === pid
          ? "main"
          : renderers.includes(id)
            ? "renderer"
            : name === "aibuddy-cli"
              ? "cli"
              : name.startsWith("aibuddy-host-")
                ? "host"
                : "other";
      if (role === "cli") {
        // 插件管理和对话使用相同进程名。此项是 cliPss 中的子集，不重复计入总量。
        const cwd = await readlink(dir + "cwd").catch(() => "");
        if (cwd === join(home, ".aibuddy", "plugin-workspace")) pluginCliPss += pss;
        cliCount++;
      }
      totals[role] += pss;
      totals.total += pss;
      for (const child of parents.get(id) || []) await visit(child);
    } catch (e) {
      if (e.code !== "ENOENT" && e.code !== "ESRCH") throw e;
    }
  }
  await visit(pid);
  assert(totals.renderer > 0);
  return {
    ...Object.fromEntries(Object.entries(totals).map(([k, v]) => [k + "Pss", round(v)])),
    cliCount,
    pluginCliPss: round(pluginCliPss),
  };
}
async function interact(page, editor, n) {
  await editor.click();
  const text = "正在测试长对话中的中文输入速度和持续滚动后草稿完整性";
  await page.evaluate(() => {
    const samples = [];
    function watch() {
      const start = performance.now();
      requestAnimationFrame(() => samples.push(performance.now() - start));
    }
    document.addEventListener("beforeinput", watch, true);
    window.finishInputProbe = () => {
      document.removeEventListener("beforeinput", watch, true);
      return samples;
    };
  });
  for (const char of text) {
    await page.keyboard.insertText(char);
    await pause(26);
  }
  const typing = await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const values = window.finishInputProbe();
    delete window.finishInputProbe;
    return values;
  });
  assert.equal(typing.length, text.length);
  const scroll = await page.getByTestId("v4-timeline").evaluate(async (el) => {
    const samples = [];
    const frame = () =>
      new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now())));
    const start = el.scrollTop;
    let last = await frame();
    for (const deltaY of [-140, 140]) {
      el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY }));
      for (let i = 0; i < 45; i++) {
        el.scrollTop += deltaY;
        const now = await frame();
        samples.push(now - last);
        last = now;
      }
      if (deltaY < 0 && start > 0 && el.scrollTop >= start) throw Error("No movement");
    }
    el.scrollTop = el.scrollHeight;
    await frame();
    return {
      samples,
      rows: el.dataset.totalRowCount,
      window: el.dataset.windowRowCount,
      mounted: el.querySelectorAll("[data-v4-turn-unit]").length,
    };
  });
  const bottom = page.getByTestId("v4-timeline-bottom");
  if (await bottom.isVisible()) await bottom.click();
  await page.getByText(marker(n), { exact: true }).last().waitFor();
  assert.equal(await editor.innerText(), text);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  assert.equal(Number(scroll.rows), n * 5, "会话总行数不正确");
  assert(scroll.mounted > 0);
  const { samples, ...counts } = scroll;
  return {
    ...counts,
    inputMedian: percentile(typing, 0.5),
    inputP95: percentile(typing, 0.95),
    scrollP95: percentile(samples, 0.95),
    slow50: samples.filter((v) => v > 50).length,
  };
}
let app, page;
async function run() {
  await prepare();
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
    args: ["--no-sandbox", "--disable-gpu", "--lang=zh-CN"],
    cwd: home,
    env,
  });
  page = await app.firstWindow();
  const editor = page.locator("[contenteditable=true]:visible").first();
  await editor.waitFor();
  await page.getByText(model, { exact: false }).first().waitFor();
  const cdp = await page.context().newCDPSession(page);
  const heap = async () => round((await cdp.send("Runtime.getHeapUsage")).usedSize / 1048576);
  console.log(
    "start",
    app.process().pid,
    new Date().toISOString(),
    await page.evaluate(() => navigator.hardwareConcurrency),
  );
  // 核对实际渲染进程，防止主进程设置参数太晚，而基准额外加参掩盖回归。
  const windowHandle = await app.browserWindow(page);
  const rendererPid = await windowHandle.evaluate((win) => win.webContents.getOSProcessId());
  await windowHandle.dispose();
  const rendererCommand = await readFile("/proc/" + rendererPid + "/cmdline", "utf8");
  assert(
    rendererCommand
      .split("\0")
      .some(
        (arg) =>
          arg.startsWith("--js-flags=") &&
          arg.slice("--js-flags=".length).split(/\s+/).includes("--heap-growing-percent=25"),
      ),
    "未检测到默认堆增长参数",
  );
  const durations = [];
  for (let n = 1; n <= steps.at(-1); n++) {
    const start = performance.now();
    await editor.click();
    await page.keyboard.insertText("BENCH_USER_" + n + " 请读取两个本地文件并分析代码");
    await page.keyboard.press("Enter");
    await page.getByText(marker(n), { exact: true }).last().waitFor({ timeout: 45000 });
    assert.equal(replies.size, n);
    assert.equal(reads.size, n * 2);
    durations.push(performance.now() - start);
    if (n % 10 === 0)
      console.log("turn", n, new Date().toISOString(), round(durations.at(-1)), maxBody);
    if (!steps.includes(n)) continue;
    for (let pass = 1; pass <= 3; pass++) {
      await pause(600);
      const pss = await memory(app.process().pid);
      const js = await heap();
      const responsiveness = await interact(page, editor, n);
      await pause(350);
      const { nodes } = await cdp.send("Memory.getDOMCounters");
      const workers = page.workers().filter((w) => w.url().includes("diffs.worker-")).length;
      console.log(
        JSON.stringify({
          n,
          pass,
          tools: reads.size,
          turnMedian: percentile(durations, 0.5),
          ...pss,
          js,
          nodes,
          workers,
          ...responsiveness,
        }),
      );
    }
    durations.length = 0;
  }
  // 回收检查放在自然运行和静置采样之后，避免改变下一阶段的基线。
  await pause(30000);
  console.log(
    JSON.stringify({ phase: "idle", ...(await memory(app.process().pid)), js: await heap() }),
  );
  for (let pass = 1; pass <= 3; pass++) {
    if (pass > 1) await interact(page, editor, steps.at(-1));
    await pause(350);
    await cdp.send("HeapProfiler.collectGarbage");
    console.log(
      JSON.stringify({
        phase: "retained",
        pass,
        js: await heap(),
        nodes: (await cdp.send("Memory.getDOMCounters")).nodes,
      }),
    );
  }
  // 采样后再跨越整个会话，避免把跳转的额外开销计入连续输入和滚动。
  const timeline = page.getByTestId("v4-timeline");
  await timeline.evaluate((el) => {
    el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -600 }));
    el.scrollTop = 0;
  });
  await page.getByText(marker(1), { exact: true }).last().waitFor();
  const bottom = page.getByTestId("v4-timeline-bottom");
  if (await bottom.isVisible()) await bottom.click();
  await page
    .getByText(marker(steps.at(-1)), { exact: true })
    .last()
    .waitFor();
  console.log("PASS: first and last replies restored");
}
try {
  await run();
} catch (error) {
  console.error(error);
  if (page && !page.isClosed())
    console.error(
      (
        await page
          .locator("body")
          .innerText({ timeout: 2000 })
          .catch(() => "")
      ).slice(-500),
    );
  process.exitCode = 1;
} finally {
  server.close();
  server.closeAllConnections();
  try {
    await app?.close();
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
