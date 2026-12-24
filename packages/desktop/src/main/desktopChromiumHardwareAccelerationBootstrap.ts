import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

interface ChromiumHardwareAccelerationApp {
  disableHardwareAcceleration(): void;
}

export function resolveChromiumHardwareAccelerationSettingsFile(
  homePath: string = homedir(),
): string {
  return join(homePath, ".aibuddy", "v2", "setting.json");
}

export function extractBootstrapChromiumHardwareAccelerationEnabled(rawValue: unknown): boolean {
  if (!rawValue || typeof rawValue !== "object" || Array.isArray(rawValue)) {
    return true;
  }

  const enabled = (
    rawValue as {
      desktopChromiumHardwareAccelerationEnabled?: unknown;
    }
  ).desktopChromiumHardwareAccelerationEnabled;
  return typeof enabled === "boolean" ? enabled : true;
}

function readBootstrapChromiumHardwareAccelerationEnabledFromDisk(
  settingsFile: string = resolveChromiumHardwareAccelerationSettingsFile(),
): boolean {
  if (!existsSync(settingsFile)) {
    return true;
  }

  try {
    const raw = readFileSync(settingsFile, "utf-8");
    return extractBootstrapChromiumHardwareAccelerationEnabled(JSON.parse(raw));
  } catch {
    return true;
  }
}

export function applyEarlyChromiumHardwareAccelerationBootstrap(
  app: ChromiumHardwareAccelerationApp,
  rawSettings?: unknown,
): boolean {
  const enabled =
    rawSettings === undefined
      ? readBootstrapChromiumHardwareAccelerationEnabledFromDisk()
      : extractBootstrapChromiumHardwareAccelerationEnabled(rawSettings);
  if (!enabled) {
    // Electron 只能在 app ready 前关闭 Chromium 硬件加速。
    // 因此设置页保存后必须在下一次 main 进程最早期读取并应用，不能等到 whenReady。
    app.disableHardwareAcceleration();
  }
  return enabled;
}

type DesktopChromiumSwitches = Pick<
  Electron.CommandLine,
  "getSwitchValue" | "hasSwitch" | "removeSwitch" | "appendSwitch"
>;

export function applyDesktopHeapGrowthDefault(commandLine: DesktopChromiumSwitches): void {
  const flags = commandLine.getSwitchValue("js-flags");
  // V8 同时接受连字符和下划线。显式指定 0 也表示调用方选择，不能用默认值覆盖。
  if (/(?:^|\s)--?heap[-_]growing[-_]percent(?=$|[=\s])/.test(flags)) return;

  // Chromium 对同名开关只取最后一个值。保留原参数，合并后仅写一次，
  // 让普通启动也能减少长会话中渲染进程的堆增长余量。
  const defaultFlag = "--heap-growing-percent=25";
  if (commandLine.hasSwitch("js-flags")) commandLine.removeSwitch("js-flags");
  commandLine.appendSwitch("js-flags", flags ? `${flags} ${defaultFlag}` : defaultFlag);
}
