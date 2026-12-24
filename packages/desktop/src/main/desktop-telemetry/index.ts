import type { DesktopTelemetryClient } from "./contract.js";
import { AIBUDDY_ARMS_RUM_ENDPOINT } from "@aibuddy/shared";

// 禁用上报时仍静态加载 SDK 会在启动期占用内存。所有发送入口共用这个判断，
// 保留本地诊断，且不会在缺少收集端点时向未初始化的客户端积压事件。
const armsRum: DesktopTelemetryClient = AIBUDDY_ARMS_RUM_ENDPOINT
  ? (await import("@arms/rum-electron")).default
  : undefined;

export default armsRum;
