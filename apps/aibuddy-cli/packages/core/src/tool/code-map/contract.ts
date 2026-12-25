import { z } from "zod";
import type { ToolEntry } from "../types.js";
import { scanCode } from "./scan.js";
import { querySchema, resultSchema } from "./schema.js";

const MAX_OUTPUT_BYTES = 16_384;
const TIMEOUT_MS = 15_000;
const DESCRIPTION =
  "代码理解 · Find definitions and references (calls, imports, uses) by exact symbol, or outline a source file or directory. Bounded local scan. Results are lexical candidates with path:line, not resolved types. Confirm with Read before editing.";

export const codeMapToolEntry: ToolEntry = {
  capability: "Explore project code structure and symbol usage",
  metadata: {
    name: "CodeMap",
    description: DESCRIPTION,
    searchHint:
      "代码结构 文件大纲 符号定义 引用 函数调用 影响范围 code outline definitions references",
    readOnly: true,
    destructive: false,
    concurrentSafe: true,
    timeoutMs: TIMEOUT_MS,
    maxOutputBytes: MAX_OUTPUT_BYTES,
    sideEffectScope: "none",
    riskLevel: "low",
    needsApproval: false,
  },
  inputSchema: z.toJSONSchema(querySchema, { io: "input" }),
  outputSchema: z.toJSONSchema(resultSchema),
  runtimeInputSchema: querySchema,
  runtimeOutputSchema: resultSchema,
  handler: (raw, context) => scanCode(querySchema.parse(raw), context),
  formatModelContent(output) {
    const { scope, scannedFiles, skippedFiles, partial, matches } = resultSchema.parse(output);
    const status = partial ? "Partial scan or output. Narrow path, then use Read to verify." : "";
    return [
      "Code candidates in " +
        scope +
        " (" +
        scannedFiles +
        " files scanned, " +
        skippedFiles +
        " skipped). " +
        status,
      ...(matches.length ? matches : ["No candidates in scanned source lines."]),
    ].join("\n");
  },
  permission: {
    permission: "read",
    reason: "Read project source code to locate symbols",
    riskLevel: "low",
    sideEffectScope: "none",
    needsApproval: false,
    patternSources: ["path", "input"],
    denyPriority: "beforeAsk",
  },
  resultBudget: {
    maxInlineBytes: MAX_OUTPUT_BYTES,
    maxModelBytes: MAX_OUTPUT_BYTES,
    strategy: "artifact",
    preview: { maxBytes: MAX_OUTPUT_BYTES, direction: "head" },
    artifact: { enabled: true, retention: "session" },
  },
  timeout: { defaultMs: TIMEOUT_MS, maxMs: TIMEOUT_MS, allowCallOverride: false },
  cancellation: {
    supported: true,
    cleanup: "none",
    userVisibleMessage: "CodeMap search cancelled.",
  },
  trace: {
    required: true,
    propagateToAdapters: true,
    recordInput: "summary",
    recordOutput: "summary",
  },
};
