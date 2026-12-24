import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE as official } from "@aibuddy/contracts";
import { createLiveFileReader, readEnabledPlugins } from "../src/plugins/live-inventory.js";
import {
  discoverNodePlugins,
  listInstalledPluginRecords,
  loadKnownMarketplacesSync,
  loadMarketplaceManifestSync,
  updateMarketplace,
  writeBundledOfficialMarketplacePartition,
} from "../src/plugins/index.js";

const roots: string[] = [];
const makeRoot = async () => {
  const root = await mkdtemp(join(tmpdir(), "aibuddy-intranet-plugins-"));
  roots.push(root);
  return root;
};
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

it("升级后旧官方目录、显式启用项和安装记录不能在首次发现或实时重读时复活公网插件", async () => {
  const storageRoot = await makeRoot();
  const plugins = [];
  const enabledPlugins: Record<string, boolean> = {};
  for (const [marketplace, name] of [
    [official, "image-search"],
    [official, "zcode-site"],
    ["private", "image-search"],
  ] as const) {
    const id = `${name}@${marketplace}`;
    const installPath = join(storageRoot, "cache", marketplace, name, "1.0.0");
    await mkdir(join(installPath, ".aibuddy-plugin"), { recursive: true });
    await writeFile(
      join(installPath, ".aibuddy-plugin", "plugin.json"),
      JSON.stringify({ name, version: "1.0.0" }),
    );
    plugins.push({
      id,
      marketplace,
      name,
      scope: "user",
      source: "./plugin",
      version: "1.0.0",
      installPath,
      installedAt: new Date().toISOString(),
    });
    enabledPlugins[id] = true;
  }
  const inventory = join(storageRoot, "installed_plugins.json");
  const original = JSON.stringify({ version: 1, plugins });
  await writeFile(inventory, original);
  const config = { enabled: true, enabledPlugins, dirs: [], options: {}, suppressedBuiltins: [] };
  const outcome = await discoverNodePlugins({
    config,
    env: {},
    storageRoot,
    workingDirectory: storageRoot,
  });
  expect(outcome.plugins.map((plugin) => plugin.id)).toEqual(["image-search@private"]);
  const live = await readEnabledPlugins(createLiveFileReader({ label: "test" }).begin(), {
    plugins: config,
    pluginStorageRoot: storageRoot,
    pluginRoots: [],
  });
  expect(live.map((plugin) => plugin.loaded.id)).toEqual(["image-search@private"]);
  expect(listInstalledPluginRecords(storageRoot).map((plugin) => plugin.id)).toEqual([
    "image-search@private",
  ]);
  expect(await readFile(inventory, "utf8")).toBe(original);
});

it("旧 CDN 与 GitHub 登记不会覆盖本地官方包或在刷新时发起请求", async () => {
  const storageRoot = await makeRoot();
  const fetch = vi.fn(() => {
    throw new Error("unexpected network");
  });
  vi.stubGlobal("fetch", fetch);
  const dir = join(storageRoot, "marketplaces", official);
  await mkdir(dir, { recursive: true });
  const marketplaces = [official, "claude-plugins-official"].map((id) => ({
    id,
    name: id,
    addedAt: new Date().toISOString(),
    pluginCount: 1,
    source: { source: "url", url: "https://example.com/catalog.json" },
  }));
  await writeFile(
    join(storageRoot, "known_marketplaces.json"),
    JSON.stringify({ version: 1, marketplaces }),
  );
  await writeFile(
    join(dir, "cdn-marketplace.json"),
    JSON.stringify({
      name: official,
      plugins: [
        { name: "image-search", source: "./remote" },
        { name: "pdf", source: "./remote" },
      ],
    }),
  );
  const manifest = {
    name: official,
    plugins: [{ name: "pdf", source: "filesystem", version: "1.0.0" }],
  };
  await writeBundledOfficialMarketplacePartition({
    storageRoot,
    manifest: {
      ...manifest,
      plugins: [...manifest.plugins, { name: "image-search", source: "filesystem" }],
    },
  });
  expect(loadMarketplaceManifestSync(storageRoot, official)?.raw.plugins).toEqual(manifest.plugins);
  await updateMarketplace({ storageRoot });
  expect(fetch).not.toHaveBeenCalled();
  expect(loadKnownMarketplacesSync(storageRoot).map(({ id }) => id)).toEqual([official]);
  expect(loadMarketplaceManifestSync(storageRoot, official)?.plugins).toMatchObject(
    manifest.plugins,
  );
  expect(JSON.parse(await readFile(join(dir, "marketplace.json"), "utf8")).plugins).toEqual(
    manifest.plugins,
  );
});
