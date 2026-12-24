import { Buffer } from "node:buffer";
import type { ConversationSnapshot } from "@aibuddy/shared/aibuddy-protocol-v4";

type MeasureSnapshot = (snapshot: ConversationSnapshot) => number;
type TextSize = { text: string; bytes: number };
const MIN_CACHED_CHARS = 1024;

/**
 * 长会话里每个非流式事件都可能精确计量一次，旧路径为同一批工具输出反复生成完整
 * JSON 和 UTF-8 数组。测量副本中用空串占位，补回原文 JSON 内容的精确字节数。
 * 行里的 input、display 等对象可能单独更新，不能按 rowId 或行对象复用整行的大小。
 */
export function withCachedSnapshotTextSizes(measure: MeasureSnapshot): MeasureSnapshot {
  let previous = new WeakMap<object, TextSize>();
  return (snapshot) => {
    // 只复用上一次尾窗中的正文。弱键不延长被回滚、重放替换或移出窗口的对象的生命期。
    const current = new WeakMap<object, TextSize>();
    let bodyBytes = 0;
    const omitText = (owner: object, text: string): boolean => {
      if (typeof text !== "string" || text.length < MIN_CACHED_CHARS) return false;
      let size = previous.get(owner);
      if (size?.text !== text) {
        // 引号已由测量副本里的空串计入；JSON.stringify 负责转义控制符与孤立代理项。
        size = { text, bytes: Buffer.byteLength(JSON.stringify(text), "utf8") - 2 };
      }
      current.set(owner, size);
      bodyBytes += size.bytes;
      return true;
    };

    const window = snapshot.rows.window.map((row) => {
      if (row.kind === "toolCall") {
        const input = omitText(row, row.inputText);
        const output = row.output && omitText(row.output, row.output.text);
        if (!input && !output) return row;
        return {
          ...row,
          ...(input ? { inputText: "" } : {}),
          ...(output ? { output: { ...row.output, text: "" } } : {}),
        };
      }
      if (row.kind === "assistantText" || row.kind === "reasoning" || row.kind === "userInput") {
        if (omitText(row, row.text)) return { ...row, text: "" };
      }
      return row;
    });
    const bytes = measure({ ...snapshot, rows: { ...snapshot.rows, window } }) + bodyBytes;
    previous = current;
    return bytes;
  };
}
