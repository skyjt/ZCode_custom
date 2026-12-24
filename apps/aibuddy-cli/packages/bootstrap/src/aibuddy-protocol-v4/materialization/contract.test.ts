import { describe, expect, it, vi } from "vitest";
import {
  DELIVERY_PROFILES,
  PROTOCOL_V4_LIMITS,
  filterConversationRowsForProfile,
  type ConversationRow,
  type ConversationSnapshot,
} from "@aibuddy/shared/aibuddy-protocol-v4";
import { createInitialConversationSnapshot } from "../projection-state.js";
import { ProductProjection } from "../product-projection.js";
import { measureWireExample } from "./contract.example.js";
import {
  conversationRowsRange,
  conversationWireSnapshot,
  hydrateConversationCandidate,
  measureInputAdmissionBytes,
  withCachedSnapshotTextSizes,
} from "./index.js";

describe("conversation materialization contract", () => {
  it("measures an input without changing the canonical snapshot or accepting a queue item", () => {
    const snapshot = createInitialConversationSnapshot("session", "epoch");
    const before = structuredClone(snapshot);
    const bytes = measureInputAdmissionBytes(
      snapshot,
      {
        commandId: "command",
        clientId: "client",
        sessionId: "session",
        type: "sendText",
        payload: { text: "hello" },
        issuedAt: 1,
      },
      { queueItemId: "queue-command", admissionSeq: 1, admittedAt: 1 },
      measureWireExample,
    );
    expect(bytes).toBeGreaterThan(measureWireExample(snapshot));
    expect(snapshot).toEqual(before);
  });

  it("hydrates only the supplied candidate and reports its exact final wire size", () => {
    const owner = new ProductProjection("session", "epoch");
    const candidate = new ProductProjection("session", "epoch");
    const before = structuredClone(owner.getSnapshot());
    expect(
      hydrateConversationCandidate({
        projection: candidate,
        events: [],
        initialBytesUpperBound: measureWireExample(candidate.getSnapshot()),
        measureWireSnapshot: measureWireExample,
      }),
    ).toBe(measureWireExample(candidate.getSnapshot()));
    expect(owner.getSnapshot()).toEqual(before);
  });
});

function textRow(rowId: number, text = "ok"): ConversationRow {
  return {
    kind: "assistantText",
    state: "complete",
    turnId: "turn",
    rowId,
    createdAt: rowId,
    createdAtSeq: rowId,
    text,
  };
}

function snapshotWith(window: ConversationRow[]): ConversationSnapshot {
  const snapshot = createInitialConversationSnapshot("session", "epoch");
  return {
    ...snapshot,
    rows: {
      ...snapshot.rows,
      window,
      totalCount: window.length,
      firstRowId: window[0]?.rowId ?? null,
    },
  };
}

describe("long-session wire snapshots", () => {
  it.each(["continuous", "replayable"] as const)(
    "copies only the %s tail or requested page and preserves detached arrays",
    (profile) => {
      const count = PROTOCOL_V4_LIMITS.snapshotTailWindowRows + 151;
      const rows = Array.from({ length: count }, (_, index) => textRow(10 + index * 2));
      const snapshot = snapshotWith(rows);
      const original = rows.slice();
      const visible = filterConversationRowsForProfile(rows, DELIVERY_PROFILES[profile]);
      visible.length = 0;
      expect(rows).toHaveLength(count);

      // 验证过程不能只看最后的 60 行，先展开全部历史再截尾也会产生相同结果。
      const read = vi.spyOn(rows, Symbol.iterator);
      const wire = conversationWireSnapshot(snapshot, DELIVERY_PROFILES[profile]);
      const last = conversationRowsRange(snapshot, { limit: 28 }, profile);
      const earlier = conversationRowsRange(
        snapshot,
        { beforeRowId: last.rows[0]!.rowId, limit: 200 },
        profile,
      );
      const fullScans = read.mock.calls.length;
      read.mockRestore();

      rows.push(textRow(1000));
      expect(wire.rows.window).toEqual(original.slice(-PROTOCOL_V4_LIMITS.snapshotTailWindowRows));
      expect(wire.rows).toMatchObject({ totalCount: count, firstRowId: 10 });
      expect([...earlier.rows, ...last.rows]).toEqual(original);
      expect(last.hasMore).toBe(true);
      expect(earlier.hasMore).toBe(false);
      expect(fullScans).toBe(0);
      const tiny = snapshotWith([textRow(1)]);
      const published = conversationWireSnapshot(tiny, DELIVERY_PROFILES[profile]);
      tiny.rows.window.push(textRow(2));
      expect(published.rows.window).toHaveLength(1);
    },
  );

  it("counts long escaped strings exactly once, while checking current text, metadata and state on every measurement", () => {
    const code = 'const line = "中文\\🦀";\n\t\u0000\ud800'.repeat(1500);
    const output = { text: code };
    const input = { command: "read" };
    const tool = {
      ...textRow(5),
      kind: "toolCall",
      toolCallId: "call",
      toolName: "Read",
      status: "success",
      inputText: code,
      input,
      output,
    } as const;
    const snapshot = snapshotWith([textRow(1, code), textRow(2), tool]);
    const original = structuredClone(snapshot);
    const measure = withCachedSnapshotTextSizes(measureWireExample);
    expect(measure(snapshot)).toBe(measureWireExample(snapshot));
    const serialize = vi.spyOn(JSON, "stringify");
    let cached: number;
    let repeatedCode: boolean;
    try {
      cached = measure(snapshot);
      repeatedCode = serialize.mock.results.some(
        (result) => result.type === "return" && result.value.includes("中文"),
      );
    } finally {
      serialize.mockRestore();
    }
    expect(cached).toBe(measureWireExample(snapshot));
    expect(repeatedCode).toBe(false);
    expect(snapshot).toEqual(original);

    output.text = "雪".repeat(code.length);
    input.command = "changed metadata";
    snapshot.seq = 99999;
    snapshot.rows.window[0] = textRow(1, code + "追加");
    expect(measure(snapshot)).toBe(measureWireExample(snapshot));
    const rejected = snapshotWith([textRow(1, "x".repeat(100_000))]);
    expect(measure(rejected)).toBe(measureWireExample(rejected));
    expect(measure(snapshot)).toBe(measureWireExample(snapshot));
    output.text = "short";
    expect(measure(snapshot)).toBe(measureWireExample(snapshot));
    expect(measure(snapshotWith([]))).toBe(measureWireExample(snapshotWith([])));
  });
});
