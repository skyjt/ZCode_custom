import type { DesktopCommandIpcContract } from "./contract.js";

/** 使用平台已有的命令分发器、实时窗口映射和日志器。 */
export function exampleDesktopCommandIpc(
  adapter: DesktopCommandIpcContract,
  platform: Parameters<DesktopCommandIpcContract["registerDesktopCommandIpcHandler"]>[0],
): void {
  adapter.registerDesktopCommandIpcHandler({
    executeDesktopCommand: platform.executeDesktopCommand,
    windowWorkspaceMap: platform.windowWorkspaceMap,
    logger: platform.logger,
  });
}
