import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { MainToPreinstalledToolsMessage } from "@aibuddy/shared/preinstalled-tools";
import { resolvePreinstalledToolsPaths } from "@aibuddy/shared/preinstalled-tools/node";

type Configuration = Pick<
  Extract<MainToPreinstalledToolsMessage, { type: "initialize" }>,
  "dataRoot" | "release" | "tools"
>;

async function list(path: string) {
  try {
    return await readdir(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Linux 空目录过去也会启动常驻进程。此处只判断是否需要同步，安装事实仍由子进程校验。 */
export async function needsPreinstalledToolsStartup(config: Configuration): Promise<boolean> {
  if (config.tools?.some((tool) => tool.manifest !== null)) return true;
  const { binDir, toolsDir } = resolvePreinstalledToolsPaths(config);
  try {
    if ((await list(binDir)).length) return true;
    for (const name of await list(toolsDir)) {
      // 查看设置也会生成空的 staging / versions，不能让下次启动因此退化为常驻。
      if (!config.tools?.some((tool) => tool.toolId === name)) return true;
      const root = join(toolsDir, name);
      for (const entry of await list(root)) {
        if (entry !== "staging" && entry !== "versions") return true;
        if ((await list(join(root, entry))).length) return true;
      }
    }
    return false;
  } catch {
    // 权限或目录异常时保留原启动及恢复路径。
    return true;
  }
}
