import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { parse } from "yaml";

const run = promisify(execFile);
const script = resolve("scripts/release/buddy.sh");
const linux = process.platform === "linux";
const tag = "v4.2.0-buddy.4";
const name = "AIbuddy-4.2.0-buddy4-UOS20-amd64.deb";

test("Buddy builds tagged source and only the gated job can publish", async () => {
  const workflow = parse(await readFile(".github/workflows/buddy-release.yml", "utf8"));
  assert.deepEqual(workflow.on, { push: { tags: ["v*-buddy.*"] } });
  assert.deepEqual(workflow.permissions, { contents: "read" });
  const { build, publish } = workflow.jobs;
  assert.equal(publish.needs, "build");
  assert.deepEqual(publish.permissions, { contents: "write" });
  const commands = build.steps.map((step) => step.run ?? "").join("\n");
  let cursor = 0;
  for (const needle of [
    "buddy.sh check",
    "--frozen-lockfile --ignore-scripts",
    "prepare:runtime-assets",
    "build:no-runtime-assets",
    "electron-builder",
    "buddy.sh package",
    "debian10-smoke.sh",
  ]) {
    const index = commands.indexOf(needle, cursor);
    assert.ok(index >= 0, needle);
    cursor = index + needle.length;
  }
  assert.match(commands, /AIBUDDY_BUDDY_SMOKE=1/);
  assert.match(publish.steps.at(-1).run, /buddy.sh publish/);
});

async function workspace(t) {
  const cwd = await mkdtemp(join(tmpdir(), "aibuddy-buddy-release-"));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  await writeFile(join(cwd, "package.json"), JSON.stringify({ version: "4.2.0" }));
  const env = {
    ...process.env,
    PATH: cwd + ":" + process.env.PATH,
    RUNNER_TEMP: cwd,
    GITHUB_REF_NAME: tag,
    GITHUB_SHA: "c".repeat(40),
    GITHUB_REPOSITORY: "example/test",
    GITHUB_STEP_SUMMARY: join(cwd, "summary"),
  };
  return { cwd, env, invoke: (step) => run("bash", [script, step], { cwd, env }) };
}

test(
  "only positive release numbers of the checked-out root version are accepted",
  { skip: !linux },
  async (t) => {
    const { env, invoke } = await workspace(t);
    assert.match((await invoke("check")).stdout, /4\.2\.0\+buddy4/);
    for (const invalid of [
      "v4.2.1-buddy.4",
      "v4.2.0",
      tag + "/other",
      tag + "x",
      tag + "\n",
      "v4.2.0-buddy.0",
      "v4.2.0-buddy.04",
    ]) {
      env.GITHUB_REF_NAME = invalid;
      await assert.rejects(invoke("check"));
    }
  },
);

test(
  "publishing verifies the downloaded artifact and never overwrites a release",
  { skip: !linux },
  async (t) => {
    const { cwd, env, invoke } = await workspace(t);
    await mkdir(join(cwd, "release"));
    await writeFile(join(cwd, "release", name), "sample");
    const digest = createHash("sha256").update("sample").digest("hex");
    await writeFile(join(cwd, "release/SHA256SUMS"), digest + "  " + name + "\n");
    await writeFile(
      join(cwd, "gh"),
      `#!/bin/sh
set -eu
echo "$*" >>../calls
case "$*" in
  *commits/*) echo "$TAG_SHA";;
  "release view "*) echo https://api.github.com/repos/example/test/releases/1;;
  "release edit "*)
    jq '.draft = false' ../state >../updated && mv ../updated ../state;;
  "release upload "*)
    file="$4"
    digest="sha256:$(sha256sum "$file" | cut -d' ' -f1)"
    jq --arg file "$file" --arg digest "$digest" '.assets += [{
      name: $file, state: "uploaded", digest: $digest, browser_download_url: ("https://example.invalid/" + $file)
    }]' ../state >../updated && mv ../updated ../state;;
  *releases/1*) cat ../state;;
  *) exit 3;;
esac
`,
      { mode: 0o755 },
    );
    const state = {
      target_commitish: env.GITHUB_SHA,
      tag_name: tag,
      prerelease: true,
      draft: false,
      assets: [],
    };
    const save = () => writeFile(join(cwd, "state"), JSON.stringify(state));
    await save();
    env.TAG_SHA = "a".repeat(40);
    await assert.rejects(invoke("publish"));
    env.TAG_SHA = env.GITHUB_SHA;
    await assert.rejects(invoke("publish"));
    state.draft = true;
    state.assets.push({ name, state: "uploaded", digest: "sha256:wrong" });
    await save();
    await assert.rejects(invoke("publish"));
    await writeFile(join(cwd, "release", name), "altered");
    await assert.rejects(invoke("publish"));
    const calls = await readFile(join(cwd, "calls"), "utf8");
    assert.match(calls, /releases\/1/);
    assert.doesNotMatch(calls, /release (create|upload|edit)|--clobber/);

    await writeFile(join(cwd, "release", name), "sample");
    state.assets = [];
    await save();
    await invoke("publish");
    assert.ok(
      (await readFile(env.GITHUB_STEP_SUMMARY, "utf8")).includes("https://example.invalid/" + name),
    );
    assert.match(
      await readFile(join(cwd, "calls"), "utf8"),
      /--draft=false --prerelease --latest=false/,
    );
    await assert.rejects(invoke("publish"));
  },
);

test(
  "repack rotates the Debian version, including memory and no loose ASAR copy",
  { skip: !linux },
  async (t) => {
    const { cwd, invoke, env } = await workspace(t);
    const dist = "packages/desktop/dist";
    for (const folder of ["base/DEBIAN", "base/opt/AIbuddy/resources", dist, "scripts/release"]) {
      await mkdir(join(cwd, folder), { recursive: true });
    }
    await chmod(join(cwd, "base/DEBIAN"), 0o755);
    await writeFile(
      join(cwd, "base/DEBIAN/control"),
      [
        "Package: aibuddy",
        "Version: 4.2.0",
        "Architecture: amd64",
        "Installed-Size: 1",
        "Maintainer: Test <tester@example.invalid>",
        "Description: test package",
        "",
      ].join("\n"),
    );
    await writeFile(join(cwd, "base/opt/AIbuddy/resources/app.asar"), "app");
    await run("dpkg-deb", ["--build", "base", dist + "/AIbuddy-4.2.0-linux-amd64.deb"], { cwd });
    await writeFile(
      join(cwd, "scripts/release/verify-linux.mjs"),
      `
    import {execFileSync} from 'node:child_process';
    const [, , source, , dest] = process.argv;
    execFileSync('dpkg-deb', ['--extract', source, dest]);
    execFileSync('mkdir', [dest + '/asar']);
  `,
    );
    await writeFile(
      join(cwd, "scripts/release/prepare-hindsight.sh"),
      'mkdir "$1" && echo ok > "$1/smoke.sh"\n',
    );
    await invoke("package");
    const file = join("release", name);
    const { stdout } = await run("dpkg-deb", ["--field", file, "Version"], { cwd });
    assert.equal(stdout.trim(), "4.2.0+buddy4");
    await run("dpkg-deb", ["--raw-extract", file, "unpacked"], { cwd });
    const unpacked = join(cwd, "unpacked");
    const sums = await readFile(join(unpacked, "DEBIAN/md5sums"), "utf8");
    assert.match(sums, /buddy-memory\/smoke\.sh/);
    assert.match(sums, /app\.asar/);
    await run("md5sum", ["--check", "DEBIAN/md5sums"], { cwd: unpacked });
    await run("sha256sum", ["--check", "SHA256SUMS"], { cwd: join(cwd, "release") });
    assert.doesNotMatch(
      (await run("dpkg-deb", ["--contents", file], { cwd })).stdout,
      /\.\/asar\//,
    );
    env.GITHUB_REF_NAME = "main";
    await invoke("package-stable");
    const stable = "release/AIbuddy-4.2.0-linux-x64.deb";
    const version = (await run("dpkg-deb", ["--field", stable, "Version"], { cwd })).stdout.trim();
    assert.equal(version, "4.2.0+uos1");
    await run("dpkg", ["--compare-versions", version, "gt", "4.2.0+buddy5"]);
    assert.match(
      (await run("dpkg-deb", ["--contents", stable], { cwd })).stdout,
      /buddy-memory\/smoke\.sh/,
    );
    await run("sha256sum", ["--check", "checksums-linux-x64.txt"], { cwd: join(cwd, "release") });
    await assert.rejects(invoke("publish"));
  },
);
