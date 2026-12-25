import type { registerDesktopCommandIpcHandler } from "../desktopCommandIpc.js";

/** Desktop 主进程启动时注册一次。窗口映射用于确认桌面窗口来源，允许空标签页。 */
export interface DesktopCommandIpcContract {
  registerDesktopCommandIpcHandler: typeof registerDesktopCommandIpcHandler;
}
