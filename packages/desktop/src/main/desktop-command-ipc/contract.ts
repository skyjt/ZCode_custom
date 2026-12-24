import type { registerDesktopCommandIpcHandler } from "../desktopCommandIpc.js";

/** Desktop 主进程启动时注册一次。工作区映射由当前窗口的本地标签页同步维护。 */
export interface DesktopCommandIpcContract {
  registerDesktopCommandIpcHandler: typeof registerDesktopCommandIpcHandler;
}
