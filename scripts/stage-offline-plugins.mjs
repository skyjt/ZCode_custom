import { access, cp, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { OFFICECLI_RELEASE, prepareOfficeCliPlugin } from "./prepare-officecli.mjs";

const packagesRoot = resolve(import.meta.dirname, "../apps/aibuddy-cli/packages");

// 纯资源插件没有 workspace package.json，不能通过扫描 workspace 发现。
export const offlinePlugins = [
  {
    name: "intranet-skills",
    version: "1.0.0",
    requiredSeedPaths: [
      "skills/intranet-code-review/SKILL.md",
      "skills/intranet-sql-review/SKILL.md",
      "skills/intranet-log-triage/SKILL.md",
      "skills/intranet-data-check/SKILL.md",
      "skills/intranet-tech-docs/SKILL.md",
      "skills/uos-linux-diagnostics/SKILL.md",
    ],
  },
  {
    name: "officecli",
    version: OFFICECLI_RELEASE,
    requiredSeedPaths: [
      "skills/officecli/SKILL.md",
      "scripts/officecli.sh",
      "scripts/officecli.cmd",
      "docs/LICENSE",
      "docs/NOTICE",
      "docs/THIRD-PARTY-NOTICES.txt",
    ],
  },
];

export async function stageOfflinePlugins(packagesDir, target) {
  const [platform, arch] = target.split("-");
  for (const { name, version, requiredSeedPaths } of offlinePlugins) {
    const source = join(packagesRoot, name + "-plugin");
    const outputDir = join(packagesDir, name + "-plugin");
    const manifest = JSON.parse(
      await readFile(join(source, ".aibuddy-plugin/plugin.json"), "utf8"),
    );
    if (manifest.name !== name || manifest.version !== version) {
      throw new Error(`Inconsistent offline plugin manifest: ${name}@${version}`);
    }
    // 校验源码，避免旧暂存目录掩盖缺失资源。
    for (const path of requiredSeedPaths) await access(join(source, path));
    if (name === "officecli") {
      await prepareOfficeCliPlugin({ platform, arch, outputDir });
    } else {
      await cp(source, outputDir, { recursive: true });
    }
  }
  return offlinePlugins.map(({ name }) => name);
}
