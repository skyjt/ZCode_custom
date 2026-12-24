import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import type { UtilityProcess } from "electron";
import {
  HostResponseTypes,
  type TaskRealtimeDeliveredEvent,
  type TaskRunLeaseTarget,
} from "@aibuddy/shared";

// main/logger 在导入时清理过期日志，隔离测试目录以免触碰实际用户日志。
const logs = await mkdtemp(join(tmpdir(), "aibuddy-realtime-"));
process.env.AIBUDDY_ENV = "test";
process.env.AIBUDDY_E2E_RUNTIME_LOG_DIR = logs;
after(() => rm(logs, { recursive: true, force: true }));
const { TaskRealtimeBus } = await import("../src/main/taskRealtimeBus.js");

const run = (runId: string): TaskRunLeaseTarget => ({
  workspacePath: "/project",
  workspaceKey: "/project",
  taskId: "task",
  traceId: runId,
  runId,
});

function setup() {
  const bus = new TaskRealtimeBus({
    logger: {
      info() {},
      warn(...args) {
        assert.fail(args.join(" "));
      },
    },
  });
  function host(hostId: string, keys = ["/project"]) {
    const events: TaskRealtimeDeliveredEvent[] = [];
    const child = Object.assign(new EventEmitter(), {
      postMessage(message: { event?: TaskRealtimeDeliveredEvent }) {
        if (message.event) events.push(message.event);
      },
    });
    bus.registerHost({
      hostId,
      windowId: 1,
      child: child as unknown as UtilityProcess,
      workspaceKeys: keys,
    });
    return {
      events,
      acquire(target: TaskRunLeaseTarget) {
        child.emit("message", {
          type: HostResponseTypes.TaskRunLeaseAcquire,
          request: { ...target, leaseRequestId: target.runId },
        });
      },
      publish(target: TaskRunLeaseTarget, type = "agent_message_chunk") {
        child.emit("message", {
          type: HostResponseTypes.TaskStreamOpPublish,
          target,
          op: {
            kind: "stream_event",
            event: { type, taskId: target.taskId, traceId: target.traceId, content: "正文" },
          },
        });
      },
      release(target: TaskRunLeaseTarget) {
        child.emit("message", { type: HostResponseTypes.TaskRunLeaseRelease, target });
      },
      exit() {
        child.emit("exit");
      },
    };
  }
  return { bus, host, owner: host("owner") };
}

test("非终态释放先投递积压内容，之后不再保留已释放运行的重放", () => {
  const { bus, owner, host } = setup();
  for (let id = 0; id < 100; id++) {
    const target = run(String(id));
    owner.acquire(target);
    owner.publish(target);
    owner.release(target);
    owner.release(target);
  }
  assert.equal(owner.events.length, 100);
  assert.deepEqual(bus.collectMemoryDiagnostics(), {
    leases: 0,
    streamBatches: 0,
    sessionRoutes: 0,
  });
  assert.deepEqual(host("late").events, []);
});

test("owner 异常退出先刷新在途批次，再通知观察者恢复快照", () => {
  const { bus, owner, host } = setup();
  const observer = host("observer");
  const target = run("exited");
  owner.acquire(target);
  owner.publish(target);
  owner.exit();
  assert.deepEqual(
    observer.events.map((event) =>
      event.type === "task_stream_mirror_batch" ? event.runId : event.reason,
    ),
    ["exited", "stream_mirror_owner_lost"],
  );
  assert.equal(bus.collectMemoryDiagnostics().streamBatches, 0);
  assert.equal(bus.collectMemoryDiagnostics().leases, 0);
  assert.deepEqual(host("late").events, []);
});

test("活跃批次支持观察者重连，旧 run 和其他 Host 无法清理当前 lease", () => {
  const { bus, owner, host } = setup();
  const active = run("active");
  owner.acquire(active);
  owner.publish(active, "permission_request");
  const first = host("observer");
  first.release(active);
  owner.release(run("stale"));
  assert.equal(first.events.length, 1);
  bus.updateHostWorkspaceKeys("observer", []);
  bus.updateHostWorkspaceKeys("observer", [active.workspaceKey]);
  assert.equal(first.events.length, 1);
  first.exit();
  const second = host("observer");
  assert.deepEqual(second.events, first.events);
  assert.equal(bus.collectMemoryDiagnostics().leases, 1);
  assert.equal(bus.collectMemoryDiagnostics().streamBatches, 1);
  owner.release(active);
  assert.equal(bus.collectMemoryDiagnostics().streamBatches, 0);
  assert.deepEqual(host("late").events, []);
});

test("正常终态与同路径不同工作区的运行互不影响", () => {
  const { bus, owner, host } = setup();
  const local = run("same-run");
  const id = "remote:ssh:host:/project";
  const remote = { ...local, workspaceIdentity: id, workspaceKey: id };
  const other = host("remote", [id]);
  owner.acquire(local);
  other.acquire(remote);
  owner.publish(local);
  other.publish(remote, "permission_request");
  owner.publish(local, "task_complete");
  assert.equal(bus.collectMemoryDiagnostics().streamBatches, 1);
  assert.equal(bus.collectMemoryDiagnostics().leases, 1);
  assert.deepEqual(host("late").events, []);
  assert.equal(host("late-remote", [id]).events.length, 1);
  other.publish(remote, "task_error");
  assert.equal(bus.collectMemoryDiagnostics().streamBatches, 0);
  assert.equal(bus.collectMemoryDiagnostics().leases, 0);
});

test("活跃重放窗口出现缺口时继续走快照，释放后停止发送旧水位", () => {
  const { owner, host } = setup();
  const active = run("overflow");
  owner.acquire(active);
  // 当前上限为 60 批，每次 permission_request 都立即刷新一批。
  for (let i = 0; i < 61; i++) owner.publish(active, "permission_request");
  const late = host("late");
  assert.equal(late.events.length, 1);
  const gap = late.events[0];
  assert.equal(gap.type, "task_snapshot_invalidated");
  assert.equal(gap.reason, "stream_mirror_gap");
  assert.deepEqual(gap.streamWatermark, { runId: active.runId, opSeq: 61 });
  owner.release(active);
  assert.deepEqual(host("after").events, []);
});
