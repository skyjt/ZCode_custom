/** 未配置采集端点时没有客户端，各发送入口不排队。 */
export type DesktopTelemetryClient = typeof import("@arms/rum-electron").default | undefined;
