import { EventEmitter } from "node:events";
import { afterEach, expect, test, vi } from "vitest";
import { HostMessageTypes, InternalChannels } from "@aibuddy/shared";
import { resolveRpcLogLevel } from "../src/host/rpcLogLevel.js";
import { createHostLogRelay } from "../src/main/hostLogRelay.js";
import { createWindow } from "../src/main/desktopWindowLifecycle.js";
import {
  registerDesktopResourceTelemetry,
  stopDesktopResourceTelemetry,
} from "../src/main/desktopResourceTelemetry.js";

import {
  ingestHostNetworkObservations,
  noteWebRemoteRelayReconnect,
  registerDesktopNetworkTelemetry,
  stopDesktopNetworkTelemetry,
} from "../src/main/desktopNetworkTelemetry.js";
import { flushInterfaceNetworkStats } from "../src/main/networkTelemetryAggregator.js";

const probe = vi.hoisted(() => ({
  create: vi.fn(),
  sample: vi.fn(),
  device: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { isPackaged: true },
  BrowserWindow: { getAllWindows: () => [] },
  MessageChannelMain: class {
    port1 = { close: vi.fn() };
    port2 = { close: vi.fn() };
  },
}));
vi.mock("../src/main/desktopWindowChrome.js", () => ({ createBrowserWindow: probe.create }));
vi.mock("../src/main/desktopRuntimeEnv.js", () => ({ desktopRuntimeEnv: "production" }));
vi.mock("../src/main/desktopArmsCustomEvent.js", () => ({}));
vi.mock("../src/main/desktop-telemetry/index.js", () => ({ default: undefined }));
vi.mock("../src/main/desktopDarwinCloseBehavior.js", () => ({}));
vi.mock("../src/main/desktopWindowSize.js", () => ({}));
vi.mock("../src/main/unreadBadge.js", () => ({ createWindowsTaskbarOverlayApplier: vi.fn() }));
vi.mock("../src/main/resourceManagerWindow.js", () => ({
  registerMainApplicationWindow: vi.fn(),
  unregisterMainApplicationWindow: vi.fn(),
}));
vi.mock("../src/main/processResourceSampleSourceRegistry.js", () => ({
  PROCESS_RESOURCE_SAMPLE_SOURCES: [
    { id: "probe", sample: probe.sample, sampleDevice: probe.device },
  ],
}));
vi.mock("../src/main/databaseStartupRelay.js", () => ({
  getDatabaseStartupPortPayload: (host: { id: string }) => ({ databaseStartupId: host.id }),
}));

function windowFixture(patch?: Promise<Record<string, string>>) {
  const web = Object.assign(new EventEmitter(), {
    id: 1,
    postMessage: vi.fn(),
    executeJavaScript: vi.fn(async () => {}),
    isDestroyed: () => false,
  });
  let destroyed = false;
  const win = Object.assign(new EventEmitter(), {
    id: 33,
    webContents: web,
    isDestroyed: () => destroyed,
    show: vi.fn(),
    focus: vi.fn(),
  });
  probe.create.mockReturnValue(win);
  const map = new Map();
  const ports: { close: ReturnType<typeof vi.fn> }[] = [];
  const spawn = vi.fn((_win, _label, _init, onPortReady) => {
    const port = { close: vi.fn() };
    ports.push(port);
    const child = Object.assign(new EventEmitter(), {
      id: "startup-" + ports.length,
      postMessage: vi.fn(),
      pid: undefined as number | undefined,
    });
    child.on("exit", () => map.delete(web.id));
    if (onPortReady) onPortReady(port);
    else web.postMessage(InternalChannels.ServicePort, { databaseStartupId: child.id }, [port]);
    return child;
  });
  const dispose = vi.fn();
  const sync = vi.fn();
  createWindow({
    windowHostProcessMap: map,
    logger: { info: vi.fn(), warn: vi.fn() },
    spawnHostProcess: spawn,
    disposeHostProcess: dispose,
    runtimeProcessEnvPatchPromise: patch,
    runtimeProcessEnvFallbackPatch: {},
    currentReplyLanguage: () => "zh-CN",
    syncAutoUpdaterStateToWindow: sync,
    syncReadyUpdateToWindow: vi.fn(),
    syncPostUpdateReleaseNotesToWindow: vi.fn(),
    reattachRemoteWorkspaceSessionsForWindow: vi.fn(),
    webRemoteControlManager: { disposeWindow: vi.fn() },
    disposeRemoteWorkspaceSessionsForWindow: vi.fn(),
  } as unknown as Parameters<typeof createWindow>[0]);
  return {
    web,
    map,
    sync,
    spawn,
    dispose,
    ports,
    close() {
      destroyed = true;
      win.emit("closed");
    },
  };
}

afterEach(() => {
  stopDesktopResourceTelemetry();
  stopDesktopNetworkTelemetry();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

test("首次导航同步准备 Host，DOM 就绪前不交付端口，reload 只换连接", () => {
  const { web, map, spawn, sync, dispose, ports } = windowFixture();
  web.emit("did-navigate");
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(web.postMessage).not.toHaveBeenCalled();
  expect(sync).not.toHaveBeenCalled();
  web.emit("dom-ready");
  expect(web.postMessage).toHaveBeenCalledWith(
    InternalChannels.ServicePort,
    { databaseStartupId: "startup-1" },
    [ports[0]],
  );
  expect(sync).toHaveBeenCalledTimes(1);
  const child = map.get(web.id);
  child.pid = 200;
  web.emit("did-navigate");
  web.emit("dom-ready");
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(child.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: HostMessageTypes.AttachServicePort,
      clientMode: "desktop-continuous",
    }),
    [expect.any(Object)],
  );
  expect(dispose).not.toHaveBeenCalled();
});

test("环境晚于 DOM，连续就绪也只能把一次启动交给当前文档", async () => {
  const patch = Promise.withResolvers<Record<string, string>>();
  const { web, spawn, sync } = windowFixture(patch.promise);
  web.emit("did-navigate");
  web.emit("dom-ready");
  web.emit("dom-ready");
  expect(spawn).not.toHaveBeenCalled();
  patch.resolve({ LANG: "zh_CN" });
  await vi.waitFor(() => expect(sync).toHaveBeenCalledTimes(1));
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(spawn.mock.calls[0][2].runtimeProcessEnvPatch).toEqual({ LANG: "zh_CN" });
  expect(web.postMessage).toHaveBeenCalledTimes(1);
});

test("第二次导航提交后到达的环境结果等待第二个 DOM", async () => {
  const patch = Promise.withResolvers<Record<string, string>>();
  const t = windowFixture(patch.promise);
  t.web.emit("did-navigate");
  t.web.emit("dom-ready");
  t.web.emit("did-navigate");
  patch.resolve({});
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(t.spawn).toHaveBeenCalledTimes(1);
  expect(t.web.postMessage).not.toHaveBeenCalled();
  t.web.emit("dom-ready");
  expect(t.web.postMessage).toHaveBeenCalledTimes(1);
  expect(t.dispose).not.toHaveBeenCalled();
});

test("DOM 已就绪时，预启动失败仅补一次启动", async () => {
  const patch = Promise.withResolvers<Record<string, string>>();
  const t = windowFixture(patch.promise);
  t.spawn.mockImplementationOnce(() => {
    throw new Error("fork failed");
  });
  t.web.emit("did-navigate");
  t.web.emit("dom-ready");
  patch.resolve({});
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(t.spawn).toHaveBeenCalledTimes(2);
  expect(t.web.postMessage).toHaveBeenCalledTimes(1);
});

test("重载时 pid 未返回或端口暂时不可交付，均不能误杀有效 Host", () => {
  const t = windowFixture();
  t.web.emit("did-navigate");
  t.web.emit("dom-ready");
  const host = t.map.get(t.web.id);
  t.web.emit("did-navigate");
  t.web.postMessage.mockImplementationOnce(() => {
    throw new Error("renderer changed");
  });
  t.web.emit("dom-ready");
  expect(t.dispose).not.toHaveBeenCalled();
  expect(t.spawn).toHaveBeenCalledTimes(1);
  t.web.emit("did-navigate");
  t.web.emit("dom-ready");
  expect(host.postMessage).toHaveBeenCalledTimes(2);
  expect(t.sync).toHaveBeenCalledTimes(2);
});

test("环境等待超时后复用降级结果，迟到的环境值不重复创建 Host", async () => {
  vi.useFakeTimers();
  const patch = Promise.withResolvers<Record<string, string>>();
  const t = windowFixture(patch.promise);
  t.web.emit("did-navigate");
  t.web.emit("dom-ready");
  await vi.advanceTimersByTimeAsync(4_500);
  expect(t.spawn).toHaveBeenCalledTimes(1);
  expect(t.spawn.mock.calls[0][2].runtimeProcessEnvPatch).toEqual({});
  patch.resolve({ LANG: "late" });
  await vi.advanceTimersByTimeAsync(1);
  expect(t.spawn).toHaveBeenCalledTimes(1);
});

test("首次导航后关窗释放待转交端口，迟到环境结果不能复活 Host", async () => {
  const t = windowFixture();
  t.web.emit("did-navigate");
  t.close();
  expect(t.ports[0].close).toHaveBeenCalledOnce();
  expect(t.dispose).toHaveBeenCalledOnce();
  const patch = Promise.withResolvers<Record<string, string>>();
  const early = windowFixture(patch.promise);
  early.web.emit("did-navigate");
  early.close();
  patch.resolve({});
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(early.spawn).not.toHaveBeenCalled();
});

test("首个 Host 提前退出时不把失效端口交给 renderer", () => {
  const t = windowFixture();
  t.web.emit("did-navigate");
  t.map.get(t.web.id).emit("exit");
  t.web.emit("dom-ready");
  expect(t.ports[0].close).toHaveBeenCalledOnce();
  expect(t.web.postMessage).toHaveBeenCalledTimes(1);
  expect(t.web.postMessage).toHaveBeenCalledWith(
    InternalChannels.ServicePort,
    { databaseStartupId: "startup-2" },
    [t.ports[1]],
  );
});

test("离线窗口没有 SDK 加载轮询，保留一分钟诊断", () => {
  vi.useFakeTimers();
  vi.stubEnv("AIBUDDY_E2E_RUN_ID", undefined);
  const t = windowFixture();
  expect(t.web.listenerCount("did-finish-load")).toBe(0);
  registerDesktopResourceTelemetry({ info: vi.fn(), warn: vi.fn() });
  vi.advanceTimersByTime(59_999);
  expect(probe.sample).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(probe.sample).toHaveBeenCalledTimes(1);
  expect(probe.device).not.toHaveBeenCalled();
});

test("离线版停用网络遥测定时器的同时停止积累 RPC 和重连样本", () => {
  vi.useFakeTimers();
  registerDesktopNetworkTelemetry({ info: vi.fn(), warn: vi.fn() });
  ingestHostNetworkObservations([
    { transport: "rpc", interface: "settings.get", durationMs: 10, ok: true },
  ]);
  noteWebRemoteRelayReconnect();
  expect(vi.getTimerCount()).toBe(0);
  expect(flushInterfaceNetworkStats()).toEqual([]);
});

test("E2E 审计仍按十秒采集应用与系统指标", () => {
  vi.useFakeTimers();
  vi.stubEnv("AIBUDDY_E2E_RUN_ID", "audit");
  registerDesktopResourceTelemetry({ info: vi.fn(), warn: vi.fn() });
  vi.advanceTimersByTime(10_000);
  expect(probe.sample).toHaveBeenCalledTimes(1);
  expect(probe.device).toHaveBeenCalledTimes(1);
});

test("正常 RPC 控制面只用于调试，保留慢调用及故障记录", () => {
  expect(resolveRpcLogLevel('[rpc:register] channel "setting"')).toBe("debug");
  expect(resolveRpcLogLevel("[rpc:listen] broadcast.onMessage subscribed")).toBe("debug");
  expect(resolveRpcLogLevel("[rpc:call] setting.get OK (999.9ms)")).toBe("debug");
  expect(resolveRpcLogLevel("[rpc:call] setting.get OK (1000.0ms)")).toBe("info");
  expect(resolveRpcLogLevel("[rpc:call] setting.get FAIL (12.1ms)")).toBe("warn");
  expect(resolveRpcLogLevel("[rpc:listen] broadcast.onMessage FAIL")).toBe("warn");
});

test("没有订阅时跳过格式化，仍写入正常的 Host 日志", () => {
  const time = vi.spyOn(Date.prototype, "toLocaleTimeString");
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const entry = { level: "info" as const, source: "host", message: "ready" };
  createHostLogRelay("local", logger).onStructuredLog(entry);
  expect(time).not.toHaveBeenCalled();
  expect(logger.info).toHaveBeenCalledWith("[host-log] (local) [host] ready");
  const renderer = vi.fn();
  createHostLogRelay("local", logger, renderer).onStructuredLog(entry);
  expect(renderer).toHaveBeenCalledWith({ ...entry, timestamp: expect.any(String) });
});
