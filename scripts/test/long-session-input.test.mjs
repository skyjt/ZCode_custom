// pnpm exec tsx --tsconfig packages/ui/tsconfig.json --test scripts/test/long-session-input.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { createElement, act } from "react";
import { createRoot } from "react-dom/client";
import {
  applyConversationDelta,
  applyConversationDeltas,
  applyConversationDeltasMutable,
  createMutableConversationSnapshotAccumulator,
  lowerBoundConversationRow,
} from "../../packages/shared/src/aibuddy-protocol-v4/apply.ts";
import { retainSelectionCommentsWithLiveSource } from "../../packages/ui/src/lib/conversationSelectionReference.ts";
import {
  ConversationProjectionStore,
  getConversationRowsPartition,
  hasPendingInputProjection,
} from "../../packages/ui/src/v4/conversationProjectionStore.ts";
import { PendingCommandRegistry } from "../../packages/ui/src/v4/pendingCommandRegistry.ts";
import { useConversationProjection } from "../../packages/ui/src/v4/useConversationProjection.ts";

function history() {
  const reads = { rowId: 0, kind: 0 };
  const window = Array.from({ length: 5000 }, (_, i) => {
    const turnId = String(Math.floor(i / 10));
    const kind = i % 10 === 0 ? "userInput" : "toolCall";
    return {
      get rowId() {
        reads.rowId++;
        return i * 2 + 1;
      },
      get kind() {
        reads.kind++;
        return kind;
      },
      turnId,
      ...(kind === "userInput"
        ? { sourceCommandId: "old-" + turnId, origin: "realUser", text: "继续" }
        : { inputText: "const line = 1;\n".repeat(32), output: { text: "完成" } }),
    };
  });
  return { window, reads };
}

function snapshot(window) {
  return {
    sessionId: "session",
    logEpoch: "epoch",
    seq: 0,
    rows: { window, totalCount: window.length, firstRowId: window[0]?.rowId ?? null },
    queue: { items: [] },
    pendingCommands: [],
    control: { lastError: null },
  };
}

test("500 轮对话，没有相关批注时不读行，有批注时按有序行号定位", (t) => {
  const { window, reads } = history();
  const rows = { window, firstRowId: 1 };
  const ref = { sourceSessionId: "session", sourceRowId: 3, contentType: "tool", comment: "问题" };
  const preserved = [
    { ...ref, comment: "  " },
    { ...ref, sourceSessionId: "other" },
    { contentType: "markdown", comment: "备注" },
  ];
  const prune = (refs, current = rows) =>
    retainSelectionCommentsWithLiveSource(refs, "session", current);
  const empty = [];
  for (let i = 0; i < 40; i++) assert.equal(prune(empty), empty);
  assert.equal(prune(preserved), preserved);
  t.diagnostic("无相关批注读取行号 " + reads.rowId + " 次");
  assert.equal(reads.rowId, 0);
  const retained = [ref, { ...ref, sourceRowId: 9999 }];
  assert.equal(prune(retained), retained);
  assert.deepEqual(
    prune([...retained, { ...ref, sourceRowId: 4 }, { ...ref, sourceRowId: 10001 }]),
    retained,
  );
  assert.ok(reads.rowId < 100, "不应为少数批注构造全窗口行号表");
  assert.equal(prune(retained, { window: [{ rowId: 9999 }], firstRowId: 1 }), retained);
  assert.equal(prune(retained, { window: [], firstRowId: 1 }), retained);
  assert.deepEqual(prune([...retained, ...preserved], { window: [], firstRowId: null }), preserved);
});

test("分页游标按首个不小于目标的行定位，保留间断与窗口边界", () => {
  const rows = [2, 5, 9].map((rowId) => ({ rowId }));
  assert.equal(lowerBoundConversationRow([], 1), 0);
  for (const id of [1, 2, 3, 5, 6, 9, 10]) {
    assert.equal(lowerBoundConversationRow(rows, id), rows.filter((row) => row.rowId < id).length);
  }
});

test("长窗口更新历史行或未加载行时，查找成本不随距离线性增长", (t) => {
  const { window, reads } = history();
  const base = snapshot(window);
  const next = applyConversationDeltas(base, [
    { op: "row.delta", rowId: 3, path: "output.text", append: "!" },
    { op: "row.upserted", row: { ...window[10], text: "已编辑" } },
    { op: "row.delta", rowId: 2, path: "text", append: "不应写入" },
  ]);
  assert.equal(next.rows.window[1].output.text, "完成!");
  assert.equal(base.rows.window[1].output.text, "完成");
  assert.equal(next.rows.window[10].text, "已编辑");
  assert.equal(next.rows.window.at(-1), window.at(-1));
  t.diagnostic("3 条增量读取行号 " + reads.rowId + " 次");
  assert.ok(reads.rowId < 100);
});

test("混合帧与逐条不可变归约、冷恢复结果一致，旧快照和传入行不被修改", () => {
  const initial = snapshot([{ kind: "assistantText", rowId: 5, turnId: "a", text: "旧" }]);
  initial.rows.firstRowId = 1;
  initial.rows.totalCount = 3;
  const base = Object.freeze({
    ...initial,
    rows: Object.freeze({ ...initial.rows, window: Object.freeze(initial.rows.window) }),
  });
  const added = Object.freeze({
    kind: "toolCall",
    rowId: 7,
    turnId: "b",
    inputText: "1",
    output: Object.freeze({ text: "a" }),
  });
  const deltas = [
    { op: "pluginUi.resourceUpdated" },
    { op: "row.delta", rowId: 1, path: "text", append: "缺页" },
    { op: "row.upserted", row: { rowId: 2 } },
    { op: "state.updated", patch: { control: { phase: "running" } } },
    { op: "row.appended", row: added },
    { op: "row.delta", rowId: 7, path: "inputText", append: "2" },
    { op: "row.delta", rowId: 7, path: "output.text", append: "b" },
    { op: "row.delta", rowId: 5, path: "text", append: "答" },
    { op: "row.upserted", row: Object.freeze({ rowId: 5, kind: "reasoning", text: "思考" }) },
    { op: "workflowRun.removed", runId: "run", revision: 2 },
    { op: "state.updated", patch: { control: { phase: "idle" } } },
    { op: "pluginUi.instanceClosed" },
    { op: "row.removed", fromRowId: 6 },
    { op: "row.removed", fromRowId: 1 },
    { op: "row.appended", row: Object.freeze({ rowId: 12, kind: "assistantText", text: "" }) },
    { op: "row.delta", rowId: 12, path: "text", append: "新" },
  ];
  assert.equal(applyConversationDeltas(base, deltas.slice(0, 3)), base);
  assert.equal(applyConversationDeltas(base, deltas.slice(0, 4)).rows, base.rows);
  for (let offset = 0; offset < deltas.length; offset++) {
    const before = deltas.slice(0, offset).reduce(applyConversationDelta, base);
    const frozen = JSON.stringify(before);
    for (let end = offset; end <= deltas.length; end++) {
      const frame = deltas.slice(offset, end);
      const expected = frame.reduce(applyConversationDelta, before);
      const cold = createMutableConversationSnapshotAccumulator(before);
      applyConversationDeltasMutable(cold, frame);
      const next = applyConversationDeltas(before, frame);
      assert.equal(JSON.stringify(next), JSON.stringify(expected));
      assert.deepEqual(next, cold.snapshot);
      assert.equal(JSON.stringify(before), frozen);
    }
  }
});

async function openProjection(t, window) {
  const store = new ConversationProjectionStore("conversation/session", {
    onRuntimeRestart: () => () => {},
    onAssemblyFault: () => () => {},
    subscribe: async () => ({ ack: { subscriptionId: "test", mode: "snapshot" } }),
    activate() {},
    unsubscribe: async () => {},
  });
  t.after(() => store.close());
  await store.connect();
  let seq = 0;
  const deliver = (payload, deliveryKind) =>
    store.handleFrame(
      {
        topic: store.topic,
        subscriptionId: "test",
        payload,
        fromSeq: seq,
        toSeq: payload.kind === "snapshot" ? seq : ++seq,
      },
      { deliveryKind },
    );
  deliver({ kind: "snapshot", snapshot: snapshot(window) }, "initial");
  return {
    store,
    read: () => store.getState().snapshot,
    pending: () => store.getState().optimisticCommands.map(({ commandId }) => commandId),
    update: (...deltas) => deliver({ kind: "deltas", deltas }, "online"),
    replay: (window) =>
      deliver({ kind: "snapshot", snapshot: { ...snapshot(window), seq } }, "recovery"),
  };
}

test("投影池忽略未加载的增量，较早的一条更新不遍历历史", async (t) => {
  const { window, reads } = history();
  const { update, read } = await openProjection(t, window);
  getConversationRowsPartition(read().rows.window);
  reads.rowId = 0;
  update(
    { op: "row.delta", rowId: 2, path: "inputText", append: "缺页" },
    { op: "row.upserted", row: { ...window[1], inputText: "已替换" } },
    { op: "row.delta", rowId: 3, path: "inputText", append: "!" },
  );
  assert.equal(read().rows.window[1].inputText, "已替换!");
  t.diagnostic("投影池与归约读取行号 " + reads.rowId + " 次");
  assert.ok(reads.rowId < 200);
});

test("停止后没有新输入锚点，恢复与输入框只等待尚未投影的发送和编辑", async (t) => {
  const { store, update } = await openProjection(t, []);
  const blocked = () => hasPendingInputProjection(store.getState().optimisticCommands);
  store.markCommandPending({ type: "setFollowupMode", commandId: "mode", issuedAt: 0 });
  store.markCommandPending({ type: "stop", commandId: "stop", issuedAt: 1 });
  update({ op: "state.updated", patch: { control: { phase: "completedInterrupted" } } });
  assert.equal(blocked(), false);
  for (const type of ["sendText", "editUserQuery"]) {
    store.markCommandPending({ type, commandId: type, issuedAt: 2 });
    assert.equal(blocked(), true);
    store.settleCommand(type);
    assert.equal(blocked(), false);
  }
});

test("等待 ACK 与编辑替换期间尾轮持续输出，历史段只建一次索引", async (t) => {
  const { window, reads } = history();
  const { store, update, read, pending } = await openProjection(t, window);
  getConversationRowsPartition(window);
  const registry = new PendingCommandRegistry();
  const outcomes = [];
  for (const [type, commandId] of [
    ["sendText", "send"],
    ["editUserQuery", "edit"],
  ]) {
    store.markCommandPending({ type, commandId, issuedAt: 1 });
    store.expectAcceptedInputProjection(commandId);
    registry.subscribeResolution(commandId, (resolution) => outcomes.push([commandId, resolution]));
  }
  const stream = () => {
    update({ op: "row.delta", rowId: 9999, path: "inputText", append: "x" });
    registry.reconcileSnapshot(read());
  };
  stream();
  reads.kind = 0;
  for (let i = 0; i < 30; i++) stream();
  const inspections = reads.kind;
  assert.deepEqual(pending(), ["send", "edit"]);
  assert.deepEqual(outcomes, []);
  assert.ok(store.getState().editPresentation);
  update({ op: "state.updated", patch: { queue: { items: [{ sourceCommandId: "send" }] } } });
  registry.reconcileSnapshot(read());
  assert.deepEqual(pending(), ["edit"]);
  update({
    op: "row.appended",
    row: {
      kind: "userInput",
      rowId: 10001,
      turnId: "new",
      origin: "realUser",
      sourceCommandId: "edit",
    },
  });
  registry.reconcileSnapshot(read());
  assert.deepEqual(pending(), []);
  assert.equal(store.getState().editPresentation, null);
  assert.deepEqual(outcomes, [
    ["send", "authoritative"],
    ["edit", "authoritative"],
  ]);
  t.diagnostic("30 帧读取行类型 " + inspections + " 次");
  assert.ok(inspections < 2000, "仅应检查各帧的十行尾轮");
});

test("仅按当前分支及命令类型确认，分清队列、系统输入、compact 和失败回合", async (t) => {
  const user = (rowId, id) => ({
    kind: "userInput",
    turnId: String(rowId),
    rowId,
    sourceCommandId: id,
    origin: "realUser",
  });
  const { store, read, pending, update, replay } = await openProjection(t, [
    user(2, "gone"),
    user(4, "old"),
  ]);
  const mark = (commandId, type = "sendText") =>
    store.markCommandPending({ type, commandId, issuedAt: 1 });
  mark("old");
  store.expectAcceptedInputProjection("old");
  assert.deepEqual(pending(), []);
  update({ op: "row.removed", fromRowId: 2 });
  const registry = new PendingCommandRegistry();
  const events = [];
  for (const commandId of ["compact", "system", "queue", "failed", "gone"]) {
    mark(commandId);
    registry.record({
      commandId,
      type: "sendText",
      sessionId: "session",
      issuedAt: Date.now(),
      clientId: "test",
      payload: { text: "测试" },
    });
    registry.subscribeResolution(commandId, () => events.push(commandId));
  }
  mark("ordinary", "stop");
  update(
    {
      op: "state.updated",
      patch: {
        queue: { items: [{ sourceCommandId: "queue" }] },
        pendingCommands: [{ commandId: "ordinary" }, { commandId: "gone" }],
      },
    },
    { op: "row.appended", row: { ...user(6, "system"), origin: "backgroundResult" } },
    {
      op: "row.appended",
      row: { ...user(7, "compact"), kind: "timelineMarker", marker: { type: "compact" } },
    },
    { op: "row.appended", row: { ...user(8, "failed"), kind: "turnHeader", state: "failed" } },
  );
  registry.reconcileSnapshot(read());
  assert.deepEqual(pending(), ["system", "gone"]);
  assert.deepEqual(events, ["queue", "system", "compact"]);
  assert.deepEqual(
    registry
      .list("session")
      .map(({ commandId }) => commandId)
      .sort(),
    ["failed", "gone"],
  );
  replay([user(15, "gone"), user(17, "system")]);
  registry.reconcileSnapshot(read());
  assert.deepEqual(pending(), []);
  assert.deepEqual(events, ["queue", "system", "compact", "gone"]);
  await store.close();
  assert.equal(store.getState().snapshot, null);
});

test("账本结算保留回调注册顺序、跨分区同号去重和其他会话的记录", () => {
  const registry = new PendingCommandRegistry();
  const events = [];
  const current = snapshot(
    ["one", "two", "one", "three"].map((id, index) => ({
      kind: "userInput",
      sourceCommandId: id,
      rowId: index + 1,
      turnId: index < 2 ? "history" : "tail",
      origin: "realUser",
    })),
  );
  current.queue.items.push({ sourceCommandId: "queue" });
  registry.record({
    sessionId: "other",
    commandId: "three",
    clientId: "test",
    type: "sendText",
    payload: { text: "另一个会话" },
    issuedAt: Date.now(),
  });
  const cancel = registry.subscribeResolution("two", () => events.push("cancelled"));
  registry.subscribeResolution("queue", () => {
    events.push("queue");
    cancel();
    registry.subscribeResolution("one", () => {
      events.push("one");
      registry.subscribeResolution("one", () => events.push("duplicate"));
      registry.subscribeResolution("three", () => events.push("three"));
    });
  });
  registry.reconcileSnapshot(current);
  assert.deepEqual(events, ["queue", "one", "three"]);
  assert.equal(registry.list("other").length, 1);
});

test("React 重渲染沿用同一订阅，切换会话与卸载释放旧订阅", async (t) => {
  const dom = new JSDOM("<div id='root'></div>");
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.getElementById("root"));
  t.after(async () => {
    await act(() => root.unmount());
    dom.window.close();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  const events = [];
  const source = (name) => {
    let value = { status: name };
    const observers = new Set();
    return {
      getState: () => value,
      subscribe: (listener) => {
        observers.add(listener);
        events.push("+" + name);
        return () => {
          observers.delete(listener);
          events.push("-" + name);
        };
      },
      change(status) {
        value = { status };
        for (const listener of observers) listener();
      },
    };
  };
  function Input({ lease }) {
    const state = useConversationProjection(lease);
    return createElement("output", null, state.status);
  }
  const render = async (store) =>
    act(() => root.render(createElement(Input, { lease: store ? { store } : null })));
  const a = source("a");
  const b = source("b");
  for (let i = 0; i < 6; i++) await render(a);
  await act(() => a.change("active"));
  assert.equal(document.body.textContent, "active");
  await render(b);
  await act(() => a.change("stale"));
  assert.equal(document.body.textContent, "b");
  await render(null);
  assert.equal(document.body.textContent, "closed");
  assert.deepEqual(events, ["+a", "-a", "+b", "-b"]);
});
