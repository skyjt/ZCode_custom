import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { BrowserWindow, ipcMain } from "electron";
import { z } from "zod";
import {
  DesktopCommandIds,
  PlatformChannels,
  remoteWorkspaceTrustIdentity,
  type DesktopCommandId,
  type UosFullAccessRequest,
} from "@aibuddy/shared";

const project = z
  .object({
    workspacePath: z.string().min(1).max(4096),
    workspaceIdentity: z.string().max(4096).optional(),
  })
  .strict();
const fullAccessCommand = z.discriminatedUnion("command", [
  z
    .object({
      command: z.literal(DesktopCommandIds.GetUosFullAccess),
      request: project,
    })
    .strict(),
  z
    .object({
      command: z.literal(DesktopCommandIds.SetUosFullAccess),
      request: project.extend({ enabled: z.boolean() }),
    })
    .strict(),
]);

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

async function projectFullAccess(
  { workspacePath, workspaceIdentity, enabled }: UosFullAccessRequest,
  uid: number,
): Promise<boolean> {
  const identity = workspaceIdentity?.trim() || workspacePath;
  if (
    !isAbsolute(workspacePath) ||
    workspacePath.includes("\0") ||
    identity.includes("\0") ||
    remoteWorkspaceTrustIdentity(identity, workspacePath) !== null
  )
    throw new Error("Invalid local workspace");
  const path = await realpath(workspacePath);
  if (!(await stat(path)).isDirectory()) throw new Error("Invalid workspace");
  const key = createHash("sha256")
    .update(JSON.stringify([path, identity]), "utf8")
    .digest("hex");
  const base = join(homedir(), ".aibuddy");
  const directory = join(base, "uos-full-access");
  for (const folder of [base, directory]) {
    if (enabled) {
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
    if (!info) return false;
    if (
      !info.isDirectory() ||
      info.uid !== uid ||
      (info.mode & 0o022) !== 0 ||
      (folder === directory && (info.mode & 0o777) !== 0o700)
    )
      throw new Error("Unsafe project access directory");
  }

  const file = join(directory, key + ".json");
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
        throw new Error("Unsafe project access file");
      if (enabled === undefined) {
        if (info.size > 32768) return false;
        const raw = await existing.readFile("utf8");
        try {
          const value = JSON.parse(raw);
          return (
            value?.version === 1 &&
            value.enabled === true &&
            value.path === path &&
            value.identity === identity
          );
        } catch {
          return false;
        }
      }
    } finally {
      await existing.close();
    }
  }
  if (!enabled) {
    if (existing) await unlink(file);
    return false;
  }
  const tmp = join(directory, randomUUID() + ".tmp");
  try {
    await writeFile(tmp, JSON.stringify({ version: 1, enabled: true, path, identity }), {
      mode: 0o600,
      flag: "wx",
    });
    await rename(tmp, file);
    return true;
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
      payload === DesktopCommandIds.GetUosFullAccess ||
      payload === DesktopCommandIds.SetUosFullAccess
    ) {
      const parsed = fullAccessCommand.safeParse(payload);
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
        process.env.XDG_SESSION_TYPE !== "x11" ||
        !/^:[0-9]+(?:\.[0-9]+)?$/.test(process.env.DISPLAY ?? "") ||
        ["WAYLAND_DISPLAY", "SSH_CLIENT", "SSH_CONNECTION", "SSH_TTY"].some(
          (key) => process.env[key],
        ) ||
        !options.windowWorkspaceMap.get(senderWindow.id)?.has(parsed.data.request.workspacePath)
      ) {
        throw new Error("Local X11 workspace required");
      }
      // 同一主进程按 IPC 接收顺序串行执行，防止异步写入晚于撤销命令落盘。
      const next = pending.then(() => projectFullAccess(parsed.data.request, uid));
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
