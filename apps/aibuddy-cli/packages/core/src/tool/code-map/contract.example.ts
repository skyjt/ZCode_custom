import type { ToolExecutionContext } from "../types.js";
import { codeMapToolEntry } from "./contract.js";

export function findTotalUsage(context: ToolExecutionContext) {
  return codeMapToolEntry.handler(
    { mode: "references", symbol: "calculateTotal", path: "src" },
    context,
  );
}
