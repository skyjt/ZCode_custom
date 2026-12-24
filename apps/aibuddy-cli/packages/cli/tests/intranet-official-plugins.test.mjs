import assert from "node:assert/strict";
import test from "node:test";
import { officialSeaPlugins } from "../scripts/sea-official-plugin-assets.mjs";

test("SEA excludes retired public plugins but keeps bundled intranet tools", () => {
  const names = new Set(officialSeaPlugins.map((plugin) => plugin.name));
  for (const name of ["zcode-site", "image-search"]) assert.equal(names.has(name), false, name);
  for (const name of [
    "intranet-skills",
    "officecli",
    "documents",
    "pdf",
    "presentations",
    "spreadsheets",
  ]) {
    assert.equal(names.has(name), true, name);
  }
});
