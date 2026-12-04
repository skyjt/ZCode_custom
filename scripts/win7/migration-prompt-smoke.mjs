import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
export function clickMigrationPrompt(pid, accept, snapshot) {
  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-File",
    join(import.meta.dirname, "migration-prompt-smoke.ps1"),
    String(pid),
    accept ? "1" : "2",
    "aibuddy7se 数据迁移",
  ];
  if (snapshot) args.push(snapshot);
  return exec("powershell.exe", args, { timeout: 40000 });
}

export async function prepareConflictFixture(executable, env, output) {
  // 使用与 Electron 一致的系统漫游目录；独立 CI 用户以外只允许写入本次临时配置目录。
  const folder = execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Environment]::GetFolderPath('ApplicationData'))))",
    ],
    { env, encoding: "utf8" },
  );
  const appData = Buffer.from(folder.trim(), "base64").toString("utf8");
  assert.ok(
    appData &&
      (resolve(appData).toLowerCase() === resolve(env.APPDATA).toLowerCase() ||
        (env.GITHUB_ACTIONS === "true" && env.RUNNER_ENVIRONMENT === "github-hosted")),
    "Expected an isolated Windows profile",
  );
  const oldProfile = join(appData, "ZCode Win7 Experimental");
  const newProfile = join(appData, "aibuddy7se");
  const newHome = join(env.USERPROFILE, ".aibuddy7se-home");
  const sentinel = "migration-smoke-sentinel.txt";
  await mkdir(oldProfile);
  await mkdir(newProfile, { recursive: true });
  await mkdir(newHome);
  await writeFile(join(oldProfile, sentinel), "旧版原件", { flag: "wx" });
  await writeFile(join(newProfile, sentinel), "现有原件", { flag: "wx" });
  const check = async () => {
    assert.equal(await readFile(join(oldProfile, sentinel), "utf8"), "旧版原件");
    assert.equal(await readFile(join(newProfile, sentinel), "utf8"), "现有原件");
  };
  const trial = spawn(executable, [], { env, stdio: "ignore" });
  try {
    const [code] = await Promise.all([
      new Promise((done, fail) => {
        const timer = setTimeout(
          () => fail(new Error("Cancel did not exit the packaged app")),
          45000,
        );
        trial.once("error", (error) => {
          clearTimeout(timer);
          fail(error);
        });
        trial.once("exit", (value) => {
          clearTimeout(timer);
          done(value);
        });
      }),
      clickMigrationPrompt(trial.pid, false, join(output, "migration-confirmation.png")),
    ]);
    assert.equal(code, 0);
    assert.deepEqual(await readdir(newHome), []);
    assert.ok(!(await readdir(newProfile)).some((name) => name.startsWith(".aibuddy7se-")));
    await check();
    console.log(
      "PASS packaged migration cancellation: existing AppData, empty home and original files preserved",
    );
  } finally {
    if (trial.exitCode === null && trial.pid)
      execFileSync("taskkill.exe", ["/pid", String(trial.pid), "/t", "/f"], { stdio: "ignore" });
  }
  return async () => {
    await check();
    const files = await readdir(newProfile);
    assert.ok(files.some((name) => name.startsWith(".aibuddy7se-keep-")));
    assert.ok(!files.includes(".aibuddy7se-migration.json"));
    console.log(
      "PASS packaged migration recovery: confirmed existing AppData, both originals retained and workspace entered",
    );
  };
}
