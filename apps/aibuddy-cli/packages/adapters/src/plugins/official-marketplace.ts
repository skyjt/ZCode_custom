import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { writePluginTextIfChanged } from "./helpers.js";
import { withFileLock } from "@aibuddy/shared/node";
import { isIntranetExcludedPluginId } from "@aibuddy/shared";
import { AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE } from "@aibuddy/contracts";

const BUNDLED_PARTITION_FILE = "bundled-marketplace.json";
const CDN_PARTITION_FILE = "cdn-marketplace.json";
const MERGED_MARKETPLACE_FILE = "marketplace.json";

interface BundledMarketplacePartition {
  manifest: Record<string, unknown>;
  version: 1;
}

export async function writeBundledOfficialMarketplacePartition(input: {
  manifest: Record<string, unknown>;
  storageRoot: string;
}): Promise<Record<string, unknown>> {
  assertOfficialManifest(input.manifest);
  return publishPartition(input.storageRoot, async () => {
    await writeJsonFile(partitionPath(input.storageRoot, BUNDLED_PARTITION_FILE), {
      manifest: input.manifest,
      version: 1,
    } satisfies BundledMarketplacePartition);
  });
}

export async function writeCdnOfficialMarketplacePartition(input: {
  manifest: Record<string, unknown>;
  storageRoot: string;
}): Promise<Record<string, unknown>> {
  assertOfficialManifest(input.manifest);
  return publishPartition(input.storageRoot, async () => {
    await writeJsonFile(partitionPath(input.storageRoot, CDN_PARTITION_FILE), input.manifest);
  });
}

async function publishPartition(
  storageRoot: string,
  write: () => Promise<void>,
): Promise<Record<string, unknown>> {
  // 启动 seed 和商店刷新可来自不同进程。分片写入和合并发布同属一次事务，
  // 使用目录文件本身的锁，不递归获取外层安装锁，也不会锁住普通查询。
  return withFileLock(partitionPath(storageRoot, MERGED_MARKETPLACE_FILE), async () => {
    await write();
    return rebuildOfficialMarketplace(storageRoot);
  });
}

/** 以实际清单名和来源判定。首次发现与已打开会话的配置重读必须共用同一策略。 */
export function isExcludedPlugin(name: string, marketplace: string): boolean {
  return isIntranetExcludedPluginId(`${name}@${marketplace}`);
}

export async function loadBundledOfficialPluginRoots(
  storageRoot: string,
): Promise<string[] | undefined> {
  return parseBundledOfficialPluginRoots(await readBundledPartition(storageRoot), storageRoot);
}

export function bundledOfficialMarketplacePath(storageRoot: string): string {
  return partitionPath(storageRoot, BUNDLED_PARTITION_FILE);
}

/** 插件发现与 MCP 配置加载共用：从 bundled 分片内容解析当前官方插件的缓存目录。 */
export function parseBundledOfficialPluginRoots(
  value: unknown,
  storageRoot: string,
): string[] | undefined {
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.manifest)) return undefined;
  const bundledPartition = { manifest: value.manifest };

  const officialCacheRoot = resolve(storageRoot, "cache", AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE);
  return readBundledOfficialPluginEntries(bundledPartition.manifest).flatMap((plugin) => {
    const name = readPluginName(plugin);
    const cachePath = typeof plugin.cachePath === "string" ? plugin.cachePath : undefined;
    if (!name || !cachePath) return [];

    const pluginCacheRoot = resolve(officialCacheRoot, name);
    const resolvedCachePath = resolve(cachePath);
    if (
      !isStrictDescendant(officialCacheRoot, pluginCacheRoot) ||
      !isStrictDescendant(pluginCacheRoot, resolvedCachePath)
    ) {
      return [];
    }
    return [resolvedCachePath];
  });
}

async function rebuildOfficialMarketplace(storageRoot: string): Promise<Record<string, unknown>> {
  const bundledPartition = await readBundledPartition(storageRoot);
  // 升级可能残留同名 CDN 分片。只投影本次随包提供的目录，避免旧链接覆盖本地恢复入口。
  const merged = {
    ...bundledPartition?.manifest,
    name: AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE,
    plugins: readBundledOfficialPluginEntries(bundledPartition?.manifest),
  };
  await writeJsonFile(partitionPath(storageRoot, MERGED_MARKETPLACE_FILE), merged);
  return merged;
}

async function readBundledPartition(
  storageRoot: string,
): Promise<BundledMarketplacePartition | undefined> {
  const value = await readJsonRecord(partitionPath(storageRoot, BUNDLED_PARTITION_FILE));
  if (!value || value.version !== 1 || !isRecord(value.manifest)) return undefined;
  return {
    manifest: value.manifest,
    version: 1,
  };
}

export function readBundledOfficialPluginEntries(
  manifest: Record<string, unknown> | undefined,
): Record<string, unknown>[] {
  if (!Array.isArray(manifest?.plugins)) return [];
  return manifest.plugins.filter((plugin): plugin is Record<string, unknown> => {
    if (!isRecord(plugin)) return false;
    const name = readPluginName(plugin)?.trim();
    return !!name && !isExcludedPlugin(name, AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE);
  });
}

function readPluginName(plugin: Record<string, unknown>): string | undefined {
  return typeof plugin.name === "string" && plugin.name.length > 0 ? plugin.name : undefined;
}

function isStrictDescendant(parentPath: string, childPath: string): boolean {
  const relativePath = relative(parentPath, childPath);
  return (
    relativePath.length > 0 &&
    !isAbsolute(relativePath) &&
    relativePath !== ".." &&
    !relativePath.startsWith(`..${sep}`)
  );
}

function assertOfficialManifest(manifest: Record<string, unknown>): void {
  if (manifest.name !== AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE) {
    throw new Error(
      `Official marketplace manifest must be named ${AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE}`,
    );
  }
}

function partitionPath(storageRoot: string, fileName: string): string {
  return join(storageRoot, "marketplaces", AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE, fileName);
}

async function readJsonRecord(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    const value = JSON.parse(await readFile(path, "utf8")) as unknown;
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

async function writeJsonFile(path: string, value: unknown): Promise<void> {
  await writePluginTextIfChanged(path, `${JSON.stringify(value, null, 2)}\n`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
