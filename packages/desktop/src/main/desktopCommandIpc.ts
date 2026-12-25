import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { BrowserWindow, ipcMain } from "electron";
import { z } from "zod";
import {
  DesktopCommandIds,
  isLocalUosX11,
  PlatformChannels,
  type DesktopCommandId,
  type UosComputerUseRequest,
} from "@aibuddy/shared";

const desktop = z.object({ scope: z.literal("local-desktop") }).strict();
const computerUseCommand = z.discriminatedUnion("command", [
  z.object({ command: z.literal(DesktopCommandIds.GetUosComputerUse), request: desktop }).strict(),
  z
    .object({
      command: z.literal(DesktopCommandIds.SetUosComputerUse),
      request: desktop.extend({ mode: z.enum(["off", "task", "full"]) }),
    })
    .strict(),
]);
const savedMode = desktop.extend({ version: z.literal(2), mode: z.enum(["task", "full"]) });

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function localComputerUse(
  { mode, scope }: UosComputerUseRequest,
  uid: number,
): Promise<NonNullable<UosComputerUseRequest["mode"]>> {
  // 原来的项目许可不能扩大为本机许可。新文件独立存储开关和授权，停用一次原子删除。
  const base = join(homedir(), ".aibuddy");
  const directory = join(base, "uos-full-access");
  for (const folder of [base, directory]) {
    if (mode === "task") {
      try {
        await mkdir(folder, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    const info = await lstat(folder).catch((error) => {
      if (missing(error)) return undefined;
      throw error;
    });
    if (!info) {
      if (mode === "full") throw new Error("Enable computer use first");
      return "off";
    }
    if (
      !info.isDirectory() ||
      info.uid !== uid ||
      (info.mode & 0o022) !== 0 ||
      (folder === directory && (info.mode & 0o777) !== 0o700)
    )
      throw new Error("Unsafe desktop access directory");
  }

  const file = join(directory, "desktop.json");
  // 仅打开普通私有文件，不能跟随其他用户放置的链接，也不能卡在命名管道上。
  const existing = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch((error) => {
    if (missing(error)) return undefined;
    throw error;
  });
  if (existing) {
    try {
      const info = await existing.stat();
      if (!info.isFile() || info.uid !== uid || info.nlink !== 1 || (info.mode & 0o777) !== 0o600)
        throw new Error("Unsafe desktop access file");
      if (mode === undefined || mode === "full") {
        if (info.size > 32768) throw new Error("Invalid desktop access setting");
        const current = savedMode.parse(JSON.parse(await existing.readFile("utf8")));
        if (!mode || current.mode === mode) return current.mode;
      }
    } finally {
      await existing.close();
    }
  } else if (mode === "full") {
    throw new Error("Enable computer use first");
  }
  if (!mode || mode === "off") {
    if (existing) await unlink(file);
    return "off";
  }
  const tmp = join(directory, randomUUID() + ".tmp");
  try {
    await writeFile(tmp, JSON.stringify({ version: 2, scope, mode }), {
      mode: 0o600,
      flag: "wx",
    });
    await rename(tmp, file);
    return mode;
  } finally {
    await unlink(tmp).catch((error) => {
      if (!missing(error)) throw error;
    });
  }
}

export function registerDesktopCommandIpcHandler(options: {
  executeDesktopCommand: (
    command: DesktopCommandId,
    senderWindow?: BrowserWindow | null,
  ) => Promise<unknown>;
  windowWorkspaceMap: Map<number, Set<string>>;
  logger: {
    warn: (...args: unknown[]) => void;
  };
}): void {
  let pending = Promise.resolve();
  ipcMain.handle(PlatformChannels.ExecuteDesktopCommand, async (event, payload: unknown) => {
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    if (
      typeof payload !== "string" ||
      payload === DesktopCommandIds.GetUosComputerUse ||
      payload === DesktopCommandIds.SetUosComputerUse
    ) {
      const parsed = computerUseCommand.safeParse(payload);
      const uid = process.getuid?.();
      if (
        !parsed.success ||
        !senderWindow ||
        senderWindow.webContents !== event.sender ||
        !event.senderFrame ||
        event.senderFrame !== event.sender.mainFrame ||
        process.platform !== "linux" ||
        process.arch !== "x64" ||
        !uid ||
        process.geteuid?.() !== uid ||
        !isLocalUosX11(process.env) ||
        !options.windowWorkspaceMap.has(senderWindow.id)
      ) {
        throw new Error("Local X11 desktop required");
      }
      // 同一主进程按 IPC 接收顺序串行执行，防止异步写入晚于撤销命令落盘。
      const next = pending.then(() => localComputerUse(parsed.data.request, uid));
      pending = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    }
    const isKnownCommand = (Object.values(DesktopCommandIds) as string[]).includes(payload);
    if (!isKnownCommand) {
      options.logger.warn("[desktop-command] invalid command:", payload);
      return;
    }
    return options.executeDesktopCommand(payload as DesktopCommandId, senderWindow);
  });
}
