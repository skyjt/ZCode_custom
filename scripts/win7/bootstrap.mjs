import { mkdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { app, dialog } from "electron";
import { configureWin7Environment, configureOfflineTools } from "./win7-environment.mjs";
import {
  migrateWin7Data,
  MigrationCancelledError,
  withLegacyInstanceLock,
  migrateLegacyEnvironment,
  migrateLegacyWindowsShell,
} from "./legacy-migration.mjs";
import helpers from "./legacy-data.cjs";

// 在 ESM main 导入前完成隔离，避免静态导入先捕获正式版的数据路径；保留系统 HOME 给 Git/SSH。
const appData = app.getPath("appData");
app.commandLine.appendSwitch("force-prefers-reduced-motion");
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");

async function confirmKeepExisting(pairs) {
  const details = pairs.map(
    ({ source, destination }) => `现有目录　${destination}\n旧版目录　${source}`,
  );
  const message = [
    "以下位置已经有 aibuddy7se 数据。是否使用现有目录继续启动？",
    ...details,
    "确定：使用列出的现有目录。对应的旧版文件保留在原处，不合并。其他可迁移的数据仍会迁入。",
    "取消：保留两边的数据并退出。",
  ].join("\n\n");
  // 协议注册要求 Electron 在 ready 前完成迁移。这时使用 Win7 自带的系统对话框，路径只作为数据传入。
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$choice = [Windows.Forms.MessageBox]::Show($env:AIBUDDY7SE_MIGRATION_MESSAGE, 'aibuddy7se 数据迁移', [Windows.Forms.MessageBoxButtons]::OKCancel, [Windows.Forms.MessageBoxIcon]::Question, [Windows.Forms.MessageBoxDefaultButton]::Button2)
if ($choice -eq [Windows.Forms.DialogResult]::OK) { [Console]::Write('keep') } else { [Console]::Write('cancel') }`;
  const { stdout } = await promisify(execFile)(
    join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-STA",
      "-EncodedCommand",
      Buffer.from(script, "utf16le").toString("base64"),
    ],
    {
      windowsHide: true,
      encoding: "utf8",
      env: { ...process.env, AIBUDDY7SE_MIGRATION_MESSAGE: message },
    },
  );
  if (stdout.trim() === "cancel") return false;
  if (stdout.trim() !== "keep") throw new Error("未能读取数据迁移选择，请重新启动。");
  return true;
}

// Electron 会等待 ESM 入口的顶层 await；CJS 中动态导入可能晚于 ready，导致协议注册失败。
try {
  console.info("[win7-bootstrap] migration starting");
  await withLegacyInstanceLock(app, appData, () =>
    migrateWin7Data({
      userHome: homedir(),
      agentHome: process.env.HOME?.trim() || process.env.USERPROFILE?.trim() || homedir(),
      appData,
      confirmKeepExisting,
      helpers,
    }),
  );
  console.info("[win7-bootstrap] migration complete");
  await migrateLegacyWindowsShell();
  migrateLegacyEnvironment(process.env);
  const home = configureWin7Environment(process.env, undefined, appData);
  configureOfflineTools(process.resourcesPath);
  await mkdir(home, { recursive: true });
  console.info("[win7-bootstrap] loading application");
  await import("./main/index.js");
} catch (error) {
  if (error instanceof MigrationCancelledError) {
    app.exit(0);
  } else {
    console.error("[win7-bootstrap]", error);
    dialog.showErrorBox("aibuddy7se 启动失败", `旧数据已保留，未进入应用。\n${error.message}`);
    app.exit(1);
  }
}
