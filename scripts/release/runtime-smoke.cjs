const assert = require("node:assert/strict");
const { mkdtemp, mkdir, readFile, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");

// 两条启动路径共享完全相同的原生模块与 OfficeCLI 检查。Playwright 会序列化
// 此函数到 Electron 主进程内执行，函数体不能引用测试驱动进程的闭包。
async function probeRuntime({ app, trace = () => {} } = {}) {
  const { createRequire } = process.getBuiltinModule("node:module");
  const { join: joinPath } = process.getBuiltinModule("node:path");
  const root = app ? app.getAppPath() : joinPath(process.resourcesPath, "app.asar");
  const appRequire = createRequire(joinPath(root, "package.json"));
  const home = app ? app.getPath("home") : process.env.HOME;
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(":memory:");
  const sqlite = db.prepare("SELECT 1 AS value").get().value;
  db.close();
  trace("SQLite complete, starting PTY");
  const pty = appRequire("node-pty");
  const terminal = await new Promise((resolveTerminal, reject) => {
    const win = process.platform === "win32";
    const linux = process.platform === "linux";
    // Linux shell 等待 resize 后再读取实际窗口尺寸，避免子进程先退出。
    const script = linux
      ? "read ready && stty size && printf AIBUDDY_PTY_OK"
      : "printf AIBUDDY_PTY_OK";
    const child = pty.spawn(
      win ? process.env.ComSpec || "cmd.exe" : "/bin/sh",
      win ? ["/d", "/c", "echo AIBUDDY_PTY_OK"] : ["-c", script],
      { cwd: home, env: process.env },
    );
    let text = "";
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error("PTY smoke timed out"));
    }, 10_000);
    child.onData((chunk) => {
      text += chunk;
    });
    child.onExit(({ exitCode }) => {
      clearTimeout(timeout);
      if (exitCode === 0 && text.includes("AIBUDDY_PTY_OK") && (!linux || text.includes("37 101")))
        resolveTerminal(true);
      else reject(new Error(`PTY failed (${exitCode}): ${text}`));
    });
    if (linux) {
      try {
        child.resize(101, 37);
        child.write("go\r");
      } catch (error) {
        clearTimeout(timeout);
        child.kill();
        reject(error);
      }
    }
  });
  trace("PTY complete, checking OfficeCLI");
  const run = process
    .getBuiltinModule("node:util")
    .promisify(process.getBuiltinModule("node:child_process").execFile);
  const win = process.platform === "win32";
  const launcher = joinPath(
    process.resourcesPath,
    "glm",
    "packages",
    "officecli-plugin",
    "scripts",
    win ? "officecli.cmd" : "officecli.sh",
  );
  const officecli = (args) =>
    run(
      win ? process.env.ComSpec || "cmd.exe" : "/bin/sh",
      win
        ? ["/d", "/s", "/c", `""${launcher}" ${args.map((arg) => `"${arg}"`).join(" ")}"`]
        : [launcher, ...args],
      { timeout: 30_000, maxBuffer: 1024 * 1024, windowsVerbatimArguments: win },
    );
  const officeVersion = (await officecli(["--version"])).stdout.trim();
  const officeFormats = [];
  for (const extension of ["docx", "xlsx", "pptx"]) {
    const file = joinPath(home, `内网验证 sample.${extension}`);
    const text = "内网验证 00123";
    await officecli(["create", file]);
    const edit =
      extension === "docx"
        ? ["add", file, "/body", "--type", "paragraph", "--prop", `text=${text}`]
        : extension === "xlsx"
          ? ["set", file, "/Sheet1/A1", "--prop", `value=${text}`]
          : ["add", file, "/", "--type", "slide", "--prop", `title=${text}`];
    await officecli(edit);
    if (!(await officecli(["view", file, "text"])).stdout.includes(text)) {
      throw new Error(`OfficeCLI ${extension} round trip failed`);
    }
    await officecli(["validate", file]);
    officeFormats.push(extension);
    trace(`OfficeCLI ${extension} complete`);
  }
  return {
    name: app ? app.getName() : appRequire("./package.json").productName,
    version: app ? app.getVersion() : appRequire("./package.json").version,
    packaged: app
      ? app.isPackaged
      : appRequire.resolve("./package.json") === joinPath(root, "package.json"),
    arch: process.arch,
    node: process.versions.node,
    sqlite,
    terminal,
    officeVersion,
    officeFormats,
  };
}

async function runPackagedProbe(binary, home, env) {
  const file = join(home, "runtime.json");
  const log = join(home, "probe.log");
  const exec = require("node:util").promisify(require("node:child_process").execFile);
  try {
    await exec(binary, [__filename, "probe-runtime", file, log], {
      cwd: home,
      env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
      timeout: 180_000,
    });
  } finally {
    console.log(await readFile(log, "utf8").catch(() => "Runtime probe did not start"));
  }
  return JSON.parse(await readFile(file, "utf8"));
}

(async () => {
  const [platform, requestedArch] = process.argv.slice(2);
  if (platform === "probe-runtime") {
    const [, , , resultPath, logPath] = process.argv;
    const trace = (line) => require("node:fs").appendFileSync(logPath, line + "\n");
    try {
      trace("Checking packaged Electron");
      assert.ok(process.versions.electron);
      const runtime = await probeRuntime({ trace });
      await writeFile(resultPath, JSON.stringify(runtime));
      trace("Result saved");
    } catch (error) {
      trace(error.stack || String(error));
      process.exit(1);
    }
    // Windows ConPTY 的输出线程可能在终端命令退出后继续存活。一次性探针
    // 只在所有检查结束、结果已落盘后退出，父进程仍需逐项校验结果。
    process.exit(0);
  }
  const { _electron, chromium } = require("playwright-core");
  const arch = requestedArch || process.arch;
  const output = resolve(process.env.AIBUDDY_SMOKE_OUTPUT || "release");
  const home = await mkdtemp(join(tmpdir(), "aibuddy-release-smoke-"));
  const executablePath =
    process.env.AIBUDDY_SMOKE_EXECUTABLE ||
    resolve(
      "packages/desktop/dist",
      platform === "mac"
        ? `${arch === "arm64" ? "mac-arm64" : "mac"}/AIbuddy.app/Contents/MacOS/AIbuddy`
        : "win-unpacked/AIbuddy.exe",
    );
  const env = {
    ...process.env,
    HOME: home,
    AIBUDDY_DATA_BASE_DIR: home,
    AIBUDDY_DESKTOP_HOME_DIR: home,
    AIBUDDY_DESKTOP_USER_DATA_DIR: join(home, "user-data"),
    AIBUDDY_DESKTOP_SESSION_DATA_DIR: join(home, "session"),
    AIBUDDY_DISABLE_FIXED_REMOTE_DEBUGGING_PORT: "1",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_RENDERER_URL;
  await mkdir(output, { recursive: true });
  let application, owner, browser;
  let logs = "";
  try {
    let page;
    const args = process.platform === "linux" ? ["--no-sandbox", "--disable-gpu"] : [];
    if (platform === "win") {
      // Windows 正式包刻意关闭 Node Inspector，_electron.launch 会一直等待该端口。
      // 只连接独立启动的成品渲染界面，保留发布包全部安全设置。
      const { PrelaunchedElectronOwner } = require("tsx/cjs/api").require(
        "../../packages/desktop/test/e2e/helpers/e2e-prelaunched-electron.ts",
        __filename,
      );
      const profileDirectory = env.AIBUDDY_DESKTOP_USER_DATA_DIR;
      delete env.NODE_OPTIONS;
      delete env.AIBUDDY_DESKTOP_USER_DATA_DIR;
      delete env.AIBUDDY_DESKTOP_SESSION_DATA_DIR;
      env.AIBUDDY_DESKTOP_USE_ELECTRON_DEFAULT_USER_DATA = "1";
      env.USERPROFILE = home;
      owner = new PrelaunchedElectronOwner({
        binary: executablePath,
        args,
        cwd: home,
        environment: env,
        profileDirectory,
        logDirectory: join(output, "smoke-win-launch"),
        startupTimeoutMs: 90_000,
      });
      const { debuggerAddress } = await owner.start();
      browser = await chromium.connectOverCDP("http://" + debuggerAddress);
      const context = browser.contexts()[0];
      page = context.pages()[0] ?? (await context.waitForEvent("page", { timeout: 90_000 }));
    } else {
      application = await _electron.launch({
        executablePath,
        args,
        cwd: home,
        env,
        timeout: 90_000,
      });
      application.process().stderr.on("data", (chunk) => {
        logs = (logs + chunk).slice(-1_000_000);
      });
      page = await application.firstWindow();
    }
    await page.locator("[data-v4-draft-greeting]").waitFor({ state: "visible", timeout: 90_000 });
    const logo = page.locator('img[src*="aibuddy-icon"]');
    await logo.first().evaluate((image) => image.decode());
    const runtime = owner
      ? await runPackagedProbe(executablePath, home, env)
      : await application.evaluate(probeRuntime);
    assert.equal(runtime.name, "AIbuddy");
    assert.equal(runtime.version, require("../../package.json").version);
    assert.equal(runtime.packaged, true);
    assert.equal(runtime.arch, arch);
    assert.equal(runtime.sqlite, 1);
    assert.equal(runtime.terminal, true);
    const { OFFICECLI_RELEASE } = await import("../prepare-officecli.mjs");
    assert.equal(runtime.officeVersion, OFFICECLI_RELEASE);
    assert.deepEqual(runtime.officeFormats, ["docx", "xlsx", "pptx"]);
    await page.screenshot({ path: join(output, `smoke-${platform}-${arch}.png`) });
    await writeFile(
      join(output, `smoke-${platform}-${arch}.json`),
      JSON.stringify(runtime, null, 2),
    );
    console.log(`Packaged runtime passed: ${JSON.stringify(runtime)}`);
  } finally {
    if (owner) {
      try {
        await browser?.close();
      } finally {
        await owner.dispose();
      }
    } else {
      await application?.close();
      await writeFile(join(output, `smoke-${platform}-${arch}.log`), logs);
    }
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
