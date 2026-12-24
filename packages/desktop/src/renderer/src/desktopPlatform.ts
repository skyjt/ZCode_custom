import { recordArmsCustomEventForE2E } from "@aibuddy/ui";
import {
  DesktopCommandIds,
  buildLocalMediaPreviewUrl,
  resolveLocaleFromLanguageTag,
  unwrapRemoteWorkspaceBindResult,
  type IPlatformService,
} from "@aibuddy/shared";

import { desktopBrowserPlatformBridge } from "./desktopBrowserPlatformBridge.js";
import { registerAppControlNavigationHandler } from "#src/app-control-navigation/renderer.js";
import { createDesktopPluginSandboxPlatform } from "./plugin-sandbox/desktopPluginSandboxPlatform.js";

export function createDesktopPlatform(options: {
  isLocalDevelopmentRuntime: boolean;
}): IPlatformService {
  return {
    onAppControlNavigation: (handler) =>
      registerAppControlNavigationHandler(
        {
          subscribe: (listener) => window.aibuddy.onAppControlNavigationMessage(listener),
          register: (generation) =>
            window.aibuddy.sendAppControlNavigation({ type: "register", generation }),
          unregister: (generation) =>
            window.aibuddy.sendAppControlNavigation({ type: "unregister", generation }),
          reply: (message) => window.aibuddy.sendAppControlNavigation({ type: "result", ...message }),
        },
        handler,
        crypto.randomUUID(),
      ),
    canSelectFilePath: true,
    canOpenLocalFiles: true,
    pluginSandbox: createDesktopPluginSandboxPlatform(),
    createLocalMediaPreviewUrl: buildLocalMediaPreviewUrl,
    isLocalDevelopmentRuntime: options.isLocalDevelopmentRuntime,
    selectDirectory: () => window.aibuddy.selectDirectory(),
    updateDataBaseDir: (dataBaseDir) => window.aibuddy.updateDataBaseDir(dataBaseDir),
    selectDirectories: () => window.aibuddy.selectDirectories(),
    selectFile: () => window.aibuddy.selectFile(),
    selectFiles: () => window.aibuddy.selectFiles?.() ?? Promise.resolve([]),
    createTempTextAttachment: (payload) => window.aibuddy.createTempTextAttachment(payload),
    materializeWorkflowArtifactFile: (payload) =>
      window.aibuddy.materializeWorkflowArtifactFile(payload),
    onRemoteConnectionLog: (handler) => window.aibuddy.onRemoteConnectionLog(handler),
    onRemoteSessionClosed: (handler) => window.aibuddy.onRemoteSessionClosed(handler),
    // Source 自动重连会替换 logical session；统一由 preload bridge 转发换代事件。
    onRemoteSessionReconnected: (handler) =>
      window.aibuddy.onRemoteSessionReconnected?.(handler) ?? (() => {}),
    activateOrSetWorkspace: (path) =>
      window.aibuddy.activateOrSetWorkspace?.(path) ?? Promise.resolve({ activated: false }),
    connectRemote: (remoteOptions, requestId, context) =>
      window.aibuddy.connectRemote(remoteOptions, requestId, context),
    requestSourceSettingsAttachment: (sourceServerId) =>
      window.aibuddy.requestSourceSettingsAttachment?.(sourceServerId) ??
      Promise.reject(new Error("Source settings attachment bridge unavailable")),
    cancelPendingRemoteConnection: (requestId) =>
      window.aibuddy.cancelPendingRemoteConnection?.(requestId) ?? Promise.resolve(),
    bindRemoteWorkspaceSessionContext: async (context) => {
      if (!window.aibuddy.bindRemoteWorkspaceSessionContext) {
        throw new Error("Desktop bindRemoteWorkspaceSessionContext bridge unavailable");
      }
      // preload 返回结构化结果，在页面一侧还原错误才能保留 code/retryable。
      return unwrapRemoteWorkspaceBindResult(
        await window.aibuddy.bindRemoteWorkspaceSessionContext(context),
      );
    },
    startWebRemoteControl: (context) => window.aibuddy.startWebRemoteControl(context),
    stopWebRemoteControl: () => window.aibuddy.stopWebRemoteControl(),
    getWebRemoteControlStatus: () => window.aibuddy.getWebRemoteControlStatus(),
    onWebRemoteControlStatusChanged: (handler) =>
      window.aibuddy.onWebRemoteControlStatusChanged?.(handler) ?? (() => {}),
    disposeRemoteSession: (sessionId) => window.aibuddy.disposeRemoteSession(sessionId),
    isDockerAvailable: () => window.aibuddy.isDockerAvailable(),
    listWSLDistros: () => window.aibuddy.listWSLDistros(),
    listDockerContainers: () => window.aibuddy.listDockerContainers(),
    listSSHConfigAliases: () => window.aibuddy.listSSHConfigAliases(),
    loadMcpFromUserDirectory: (payload) => window.aibuddy.loadMcpFromUserDirectory(payload),
    saveMcpToUserDirectory: (payload) => window.aibuddy.saveMcpToUserDirectory(payload),
    migrateLegacyCommonMcp: (payload) => window.aibuddy.migrateLegacyCommonMcp(payload),
    openExternal: (url) => window.aibuddy.openExternal(url),
    openFeedback: () => window.aibuddy.executeDesktopCommand(DesktopCommandIds.OpenFeedback),
    openCommunity: () => window.aibuddy.executeDesktopCommand(DesktopCommandIds.OpenCommunity),
    canOpenCommunity: (locale) => window.aibuddy.canOpenCommunity(locale),
    openInFileManager: (path) => window.aibuddy.openInFileManager(path),
    openExternalFile: (path) => window.aibuddy.openExternalFile(path),
    openCuaPermissionOnboarding: window.aibuddy.openCuaPermissionOnboarding
      ? (permissionOptions) =>
          window.aibuddy.openCuaPermissionOnboarding?.(permissionOptions) ??
          Promise.resolve({ success: false, error: "not_supported" })
      : undefined,
    prepareCuaHelperPermissionDrag: window.aibuddy.prepareCuaHelperPermissionDrag
      ? () =>
          window.aibuddy.prepareCuaHelperPermissionDrag?.() ??
          Promise.resolve({ success: false, error: "not_supported" })
      : undefined,
    startCuaHelperPermissionDrag: window.aibuddy.startCuaHelperPermissionDrag
      ? () => window.aibuddy.startCuaHelperPermissionDrag?.()
      : undefined,
    notifyWebRemoteControlAuthStateChanged: (change) =>
      window.aibuddy.notifyWebRemoteControlAuthStateChanged(change),
    registerOAuthState: (payload) => window.aibuddy.registerOAuthState(payload),
    onOAuthCallback: (callback) => window.aibuddy.onOAuthCallback(callback),
    onPaymentCallback: (callback) => window.aibuddy.onPaymentCallback(callback),
    onShareImport: (callback) => window.aibuddy.onShareImport?.(callback) ?? (() => {}),
    notifyRendererReady: () => window.aibuddy.notifyRendererReady(),
    syncTelemetryContext: (context) => window.aibuddy.syncTelemetryContext(context),
    reportTelemetryEvent: (payload) => window.aibuddy.reportTelemetryEvent(payload),
    reportArmsCustomEvent: (payload) => {
      recordArmsCustomEventForE2E(payload);
      return window.aibuddy.reportArmsCustomEvent(payload);
    },
    getRendererActionTraceConfig: window.aibuddy.getRendererActionTraceConfig
      ? () => window.aibuddy.getRendererActionTraceConfig!()
      : undefined,
    onRendererActionTraceConfigChanged: window.aibuddy.onRendererActionTraceConfigChanged
      ? (callback) => window.aibuddy.onRendererActionTraceConfigChanged!(callback)
      : undefined,
    reportLocalTtftBatch: (batch) => window.aibuddy.reportLocalTtftBatch(batch),
    reportRendererActionTraceBatch: window.aibuddy.reportRendererActionTraceBatch
      ? (batch) => window.aibuddy.reportRendererActionTraceBatch!(batch)
      : undefined,
    reportRendererHeapSample: window.aibuddy.reportRendererHeapSample
      ? (sample) => window.aibuddy.reportRendererHeapSample!(sample)
      : undefined,
    showTaskNotification: (payload) => window.aibuddy.showTaskNotification(payload),
    // 扩展的系统通知（§18.1 H8）：只有桌面实现；Web 与手机远控没有这两个方法，Renderer 按 unsupported 处理。
    showExtensionNotification: (payload) => window.aibuddy.showExtensionNotification(payload),
    onExtensionNotificationClick: (handler) => window.aibuddy.onExtensionNotificationClick(handler),
    syncWindowTabs: (paths) => window.aibuddy.syncWindowTabs(paths),
    syncWebRemoteControlWorkspaces: (workspaces) =>
      window.aibuddy.syncWebRemoteControlWorkspaces?.(workspaces),
    onWebRemoteControlReconnectWorkspace: (handler) =>
      window.aibuddy.onWebRemoteControlReconnectWorkspace?.(handler) ?? (() => {}),
    onWebRemoteControlRendererAction: (handler) =>
      window.aibuddy.onWebRemoteControlRendererAction?.(handler) ?? (() => {}),
    syncWindowUnreadCount: (count) => window.aibuddy.syncWindowUnreadCount(count),
    syncActiveTaskSession: (sessionId) => window.aibuddy.syncActiveTaskSession(sessionId),
    syncAppSettings: (patch) => window.aibuddy.syncAppSettings?.(patch),
    // 桥缺失（旧 preload 升级窗口）时按 supported 兜底，与 Windows 现状一致，设置开关可用。
    getCloseToTrayCapability: () =>
      window.aibuddy.getCloseToTrayCapability?.() ??
      Promise.resolve({ supported: true, gnomeLikeWithoutTray: false }),
    setShortcutRecordingActive: (active) => window.aibuddy.setShortcutRecordingActive?.(active),
    onFocusTab: (handler) => window.aibuddy.onFocusTab(handler),
    onNewTab: (handler) => window.aibuddy.onNewTab(handler),
    onCloseActiveContextRequest: (handler) =>
      window.aibuddy.onCloseActiveContextRequest?.(handler) ?? (() => {}),
    onOpenBrowserUrl: (handler) => window.aibuddy.onOpenBrowserUrl?.(handler) ?? (() => {}),
    onEmbeddedBrowserPermissionPrompt: (handler) =>
      window.aibuddy.onEmbeddedBrowserPermissionPrompt?.(handler) ?? (() => {}),
    resolveEmbeddedBrowserPermissionPrompt: (request) =>
      window.aibuddy.resolveEmbeddedBrowserPermissionPrompt?.(request),
    getEmbeddedBrowserSitePermissions: () =>
      window.aibuddy.getEmbeddedBrowserSitePermissions?.() ?? Promise.resolve({}),
    setEmbeddedBrowserSitePermission: (request) =>
      window.aibuddy.setEmbeddedBrowserSitePermission?.(request) ?? Promise.resolve({}),
    clearEmbeddedBrowserSitePermissions: () =>
      window.aibuddy.clearEmbeddedBrowserSitePermissions?.() ?? Promise.resolve({}),
    resetEmbeddedBrowserSitePermission: (request) =>
      window.aibuddy.resetEmbeddedBrowserSitePermission?.(request) ?? Promise.resolve({}),
    onBrowserViewScreenshotSurfacePrepare: (handler) =>
      window.aibuddy.onBrowserViewScreenshotSurfacePrepare?.(handler) ?? (() => {}),
    onBrowserViewScreenshotSurfaceRelease: (handler) =>
      window.aibuddy.onBrowserViewScreenshotSurfaceRelease?.(handler) ?? (() => {}),
    browserViewScreenshotSurfaceReady: (payload) =>
      window.aibuddy.browserViewScreenshotSurfaceReady?.(payload),
    ...desktopBrowserPlatformBridge,
    onNewTask: (handler) => window.aibuddy.onNewTask(handler),
    onOpenWorkspace: (handler) => {
      // 开发态或升级后的旧窗口可能仍运行未暴露 onOpenWorkspace 的 preload，
      // renderer 直接调用会在启动时崩溃。这里和 activateOrSetWorkspace 一样做兼容兜底，
      // 缺少该 bridge 时只禁用原生菜单回调，不影响应用继续打开。
      return window.aibuddy.onOpenWorkspace?.(handler) ?? (() => {});
    },
    onOpenWorkspacePath: (handler) => window.aibuddy.onOpenWorkspacePath?.(handler) ?? (() => {}),
    onOpenAttachmentPaths: (handler) => window.aibuddy.onOpenAttachmentPaths?.(handler) ?? (() => {}),
    onOpenFeedbackDialog: (handler) => window.aibuddy.onOpenFeedbackDialog?.(handler) ?? (() => {}),
    onOpenTicketsPanel: (handler) => window.aibuddy.onOpenTicketsPanel?.(handler) ?? (() => {}),
    onWindowFullscreenChanged: (handler) => window.aibuddy.onWindowFullscreenChanged(handler),
    getDesktopWindowChromeState: window.aibuddy.getDesktopWindowChromeState
      ? () => window.aibuddy.getDesktopWindowChromeState!()
      : undefined,
    onDesktopWindowChromeStateChanged: window.aibuddy.onDesktopWindowChromeStateChanged
      ? (handler) => window.aibuddy.onDesktopWindowChromeStateChanged!(handler)
      : undefined,
    getWindowControlsOverlayMetrics: () => window.aibuddy.getWindowControlsOverlayMetrics?.() ?? null,
    onWindowControlsOverlayChanged: (handler) =>
      window.aibuddy.onWindowControlsOverlayChanged?.(handler) ?? (() => {}),
    getDesktopZoomLevel: () =>
      window.aibuddy.getDesktopZoomLevel?.() ?? Promise.resolve({ zoomLevel: 0 }),
    onDesktopZoomLevelChanged: (handler) =>
      window.aibuddy.onDesktopZoomLevelChanged?.(handler) ?? (() => {}),
    onTaskNotificationClick: (handler) => window.aibuddy.onTaskNotificationClick(handler),
    exportLogs: () => window.aibuddy.exportLogs(),
    captureWindowScreenshot: () =>
      window.aibuddy.captureWindowScreenshot?.() ?? Promise.resolve(null),
    onUpdateReady: (callback) => window.aibuddy.onUpdateReady(callback),
    onUpdateCheckResult: (callback) => window.aibuddy.onUpdateCheckResult(callback),
    onUpdateStateChanged: (callback) => window.aibuddy.onUpdateStateChanged?.(callback) ?? (() => {}),
    getUpdateState: () =>
      window.aibuddy.getUpdateState?.() ?? Promise.resolve({ kind: "idle", enabled: true }),
    downloadUpdate: () => window.aibuddy.downloadUpdate?.() ?? Promise.resolve(),
    cancelUpdateDownload: () => window.aibuddy.cancelUpdateDownload?.() ?? Promise.resolve(),
    openUpdateStatusWindow: () => window.aibuddy.openUpdateStatusWindow?.() ?? Promise.resolve(),
    getAutoUpdatePreferences: () =>
      window.aibuddy.getAutoUpdatePreferences?.() ??
      Promise.resolve({ autoDownloadAndInstallUpdates: false }),
    setAutoDownloadAndInstallUpdates: (enabled) =>
      window.aibuddy.setAutoDownloadAndInstallUpdates?.(enabled) ?? Promise.resolve(),
    getDesktopSessionActivity: () =>
      window.aibuddy.getDesktopSessionActivity?.() ??
      Promise.resolve({ runningAgentSessionCount: 0 }),
    getAIbuddyStdioTapDevState: () =>
      window.aibuddy.getAIbuddyStdioTapDevState?.() ??
      Promise.resolve({ enabled: false, visible: false, logDir: "", statePath: "" }),
    executePreinstalledToolsCommand: (command) =>
      window.aibuddy.executePreinstalledToolsCommand!(command),
    getPreinstalledToolsState: () => window.aibuddy.getPreinstalledToolsState!(),
    onPreinstalledToolsState: (callback) =>
      window.aibuddy.onPreinstalledToolsState?.(callback) ?? (() => {}),
    onSettingsChanged: (callback) => window.aibuddy.onSettingsChanged?.(callback) ?? (() => {}),
    onApplicationLocaleChanged: (callback) =>
      window.aibuddy.onApplicationLocaleChanged?.(callback) ?? (() => {}),
    onPostUpdateReleaseNotes: (callback) => window.aibuddy.onPostUpdateReleaseNotes(callback),
    acknowledgePostUpdateReleaseNotes: (version) =>
      window.aibuddy.acknowledgePostUpdateReleaseNotes(version),
    skipUpdateVersion: (version) => window.aibuddy.skipUpdateVersion?.(version) ?? Promise.resolve(),
    quitAndInstallUpdate: () => window.aibuddy.quitAndInstallUpdate(),
    getInstalledEditors: (filePath) => window.aibuddy.getInstalledEditors(filePath),
    getFileApplications: (target) => window.aibuddy.getFileApplications(target),
    openFileWithApplication: (applicationId, target) =>
      window.aibuddy.openFileWithApplication(applicationId, target),
    getApplicationIcon: (bundleId) =>
      window.aibuddy.getApplicationIcon?.(bundleId) ?? Promise.resolve(null),
    openInEditor: (editorId, path, editorOptions) =>
      window.aibuddy.openInEditor(editorId, path, editorOptions),
    executeDesktopCommand: (command, request) =>
      window.aibuddy.executeDesktopCommand(command, request),
    setApplicationLocale: (locale) => window.aibuddy.setApplicationLocale(locale),
    setReplyLanguage: (language) => window.aibuddy.setReplyLanguage(language),
    getSystemLocale: () =>
      window.aibuddy.getSystemLocale?.() ??
      Promise.resolve(resolveLocaleFromLanguageTag(navigator.language)),
    getSystemLanguageTag: () =>
      window.aibuddy.getSystemLanguageTag?.() ?? Promise.resolve(navigator.language || null),
    setTitleBarTheme: (theme) => window.aibuddy.setTitleBarTheme(theme),
    getDeviceId: () =>
      (window as Window & { __AIBUDDY_DEVICE_ID__?: string }).__AIBUDDY_DEVICE_ID__ ?? "",
  };
}
