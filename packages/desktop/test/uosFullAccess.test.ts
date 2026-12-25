import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopCommandIds, PlatformChannels } from "@aibuddy/shared";
import { registerDesktopCommandIpcHandler } from "#src/main/desktopCommandIpc.js";

const handle = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({
  ipcMain: { handle },
  BrowserWindow: {
    fromWebContents: (webContents: unknown) => ({ id: 1, webContents }),
  },
}));

describe.runIf(process.platform === "linux" && process.arch === "x64" && process.getuid?.() !== 0)(
  "UOS local desktop commands",
  () => {
    const get = DesktopCommandIds.GetUosComputerUse;
    const set = DesktopCommandIds.SetUosComputerUse;
    const folders = new Set<string>();
    let home: string;
    let workspacePath: string;
    let directory: string;
    let marker: string;
    const sender = { mainFrame: {} };
    const event = { sender, senderFrame: sender.mainFrame };
    let invoke: (source: unknown, payload: unknown) => Promise<unknown>;
    const executeDesktopCommand = vi.fn(async () => "old");
    const run = (command: string, extra: Record<string, unknown> = {}) =>
      invoke(event, { command, request: { scope: "local-desktop", ...extra } });
    beforeEach(async () => {
      home = await mkdtemp(join(tmpdir(), "uos-trust-"));
      workspacePath = join(home, "工作目录");
      await mkdir(workspacePath);
      directory = join(home, ".aibuddy", "uos-full-access");
      marker = join(directory, "desktop.json");
      vi.stubEnv("HOME", home);
      vi.stubEnv("DISPLAY", ":890");
      vi.stubEnv("XDG_SESSION_TYPE", "x11");
      for (const k of ["WAYLAND_DISPLAY", "SSH_CLIENT", "SSH_CONNECTION", "SSH_TTY"])
        vi.stubEnv(k, undefined);
      handle.mockClear();
      folders.clear();
      // 无项目也会同步空标签页集合。
      registerDesktopCommandIpcHandler({
        executeDesktopCommand,
        logger: { warn: vi.fn() },
        windowWorkspaceMap: new Map([[1, folders]]),
      });
      expect(handle.mock.calls[0][0]).toBe(PlatformChannels.ExecuteDesktopCommand);
      invoke = handle.mock.calls[0][1];
    });
    afterEach(async () => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
      await rm(home, { force: true, recursive: true });
    });
    it("enables local control without a project and always reopens in task mode", async () => {
      expect(await invoke(event, DesktopCommandIds.GetCuaOsSupport)).toBe("old");
      expect(await run(get)).toBe("off");
      await expect(run(set, { mode: "full" })).rejects.toThrow();
      expect(await run(set, { mode: "task" })).toBe("task");
      expect(await run(set, { mode: "full" })).toBe("full");
      folders.add(workspacePath);
      expect(await run(get)).toBe("full");
      expect((await stat(directory)).mode & 0o777).toBe(0o700);
      expect((await stat(marker)).mode & 0o777).toBe(0o600);
      expect(JSON.parse(await readFile(marker, "utf8"))).toEqual({
        version: 2,
        scope: "local-desktop",
        mode: "full",
      });
      expect(await readdir(workspacePath)).toEqual([]);
      expect(await run(set, { mode: "off" })).toBe("off");
      expect(await readdir(directory)).toEqual([]);
      expect(await run(set, { mode: "task" })).toBe("task");
      expect(await run(get)).toBe("task");
    });
    it("does not inherit old project grants", async () => {
      const oldKey = createHash("sha256")
        .update(JSON.stringify([workspacePath, workspacePath]))
        .digest("hex");
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const legacy = JSON.stringify({
        version: 1,
        path: workspacePath,
        identity: workspacePath,
        enabled: true,
      });
      await writeFile(join(directory, oldKey + ".json"), legacy, { mode: 0o600 });
      expect(await run(get)).toBe("off");
      await writeFile(marker, legacy, { mode: 0o600 });
      await expect(run(get)).rejects.toThrow();
      await expect(run(set, { mode: "full" })).rejects.toThrow();
      expect(await run(set, { mode: "off" })).toBe("off");
    });
    it("rejects a nonlocal request, a guest or invalid input", async () => {
      for (const extra of [
        { workspaceIdentity: "remote:ssh:host:22:user:/dir" },
        { workspacePath: home },
        { enabled: 1 },
        { remoteSessionId: "x" },
        { workspacePath },
        { scope: "remote" },
        { mode: "all" },
      ]) {
        await expect(run(set, { mode: "task", ...extra })).rejects.toThrow();
      }
      await expect(run(set)).rejects.toThrow();
      await expect(run(get, { enabled: true })).rejects.toThrow();
      await expect(
        invoke(
          { ...event, senderFrame: {} },
          { command: set, request: { scope: "local-desktop", mode: "task" } },
        ),
      ).rejects.toThrow();
      vi.stubEnv("SSH_CONNECTION", "remote");
      await expect(run(set, { mode: "task" })).rejects.toThrow();
      expect(await readdir(home)).toEqual(["工作目录"]);
    });
    it("does not follow links or trust malformed or exposed markers", async () => {
      await run(set, { mode: "task" });
      await writeFile(marker, "bad JSON");
      await expect(run(get)).rejects.toThrow();
      await chmod(marker, 0o644);
      await expect(run(get)).rejects.toThrow();
      await chmod(marker, 0o600);
      await link(marker, join(home, "copy"));
      await expect(run(set, { mode: "task" })).rejects.toThrow();
      await rm(marker);
      await symlink(join(home, "copy"), marker);
      await expect(run(set, { mode: "task" })).rejects.toThrow();
      expect(await readFile(join(home, "copy"), "utf8")).toBe("bad JSON");
    });
    it("refuses a linked storage directory", async () => {
      await symlink(workspacePath, join(home, ".aibuddy"));
      await expect(run(set, { mode: "task" })).rejects.toThrow();
      expect(await readdir(workspacePath)).toEqual([]);
    });
    it("matches Python across local projects, rejects remote identities and revokes globally", async () => {
      const second = join(home, "另一个项目");
      await mkdir(second);
      folders.add(second);
      const readFromTool = async (path: string, identity: string) => {
        const result = await promisify(execFile)(
          "/usr/bin/python3",
          [
            "-I",
            "-B",
            "-S",
            "-c",
            "import sys; sys.path.insert(0,sys.argv[1]); from vision_tools import full_access_allowed; print(full_access_allowed(sys.argv[2],sys.argv[3]))",
            fileURLToPath(new URL("../resources/uos-desktop", import.meta.url)),
            path,
            identity,
          ],
          { env: { HOME: home, LANG: "C.UTF-8" } },
        );
        return result.stdout.trim();
      };
      await run(set, { mode: "task" });
      expect(await readFromTool(workspacePath, workspacePath)).toBe("False");
      await run(set, { mode: "full" });
      expect(await readFromTool(workspacePath, workspacePath)).toBe("True");
      expect(await readFromTool(second, second)).toBe("True");
      expect(await readFromTool(second, " remote:broken ")).toBe("False");
      await run(set, { mode: "task" });
      expect(await readFromTool(workspacePath, workspacePath)).toBe("False");
      expect(await readFromTool(second, second)).toBe("False");
    });
    it("requires private storage belonging to the effective user", async () => {
      await run(set, { mode: "task" });
      await chmod(directory, 0o755);
      await expect(run(get)).rejects.toThrow();
      await chmod(directory, 0o700);
      const other = process.getuid!() + 1;
      vi.spyOn(process, "getuid").mockReturnValue(other);
      vi.spyOn(process, "geteuid").mockReturnValue(other);
      await expect(run(get)).rejects.toThrow();
    });
    it("refuses Wayland, nonlocal displays and malformed remote identities", async () => {
      await expect(
        run(set, { mode: "task", workspaceIdentity: "remote:broken" }),
      ).rejects.toThrow();
      vi.stubEnv("DISPLAY", "example:0");
      await expect(run(get)).rejects.toThrow();
      vi.stubEnv("DISPLAY", ":890");
      vi.stubEnv("XDG_SESSION_TYPE", "wayland");
      await expect(run(get)).rejects.toThrow();
    });
    it("serializes overlapping writes and revokes access", async () => {
      await Promise.all([
        run(set, { mode: "task" }),
        run(set, { mode: "full" }),
        run(set, { mode: "off" }),
      ]);
      expect(await run(get)).toBe("off");
    });
  },
);
