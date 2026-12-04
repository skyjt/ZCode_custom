import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  readdir,
  symlink,
  rename,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { prepareBrand } from "../win7/prepare-brand.mjs";
import { createPackage, extractAll, extractFile, uncache } from "@electron/asar";
import { cleanupPackagedSourcemaps } from "../../packages/desktop/scripts/packaged-sourcemap-cleanup.mjs";
import { brandText, brandTree } from "../win7/brand-package.mjs";
import {
  migrateWin7Data,
  migrateDatabase,
  withLegacyInstanceLock,
  migrateLegacyEnvironment,
  migrateLegacyWindowsShell,
  readWindowsShellCommand,
} from "../win7/legacy-migration.mjs";

const root = join(import.meta.dirname, "../..");
await prepareBrand(root);
const helpers = createRequire(import.meta.url)(join(root, "packages/desktop/out/legacy-data.cjs"));
const hash = (value) => createHash("sha256").update(value).digest("hex");

test("Windows shell migration removes only commands owned by this executable and is idempotent", async () => {
  const exe = "C:\\办公助手\\aibuddy7se.exe";
  const directory = "HKCU\\Software\\Classes\\Directory\\shell\\ZCode.OpenInZCode";
  const drive = "HKCU\\Software\\Classes\\Drive\\shell\\ZCode.OpenInZCode";
  const protocol = "HKCU\\Software\\Classes\\zcode";
  const values = new Map([
    [directory + "\\command", `"${exe.toLowerCase()}" --open-workspace "%1"`],
    [drive + "\\command", '"C:\\Other App\\ZCode.exe" --open-workspace "%1"'],
    [protocol + "\\shell\\open\\command", `"${exe}" "%1"`],
  ]);
  const deleted = [];
  const readCommand = async (key) => values.get(key) ?? null;
  const runReg = async ([operation, key]) => {
    assert.equal(operation, "delete");
    deleted.push(key);
    for (const path of values.keys()) if (path.startsWith(key + "\\")) values.delete(path);
    return { stdout: "" };
  };
  await migrateLegacyWindowsShell({ platform: "darwin", executablePath: exe, runReg, readCommand });
  assert.deepEqual(deleted, []);
  await migrateLegacyWindowsShell({ platform: "win32", executablePath: exe, runReg, readCommand });
  assert.deepEqual(deleted, [directory, protocol]);
  await migrateLegacyWindowsShell({ platform: "win32", executablePath: exe, runReg, readCommand });
  assert.deepEqual(deleted, [directory, protocol]);
  await assert.rejects(
    migrateLegacyWindowsShell({
      platform: "win32",
      executablePath: exe,
      readCommand: async () => `"${exe}" --open-workspace "%1"`,
      runReg: async () => {
        throw new Error("access denied");
      },
    }),
    /access denied/,
  );
});

test(
  "native registry exact searches preserve Unicode paths and reject different commands",
  { skip: process.platform !== "win32" },
  async () => {
    const key = `HKCU\\Software\\aibuddy7se-test-${process.pid}-${Date.now()}`;
    const command = '"C:\\办公助手\\aibuddy7se.exe" --open-workspace "%1"';
    try {
      for (const [value, type] of [
        [command, "REG_SZ"],
        [command.replace("办公助手", "other-app"), "REG_SZ"],
        [command + " --custom", "REG_SZ"],
        [command, "REG_EXPAND_SZ"],
      ]) {
        execFileSync("reg.exe", ["add", key, "/ve", "/t", type, "/d", value, "/f"], {
          stdio: "ignore",
        });
        const actual = await readWindowsShellCommand(key);
        assert.equal(actual, type === "REG_SZ" ? value : null);
        assert.equal(
          actual?.toLowerCase() === command.toLowerCase(),
          value === command && type === "REG_SZ",
        );
      }
    } finally {
      execFileSync("reg.exe", ["delete", key, "/f"], { stdio: "ignore" });
    }
    assert.equal(await readWindowsShellCommand(key), null);
  },
);

test("shared HOME root is migrated once when it is also the custom data directory", async () => {
  const directory = await mkdtemp(join(tmpdir(), "brand-shared-home-"));
  try {
    await mkdir(join(directory, ".zcode-win7-home/.zcode/v2"), { recursive: true });
    await mkdir(join(directory, ".zcode"));
    await writeFile(
      join(directory, ".zcode-win7-home/.zcode/v2/setting.json"),
      JSON.stringify({ dataBaseDir: directory }),
    );
    await writeFile(join(directory, ".zcode/AGENTS.md"), "ZCode user instructions");
    await migrateWin7Data({ userHome: directory, helpers, env: {} });
    assert.equal(
      await readFile(join(directory, ".aibuddy7se/AGENTS.md"), "utf8"),
      "ZCode user instructions",
    );
    await migrateWin7Data({ userHome: directory, helpers, env: {} });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("explicit Agent HOME keeps its instructions independently of the Windows profile", async () => {
  const directory = await mkdtemp(join(tmpdir(), "brand-agent-home-"));
  try {
    const agentHome = join(directory, "agent-home");
    await mkdir(join(agentHome, ".zcode"), { recursive: true });
    await writeFile(join(agentHome, ".zcode/AGENTS.md"), "user instructions");
    await migrateWin7Data({ userHome: join(directory, "profile"), agentHome, helpers, env: {} });
    assert.equal(
      await readFile(join(agentHome, ".aibuddy7se/AGENTS.md"), "utf8"),
      "user instructions",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Chromium website databases retain their own schemas and values during userData migration", async () => {
  const directory = await mkdtemp(join(tmpdir(), "brand-browser-"));
  try {
    const appData = join(directory, "appdata");
    const source = join(appData, "ZCode Win7 Experimental");
    await mkdir(source, { recursive: true });
    const destination = join(appData, "aibuddy7se");
    await mkdir(destination);
    await mkdir(join(source, "site-data"));
    await writeFile(join(source, "lockfile"), "");
    await writeFile(join(source, "site-data/lockfile"), "user content");
    await writeFile(join(source, "site-data/credentials.json"), '{ "zcode-user-data": true }');
    const db = new DatabaseSync(join(source, "History"));
    db.exec(
      "CREATE TABLE zcode_website_data(value TEXT); INSERT INTO zcode_website_data VALUES('zcode://user-bookmark')",
    );
    db.close();
    await migrateWin7Data({ userHome: directory, appData, helpers });
    assert.ok(!(await readdir(destination)).includes("lockfile"));
    assert.equal(await readFile(join(source, "lockfile"), "utf8"), "");
    assert.equal(await readFile(join(destination, "site-data/lockfile"), "utf8"), "user content");
    assert.equal(
      await readFile(join(destination, "site-data/credentials.json"), "utf8"),
      '{ "zcode-user-data": true }',
    );
    const copied = new DatabaseSync(join(appData, "aibuddy7se/History"));
    assert.equal(
      copied.prepare("SELECT value FROM zcode_website_data").get().value,
      "zcode://user-bookmark",
    );
    copied.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("branding shares one ASAR cleanup pass, even when there are no sourcemaps; modern clean archives stay untouched", async () => {
  const directory = await mkdtemp(join(tmpdir(), "brand-asar-"));
  try {
    const source = join(directory, "source"),
      resources = join(directory, "resources"),
      archive = join(resources, "app.asar");
    await mkdir(source);
    await mkdir(resources);
    await writeFile(join(source, "index.js"), "window.zcode");
    await createPackage(source, archive);
    let packs = 0,
      extracts = 0;
    const options = {
      appAsarPath: archive,
      resourcesDir: resources,
      runAsarCommand: (args) => {
        extracts++;
        extractAll(args[1], args[2]);
      },
      runTimedSync: (_label, run) => run(),
      runTimedAsync: (_label, run) => run(),
      replaceAppAsarFromStaging: async ({ sourceDir, appAsarPath }) => {
        packs++;
        await createPackage(sourceDir, appAsarPath);
      },
      logger: { log() {} },
    };
    await cleanupPackagedSourcemaps(options);
    assert.equal(packs, 0);
    await cleanupPackagedSourcemaps({ ...options, transformStagingDirectory: brandTree });
    assert.equal(extracts, 2);
    assert.equal(packs, 1);
    // 生产封装使用独立 CLI；本用例同进程重读时须丢弃旧 archive header 缓存。
    uncache(archive);
    assert.equal(extractFile(archive, "index.js").toString(), "window.aibuddy7se");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("custom roots, task path keys and user documents migrate without rewriting user content", async () => {
  const directory = await mkdtemp(join(tmpdir(), "brand-custom-"));
  try {
    const oldHome = join(directory, ".zcode-win7-home"),
      custom = join(directory, "custom");
    const oldRoot = join(custom, ".zcode"),
      newRoot = join(custom, ".aibuddy7se");
    await mkdir(join(oldHome, ".zcode/v2"), { recursive: true });
    await mkdir(join(oldRoot, "workspace/default"), { recursive: true });
    await writeFile(
      join(oldHome, ".zcode/v2/setting.json"),
      JSON.stringify({ dataBaseDir: ` ${custom} ` }),
    );
    const document = '{ "zcode": "ZCode 用户内容", "modelId": "zcode-user-model" }';
    await writeFile(join(oldRoot, "workspace/default/user.json"), document);
    const plugin = join(oldRoot, "cli/plugins/@zcode/zcode-demo");
    await mkdir(plugin, { recursive: true });
    await writeFile(
      join(plugin, "package.json"),
      JSON.stringify({ name: "@zcode/zcode-demo", main: "zcode.js", engines: { zcode: "*" } }),
    );
    await writeFile(join(plugin, "zcode.js"), "module.exports = process.env.ZCODE_OFFLINE_TOOLS");
    await mkdir(join(oldRoot, "v2"));
    const db = new DatabaseSync(join(oldRoot, "v2/tasks-index.sqlite"));
    db.exec(
      await readFile(
        join(root, "packages/services/src/project-storage/schema.baseline.sql"),
        "utf8",
      ),
    );
    const migration = helpers.migrations.find((m) => m.id === "0006_default_workspace_tasks");
    db.prepare("INSERT INTO schema_migration(id,checksum,applied_at) VALUES(?,?,0)").run(
      migration.id,
      hash(migration.sql.trim()),
    );
    db.prepare(
      "INSERT INTO tasks(workspace_key,workspace_path,task_id,title,created_at,updated_at) VALUES(?,?,?,'ZCode 原文',0,0)",
    ).run(join(oldRoot, "workspace/default"), join(oldRoot, "workspace/default"), "task-1");
    db.close();
    await migrateWin7Data({ userHome: directory, helpers });
    assert.equal(await readFile(join(newRoot, "workspace/default/user.json"), "utf8"), document);
    const newPlugin = join(newRoot, "cli/plugins/@aibuddy7se/aibuddy7se-demo");
    assert.deepEqual(JSON.parse(await readFile(join(newPlugin, "package.json"), "utf8")), {
      name: "@aibuddy7se/aibuddy7se-demo",
      main: "aibuddy7se.js",
      engines: { aibuddy7se: "*" },
    });
    assert.equal(
      await readFile(join(newPlugin, "aibuddy7se.js"), "utf8"),
      "module.exports = process.env.AIBUDDY7SE_OFFLINE_TOOLS",
    );
    const migrated = new DatabaseSync(join(newRoot, "v2/tasks-index.sqlite"));
    const task = migrated.prepare("SELECT workspace_key, workspace_path, title FROM tasks").get();
    assert.equal(task.workspace_key, join(newRoot, "workspace/default"));
    assert.equal(task.workspace_path, task.workspace_key);
    assert.equal(task.title, "ZCode 原文");
    assert.equal(
      migrated.prepare("SELECT checksum FROM schema_migration WHERE id=?").get(migration.id)
        .checksum,
      hash(brandText(migration.sql).trim()),
    );
    migrated.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("running old instance blocks migration and environment handoff removes legacy keys", async () => {
  const directory = await mkdtemp(join(tmpdir(), "brand-lock-"));
  try {
    await mkdir(join(directory, "ZCode Win7 Experimental"));
    let path = "new-path",
      called = false;
    const app = {
      getPath: () => path,
      setPath: (_key, value) => {
        path = value;
      },
      requestSingleInstanceLock: () => false,
    };
    await assert.rejects(
      withLegacyInstanceLock(app, directory, async () => {
        called = true;
      }),
      /退出旧版/,
    );
    assert.equal(called, false);
    assert.equal(path, "new-path");
    const env = {
      ZCODE_CREDENTIAL_SECRET: "fictional",
      ZCODE_HOME: "old",
      AIBUDDY7SE_HOME: "new",
      HOME: "real",
    };
    migrateLegacyEnvironment(env);
    assert.deepEqual(env, {
      AIBUDDY7SE_CREDENTIAL_SECRET: "fictional",
      AIBUDDY7SE_HOME: "new",
      HOME: "real",
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("package branding renames references and paths, preserves binary bytes, rejects collisions", async () => {
  const root = await mkdtemp(join(tmpdir(), "brand-package-"));
  try {
    await mkdir(join(root, "@zcode"));
    await writeFile(join(root, "@zcode/zcode.js"), 'window.zcode; process.env.ZCODE_HOME; "ZCode"');
    const bytes = Buffer.from([0, 255, 90, 67, 111, 100, 101]);
    await writeFile(join(root, "zcode.exe"), bytes);
    await brandTree(root);
    assert.equal(
      await readFile(join(root, "@aibuddy7se/aibuddy7se.js"), "utf8"),
      brandText('window.zcode; process.env.ZCODE_HOME; "ZCode"'),
    );
    assert.deepEqual(await readFile(join(root, "aibuddy7se.exe")), bytes);
    await writeFile(join(root, "zcode.exe"), bytes);
    await assert.rejects(brandTree(root), /collision/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("real frozen session schema and migration ledger survive branding; corrupt checksums fail closed", async () => {
  const directory = await mkdtemp(join(tmpdir(), "brand-schema-"));
  try {
    const source = join(directory, "old.sqlite"),
      destination = join(directory, "new.sqlite");
    const db = new DatabaseSync(source);
    db.exec(
      await readFile(
        join(
          root,
          "apps/zcode-cli/packages/adapters/src/storage/session-store/schema.baseline.sql",
        ),
        "utf8",
      ),
    );
    for (const migration of helpers.migrations.filter(
      (m) => m.id !== "0006_default_workspace_tasks",
    )) {
      db.prepare("INSERT INTO schema_migration(id,checksum,time_applied) VALUES(?,?,0)").run(
        migration.id,
        hash(migration.sql.trim()),
      );
    }
    db.close();
    await migrateDatabase(source, destination, [], helpers.migrations);
    const result = new DatabaseSync(destination);
    assert.equal(result.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.equal(
      result.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE '%zcode%'").get().n,
      0,
    );
    for (const migration of helpers.migrations.filter(
      (m) => m.id !== "0006_default_workspace_tasks",
    ))
      assert.equal(
        result.prepare("SELECT checksum FROM schema_migration WHERE id=?").get(migration.id)
          .checksum,
        hash(brandText(migration.sql).trim()),
      );
    result.close();
    const bad = new DatabaseSync(source);
    bad
      .prepare("UPDATE schema_migration SET checksum='bad' WHERE id=?")
      .run(helpers.migrations[0].id);
    bad.close();
    await assert.rejects(
      migrateDatabase(source, join(directory, "bad.sqlite"), [], helpers.migrations),
      /Unrecognized migration checksum/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

for (const version of ["v1", "v2"])
  test(`credential ${version} migrates with the real cipher and final path key; missing key preserves source`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "brand-credential-"));
    const old = join(directory, ".zcode-win7-home/.zcode/v2/credentials.json");
    const target = join(directory, ".aibuddy7se-home/.aibuddy7se/v2/credentials.json");
    const keys = new Map();
    const keyStore = (service, account) => ({
      get: async () => keys.get(service + account) ?? null,
      set: async (value) => {
        keys.set(service + account, value);
      },
    });
    const migrationHelpers = { ...helpers, keyStore };
    try {
      await mkdir(join(old, ".."), { recursive: true });
      const cipher =
        version === "v1"
          ? helpers.createLegacyCredentialCipher({})
          : helpers.createCipher({
              filePath: old,
              env: {},
              keyStore: keyStore("ZCode Credential Encryption", hash(old)),
            });
      const encrypted = await cipher.encrypt("fictional-test-key");
      const raw = JSON.stringify({ "zcode:fixture": encrypted });
      await writeFile(old, raw);
      if (version === "v2") {
        const saved = new Map(keys);
        keys.clear();
        await assert.rejects(
          migrateWin7Data({
            userHome: directory,
            helpers: migrationHelpers,
            env: {},
          }),
        );
        await assert.rejects(readFile(target), { code: "ENOENT" });
        for (const [key, value] of saved) keys.set(key, value);
      }
      await migrateWin7Data({
        userHome: directory,
        helpers: migrationHelpers,
        env: {},
      });
      assert.equal(await readFile(old, "utf8"), raw);
      const migrated = JSON.parse(await readFile(target, "utf8"));
      const newCipher = helpers.createCipher({
        filePath: target,
        env: {},
        keyStore: keyStore("Aibuddy7se Credential Encryption", hash(target)),
      });
      assert.match(migrated["aibuddy7se:fixture"], /^enc:v2:os:/);
      assert.equal(await newCipher.decrypt(migrated["aibuddy7se:fixture"]), "fictional-test-key");
      await migrateWin7Data({
        userHome: directory,
        helpers: migrationHelpers,
        env: {},
      });
      assert.equal(await newCipher.decrypt(migrated["aibuddy7se:fixture"]), "fictional-test-key");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

test("old data migrates atomically, preserves user text/identity, and refuses existing destinations", async () => {
  const root = await mkdtemp(join(tmpdir(), "brand-migrate-"));
  const userHome = join(root, "home");
  const appData = join(root, "appdata");
  const old = join(userHome, ".zcode-win7-home/.zcode");
  const target = join(userHome, ".aibuddy7se-home/.aibuddy7se");
  const helpers = {
    migrations: [],
    withFileLock: async (_path, operation) => operation(),
  };
  try {
    await mkdir(join(old, "v2"), { recursive: true });
    await writeFile(
      join(old, "v2/setting.json"),
      JSON.stringify({
        theme: "dark",
        note: "ZCode 用户原文",
        workspaceIdentity: "ssh:ZCode/project",
        workspacePath: "/projects/ZCode",
      }),
    );
    const db = new DatabaseSync(join(old, "session.sqlite"));
    db.exec(
      "CREATE TABLE zcode_database_identity(scope TEXT, identity TEXT); INSERT INTO zcode_database_identity VALUES('session', 'same-id'); CREATE TABLE message(data TEXT)",
    );
    db.prepare("INSERT INTO message VALUES (?)").run(
      JSON.stringify({ text: "ZCode 原文", url: "zcode-artifact://id/file" }),
    );
    db.close();
    await mkdir(target, { recursive: true });
    await writeFile(join(target, "user.txt"), "do not overwrite");
    await assert.rejects(migrateWin7Data({ userHome, appData, helpers }), /already exists/);
    assert.equal(await readFile(join(target, "user.txt"), "utf8"), "do not overwrite");
    await rm(join(userHome, ".aibuddy7se-home"), { recursive: true });
    await migrateWin7Data({ userHome, appData, helpers });
    const settings = JSON.parse(await readFile(join(target, "v2/setting.json"), "utf8"));
    assert.equal(settings.note, "ZCode 用户原文");
    assert.equal(settings.workspaceIdentity, "ssh:ZCode/project");
    assert.equal(settings.workspacePath, "/projects/ZCode");
    const migrated = new DatabaseSync(join(target, "session.sqlite"));
    assert.equal(
      migrated.prepare("SELECT identity FROM aibuddy7se_database_identity").get().identity,
      "same-id",
    );
    assert.deepEqual(JSON.parse(migrated.prepare("SELECT data FROM message").get().data), {
      text: "ZCode 原文",
      url: "aibuddy7se-artifact://id/file",
    });
    migrated.close();
    await writeFile(join(target, "new.txt"), "new data");
    await migrateWin7Data({ userHome, appData, helpers });
    assert.equal(await readFile(join(target, "new.txt"), "utf8"), "new data");
    assert.ok((await readdir(old)).includes("session.sqlite"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("empty migration targets import normally; occupied profiles require consent and survive retries", async (t) => {
  const userHome = await mkdtemp(join(tmpdir(), "brand-existing-"));
  t.after(() => rm(userHome, { recursive: true, force: true }));
  const appData = join(userHome, "中文 Roaming");
  const source = join(appData, "ZCode Win7 Experimental");
  const destination = join(appData, "aibuddy7se");
  const oldHome = join(userHome, ".zcode-win7-home");
  const newHome = join(userHome, ".aibuddy7se-home");
  const marker = ".aibuddy7se-migration.json";
  for (const path of [source, destination, oldHome, newHome])
    await mkdir(path, { recursive: true });
  await writeFile(join(oldHome, "session.txt"), "旧会话");
  await writeFile(join(source, "Preferences"), "old");
  await writeFile(join(destination, "Preferences"), "existing");
  const options = { userHome, appData, helpers };
  const decisions = [];
  const choose = (keep) => (pairs) => {
    decisions.push(pairs);
    return keep;
  };
  await assert.rejects(migrateWin7Data({ ...options, confirmKeepExisting: choose(false) }), {
    name: "MigrationCancelledError",
  });
  assert.deepEqual(await readdir(newHome), []);
  assert.deepEqual(await readdir(destination), ["Preferences"]);
  const preserved = { source: join(userHome, "prior-profile"), version: 1 };
  await writeFile(join(destination, marker), JSON.stringify(preserved));
  await migrateWin7Data({ ...options, confirmKeepExisting: choose(true) });
  assert.deepEqual(decisions, [[{ source, destination }], [{ source, destination }]]);
  assert.equal(await readFile(join(newHome, "session.txt"), "utf8"), "旧会话");
  assert.equal(await readFile(join(oldHome, "session.txt"), "utf8"), "旧会话");
  assert.equal(await readFile(join(destination, "Preferences"), "utf8"), "existing");
  assert.equal(await readFile(join(source, "Preferences"), "utf8"), "old");
  assert.deepEqual(JSON.parse(await readFile(join(destination, marker), "utf8")), preserved);
  await writeFile(join(newHome, "session.txt"), "new session");
  await migrateWin7Data(options);
  assert.equal(await readFile(join(newHome, "session.txt"), "utf8"), "new session");
  // 复制上次确认的目录到不同的目标，不得把旧选择用于新的路径组合。
  const other = join(userHome, "other");
  await rename(appData, other);
  await assert.rejects(migrateWin7Data({ ...options, appData: other }), /already exists/);
});

test("never writes through migration target links or accepts corrupt markers", async (t) => {
  const userHome = await mkdtemp(join(tmpdir(), "brand-invalid-"));
  t.after(() => rm(userHome, { recursive: true, force: true }));
  const oldHome = join(userHome, ".zcode-win7-home");
  const newHome = join(userHome, ".aibuddy7se-home");
  const outside = join(userHome, "unrelated");
  await Promise.all([oldHome, outside].map((path) => mkdir(path)));
  await symlink(outside, newHome, "junction");
  const options = {
    userHome,
    helpers,
    confirmKeepExisting: () => assert.fail("unexpected prompt"),
  };
  await assert.rejects(migrateWin7Data(options), /不是普通目录/);
  assert.deepEqual(await readdir(outside), []);
  await rm(newHome);
  await mkdir(newHome);
  const marker = join(newHome, ".aibuddy7se-migration.json");
  await writeFile(marker, "{");
  await assert.rejects(migrateWin7Data(options));
  assert.equal(await readFile(marker, "utf8"), "{");
  await rm(marker);
  // 普通文件占用目录路径时也不能让用户通过确认绕过。
  await rm(newHome, { recursive: true });
  await writeFile(newHome, "user file");
  await assert.rejects(migrateWin7Data(options), /不是普通目录/);
  assert.equal(await readFile(newHome, "utf8"), "user file");
});

test("a new file appearing in an empty target during confirmation survives publication", async (t) => {
  const userHome = await mkdtemp(join(tmpdir(), "brand-race-"));
  t.after(() => rm(userHome, { recursive: true, force: true }));
  const oldHome = join(userHome, ".zcode-win7-home");
  const newHome = join(userHome, ".aibuddy7se-home");
  const newAgent = join(userHome, ".aibuddy7se");
  for (const path of [oldHome, newHome, join(userHome, ".zcode"), newAgent]) await mkdir(path);
  await writeFile(join(newAgent, "preferences.txt"), "existing");
  await writeFile(join(oldHome, "session.txt"), "old");
  await assert.rejects(
    migrateWin7Data({
      userHome,
      helpers,
      confirmKeepExisting: async () => {
        await writeFile(join(newHome, "session.txt"), "concurrent");
        return true;
      },
    }),
  );
  assert.equal(await readFile(join(newHome, "session.txt"), "utf8"), "concurrent");
  assert.equal(await readFile(join(oldHome, "session.txt"), "utf8"), "old");
  assert.deepEqual(await readdir(newAgent), ["preferences.txt"]);
  assert.ok(!(await readdir(userHome)).some((name) => name.startsWith(".aibuddy7se-migrate-")));
});
