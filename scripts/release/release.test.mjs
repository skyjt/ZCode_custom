import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { parse } from "yaml";
import { findAbiViolations } from "./verify-linux.mjs";

test("collector normalizes Debian amd64 filenames and hashes the exact installer", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "aibuddy-release-collect-"));
  const bytes = Buffer.alloc(1_000_001, "a");
  try {
    await mkdir(join(cwd, "packages/desktop/dist"), { recursive: true });
    await writeFile(join(cwd, "package.json"), JSON.stringify({ version: "1.2.3" }));
    await writeFile(join(cwd, "packages/desktop/dist/AIbuddy-1.2.3-linux-amd64.deb"), bytes);
    await promisify(execFile)(
      process.execPath,
      [resolve("scripts/release/collect-artifacts.mjs"), "linux", "x64"],
      { cwd },
    );
    assert.deepEqual(await readFile(join(cwd, "release/AIbuddy-1.2.3-linux-x64.deb")), bytes);
    assert.equal(
      await readFile(join(cwd, "release/checksums-linux-x64.txt"), "utf8"),
      `${createHash("sha256").update(bytes).digest("hex")}  AIbuddy-1.2.3-linux-x64.deb\n`,
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("Debian 10 gate handles numeric versions and loader requirements", () => {
  assert.deepEqual(findAbiViolations("GLIBC_2.9 GLIBC_2.28 GLIBCXX_3.4.25 CXXABI_1.3.11"), []);
  assert.equal(findAbiViolations("GLIBC_2.29 GLIBCXX_3.4.26 CXXABI_1.3.12").length, 3);
  assert.equal(findAbiViolations("GLIBC_ABI_DT_RELR").length, 1);
  assert.equal(findAbiViolations("GLIBC_PRIVATE").length, 1);
});

test("release workflow only builds the two Linux packages and gates publication", async () => {
  const workflow = parse(await readFile(".github/workflows/release.yml", "utf8"));
  assert.deepEqual(
    workflow.jobs.build.strategy.matrix.include.map(({ platform, arch }) => `${platform}-${arch}`),
    ["linux-x64", "linux-arm64"],
  );
  assert.ok(workflow.jobs.build.strategy.matrix.include.every(({ target }) => target === "deb"));
  assert.equal(workflow.jobs.publish.needs, "build");
  const download = workflow.jobs.publish.steps.find((step) =>
    step.uses?.includes("download-artifact"),
  );
  assert.equal(download.with.pattern, "aibuddy-linux-*");
  assert.equal(workflow.jobs.publish.if, "inputs.publish");
  assert.equal(workflow.on.workflow_dispatch.inputs.publish.default, false);
  const steps = workflow.jobs.build.steps.map((step) => step.name);
  const prepareIndex = steps.indexOf("Prepare local runtime");
  assert.ok(prepareIndex >= 0 && prepareIndex < steps.indexOf("Check source"));
  const commands = workflow.jobs.build.steps;
  const repack = commands.findIndex((step) => step.run?.includes("buddy.sh package-stable"));
  const smoke = commands.findIndex((step) => step.run?.includes("debian10-smoke.sh"));
  assert.ok(repack > steps.indexOf("Package") && smoke > repack);
  assert.equal(commands[repack].if, "matrix.arch == 'x64'");
  assert.equal(
    commands.find((step) => step.run?.includes("collect-artifacts.mjs")).if,
    "matrix.arch == 'arm64'",
  );
  assert.match(commands[smoke].run, /AIBUDDY_BUDDY_SMOKE=.*matrix.arch == 'x64' && '1' \|\| '0'/);
});

test(
  "only retry a missing pnpm staging directory once",
  { skip: process.platform !== "linux" },
  async () => {
    const workflow = parse(await readFile(".github/workflows/release.yml", "utf8"));
    const step = workflow.jobs.build.steps.find((s) => s.name?.startsWith("Install pinned"));
    const cwd = await mkdtemp(join(tmpdir(), "aibuddy-retry-"));
    const missing = "ERR_PNPM_ENOENT rename node_modules/_tmp_123";
    try {
      for (const [arch, message, again, expectedWorkers, success] of [
        ["arm64", "ok", 0, [1], true],
        ["arm64", missing, 0, [1, 1], true],
        ["x64", missing, 1, [4, 1], false],
        ["x64", "ERR_PNPM_OUTDATED_LOCKFILE", 0, [4], false],
        ["arm64", "ERR_PNPM_ENOENT other", 0, [1], false],
      ]) {
        const stubs = `
        pnpm() {
          echo "attempt $*"
          echo "workers=$PNPM_MAX_WORKERS"
          echo "$MSG"
          if [[ $MSG == ok ]]; then return 0; fi
          if ! test -e "$log.once"; then touch "$log.once"; return 2; fi
          return "$AGAIN"
        }
        node() { echo "install electron"; }
      `;
        const result = await promisify(execFile)(
          "bash",
          ["-eo", "pipefail", "-c", stubs + step.run],
          {
            env: {
              ...process.env,
              MSG: message,
              AGAIN: String(again),
              TMPDIR: cwd,
              AIBUDDY_TARGET_OS: "linux",
              AIBUDDY_TARGET_ARCH: arch,
              PNPM_MAX_WORKERS: "4",
            },
          },
        ).catch((error) => error);
        assert.equal(!result.code, success);
        assert.equal(result.stdout.includes("install electron"), success);
        const workers = [...result.stdout.matchAll(/workers=(\d+)/g)].map((m) => Number(m[1]));
        assert.deepEqual(workers, expectedWorkers);
        assert.equal(
          result.stdout.split("attempt install --frozen-lockfile --ignore-scripts").length - 1,
          expectedWorkers.length,
        );
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  },
);

test("desktop packaging retains strict dependency collection without the shadcn CLI", async () => {
  const ui = JSON.parse(await readFile("packages/ui/package.json", "utf8"));
  assert.equal(ui.dependencies.shadcn, undefined);
  assert.ok(ui.devDependencies.shadcn);
  const config = await readFile("packages/desktop/electron-builder.config.js", "utf8");
  assert.match(config, /allowMissingDependencies:\s*false/);
});

test("offline Linux x64 resources include the pinned Cua executable and license", async () => {
  const { stageUosRuntime } = await import("../../packages/desktop/scripts/stage-uos-runtime.mjs");
  const dir = await mkdtemp(join(tmpdir(), "aibuddy-uos-runtime-"));
  try {
    await stageUosRuntime(dir);
    const driver = await readFile(join(dir, "cua/cua-driver"));
    assert.equal(
      createHash("sha256").update(driver).digest("hex"),
      "3381515b3ce5bfb59025c0247da70ed8d40dcc0cdfb8477d2763eeae08bf07b1",
    );
    assert.match(await readFile(join(dir, "cua/LICENSE.md"), "utf8"), /Cua AI/);
    assert.match(await readFile(join(dir, "cua/THIRD_PARTY_NOTICES.md"), "utf8"), /MIT License/);
    assert.ok((await readFile(join(dir, "gtk37/girepository-1.0/Gtk-3.0.typelib"))).length);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
