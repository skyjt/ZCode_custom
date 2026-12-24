import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDesktopHeapGrowthDefault } from "../src/main/desktopChromiumHardwareAccelerationBootstrap.js";

function commandLine(existing?: string) {
  const switches = new Map([["lang", "zh-CN"]]);
  if (existing !== undefined) switches.set("js-flags", existing);
  const writes: string[] = [];
  return {
    switches,
    writes,
    hasSwitch: (name: string) => switches.has(name),
    getSwitchValue: (name: string) => switches.get(name) ?? "",
    removeSwitch(name: string) {
      writes.push("remove:" + name);
      switches.delete(name);
    },
    appendSwitch(name: string, value = "") {
      assert.equal(switches.has(name), false);
      writes.push("append:" + name);
      switches.set(name, value);
    },
  };
}

test("DM01 adds the default only once", () => {
  const line = commandLine();
  applyDesktopHeapGrowthDefault(line);
  applyDesktopHeapGrowthDefault(line);
  assert.deepEqual(line.writes, ["append:js-flags"]);
  assert.equal(line.switches.get("js-flags"), "--heap-growing-percent=25");
});

for (const existing of [
  "",
  "--trace-gc --max-old-space-size=512",
  "--heap-growing-percent-extra=3",
]) {
  test(`DM02 keeps unrelated flags ${existing}`, () => {
    const line = commandLine(existing);
    applyDesktopHeapGrowthDefault(line);
    assert.deepEqual(line.writes, ["remove:js-flags", "append:js-flags"]);
    assert.equal(
      line.switches.get("js-flags"),
      [existing, "--heap-growing-percent=25"].filter(Boolean).join(" "),
    );
    assert.equal(line.switches.get("lang"), "zh-CN");
  });
}

for (const existing of [
  "--heap-growing-percent=25",
  "--trace-gc --heap-growing-percent=0",
  "--heap_growing_percent=42 --trace-gc",
  "--heap-growing-percent 75",
]) {
  test(`DM02 preserves explicit ${existing}`, () => {
    const line = commandLine(existing);
    applyDesktopHeapGrowthDefault(line);
    assert.deepEqual(line.writes, []);
    assert.equal(line.switches.get("js-flags"), existing);
  });
}
