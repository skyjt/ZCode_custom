import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { open, readdir } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { findAbiViolations } from "./verify-linux.mjs";

const run = promisify(execFile);
let count = 0;
async function inspect(dir) {
  for (const file of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, file.name);
    if (file.isDirectory()) await inspect(path);
    if (!file.isFile()) continue;
    const handle = await open(path);
    const data = Buffer.alloc(20);
    try {
      await handle.read(data, 0, 20, 0);
    } finally {
      await handle.close();
    }
    if (data.readUInt32BE(0) !== 0x7f454c46) continue;
    assert.equal(data[4], 2, path);
    assert.equal(data.readUInt16LE(18), 62, path);
    const { stdout } = await run("readelf", ["--wide", "--version-info", path], {
      env: { ...process.env, LC_ALL: "C" },
    });
    assert.deepEqual(findAbiViolations(stdout.split("Version needs section")[1] ?? ""), [], path);
    count++;
  }
}
await inspect(process.argv[2]);
assert.ok(count > 10);
console.log(`Buddy memory: ${count} ELF files passed Debian 10 checks`);
