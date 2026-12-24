import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { stageSpellcheckDictionaries } from "../../packages/desktop/scripts/stage-spellcheck-dictionaries.mjs";

test("离线词典版本与安装包一致，保留全部词典及原始许可", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "offline-dict-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { devDependencies } = JSON.parse(
    await readFile(new URL("../../packages/desktop/package.json", import.meta.url), "utf8"),
  );
  await assert.rejects(stageSpellcheckDictionaries(root, "1.0.0"), /version/);
  await stageSpellcheckDictionaries(root, devDependencies.electron);
  const files = await readdir(join(root, "dictionaries"));
  assert.equal(files.filter((name) => name.endsWith(".bdic")).length, 51);
  assert(files.includes("en-US-10-1.bdic"));
  assert(files.includes("LICENSE"));
  assert(files.includes("COPYING"));
});
