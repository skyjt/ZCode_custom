import assert from "node:assert/strict";
import test from "node:test";
import { resolveDiffsWorkerBudget } from "../../packages/ui/src/lib/diffsHighlighterEngine.ts";

test("低配或硬件信息不可用时只创建一个高亮引擎，限制两种 AST 缓存", () => {
  for (const cores of [undefined, NaN, Infinity, -1, 0, 1, 2, 4, 6, 7]) {
    assert.deepEqual(resolveDiffsWorkerBudget(cores), { poolSize: 1, totalASTLRUCacheSize: 16 });
  }
});

test("高配设备允许并行高亮，线程数和缓存保持上限", () => {
  for (const cores of [8, 16, 32, 128]) {
    assert.deepEqual(resolveDiffsWorkerBudget(cores), { poolSize: 2, totalASTLRUCacheSize: 32 });
  }
});
