// pnpm exec tsx --tsconfig packages/ui/tsconfig.json --test scripts/test/session-memory.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { SessionDataLayer } from "../../packages/ui/src/v4/sessionDataLayer.ts";
import { uiMemoryDiagnosticsRegistry } from "../../packages/ui/src/lib/memoryDiagnostics.ts";
import { highlightCode } from "../../packages/ui/src/lib/shikiHighlighter.ts";
import * as taskService from "../../packages/ui/src/hooks/useAIbuddyTaskService.ts";

function layer(t) {
  const closed = [];
  let seq = 0;
  const transport = {
    onFrame: () => () => {},
    onRuntimeRestart: () => () => {},
    onAssemblyFault: () => () => {},
    activate() {},
    async subscribe() {
      return { ack: { subscriptionId: String(++seq), mode: "snapshot" } };
    },
    async unsubscribe(id) {
      closed.push(id);
    },
  };
  const data = new SessionDataLayer({ transport });
  t.after(() => data.dispose());
  return { data, closed, transport };
}

test("跨工作区仅保留最近两个闲置视图，同名会话和分屏租约不会被回收", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { data, closed } = layer(t);
  const other = layer(t).data;
  const active = data.acquire("a");
  const split = data.acquire("a");
  const first = data.acquire("b");
  const second = other.acquire("b");
  const third = other.acquire("a");
  await Promise.resolve();
  active.release();
  active.release();
  first.release();
  second.release();
  const back = data.acquire("b");
  assert.equal(back.openKind, "keep_warm");
  back.release();
  third.release();
  assert.equal(second.store.getState().status, "closed");
  assert.equal(first.store.getState().status, "live");
  assert.equal(split.store.getState().status, "live");
  t.mock.timers.tick(10000);
  assert.equal(data.size, 1);
  assert.equal(other.size, 0);
  assert.deepEqual(closed, ["2"]);
  split.release();
  t.mock.timers.tick(9999);
  assert.equal(data.size, 1);
  t.mock.timers.tick(1);
  assert.equal(data.size, 0);
  assert.equal(data.acquire("a").openKind, "cold");
});

test("旧租约和迟到的 ACK 不能退订或覆盖同名的新一代", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { data, closed, transport } = layer(t);
  const late = Promise.withResolvers();
  const subscribe = transport.subscribe;
  transport.subscribe = () => late.promise;
  const first = data.acquire("same");
  data.forget("same");
  transport.subscribe = subscribe;
  const next = data.acquire("same");
  first.release();
  late.resolve({ ack: { subscriptionId: "late", mode: "snapshot" } });
  await Promise.resolve();
  t.mock.timers.tick(60000);
  assert.deepEqual(closed, ["late"]);
  assert.equal(next.store.getState().status, "live");
  next.release();
  data.dispose();
  assert.deepEqual(closed, ["late", "1"]);
});

test("回收后迟到的 ACK 在断网下退订失败也不会产生未处理的拒绝", async (t) => {
  const { data, transport } = layer(t);
  const late = Promise.withResolvers();
  transport.subscribe = () => late.promise;
  const calls = [];
  transport.unsubscribe = async (id) => {
    calls.push(id);
    throw new Error("transport unavailable");
  };
  const lease = data.acquire("offline");
  data.dispose();
  late.resolve({ ack: { subscriptionId: "old", mode: "snapshot" } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["old"]);
  assert.equal(lease.store.getState().status, "closed");
});

test("关闭时同步丢弃正文和回调，不等待断线的退订请求", async (t) => {
  const { data, transport } = layer(t);
  const { store } = data.acquire("large");
  await Promise.resolve();
  const done = Promise.withResolvers();
  transport.unsubscribe = () => done.promise;
  const view = { rows: { window: [{ text: "x".repeat(200000) }] } };
  store.setState({ snapshot: view, sessionPlans: [{}], projectionReady: true });
  let events = 0;
  store.subscribe(() => events++);
  store.onLiveDeltas(() => {});
  data.dispose();
  assert.equal(events, 1);
  assert.equal(store.getState().snapshot, null);
  assert.equal(store.countProjectionRows(), 0);
  assert.deepEqual(store.getState().sessionPlans, []);
  assert.equal(store.listeners.size, 0);
  assert.equal(store.liveDeltaListeners.size, 0);
  done.resolve();
});

test("高亮区分等长但中间不同的源码，并限制长时间流式更新的缓存", async () => {
  const render = (code) =>
    new Promise((resolve) => highlightCode(code, "typescript", "github-light", resolve));
  const line = " ".repeat(120);
  const [a, b, c] = await Promise.all(["a", "b", "a"].map((value) => render(line + value + line)));
  assert.equal(a, c);
  assert.notEqual(a, b);
  assert.equal(
    b.tokens[0]
      .map((item) => item.content)
      .join("")
      .trim(),
    "b",
  );
  for (let i = 0; i < 90; i++) await render("const n = " + i);
  assert.ok(uiMemoryDiagnosticsRegistry.collect()["shiki.tokensCache"] <= 64);
  for (let i = 0; i < 20; i++) await render("let x=1;\n".repeat(400) + i);
  assert.ok(uiMemoryDiagnosticsRegistry.collect()["shiki.tokensCache"] < 20);
});

test("大快照不常驻，复用小快照前仍验证 ETag，远端和桌面按原策略隔离", async () => {
  const calls = [];
  const service = taskService.createAIbuddyTaskServiceProxy({
    async getTaskSnapshotWithEtag({ taskId, ifNoneMatch }) {
      calls.push({ taskId, ifNoneMatch });
      if (ifNoneMatch === taskId) return { notModified: true, snapshot: null };
      return {
        etag: taskId,
        snapshot: { taskId, body: "大".repeat(taskId === "big" ? 100000 : 14000) },
      };
    },
  });
  const params = { workspacePath: "/project", taskId: "a", clientMode: "desktop-continuous" };
  const [a, b] = await Promise.all([
    service.getTaskSnapshot(params),
    service.getTaskSnapshot(params),
  ]);
  assert.equal(a, b);
  assert.equal(calls.length, 1);
  assert.equal(await service.getTaskSnapshot(params), a);
  assert.equal(calls.at(-1).ifNoneMatch, "a");
  await service.getTaskSnapshot({ ...params, clientMode: "web-remote-replayable" });
  assert.equal(calls.at(-1).ifNoneMatch, undefined);
  for (let i = 0; i < 40; i++) await service.getTaskSnapshot({ ...params, taskId: "test-" + i });
  assert.ok(uiMemoryDiagnosticsRegistry.collect()["taskSnapshotCache.entries"] <= 20);
  for (let i = 0; i < 2; i++) {
    const large = await service.getTaskSnapshot({ ...params, taskId: "big" });
    assert.equal(large.body.length, 100000);
    assert.equal(calls.at(-1).ifNoneMatch, undefined);
  }
});
