import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { extract } from "tar";

// 仅在打包机上校验和展开。客户端不需要解压权限、网络、Rust 或用户级配置。
const archives = {
  "cua-driver-0.85.0-linux-x64.tar.gz":
    "a7e14c2c582bf0bfd4f439ca0d12d85e12a09d4d76293257fe60569db6b03664",
  "gtk37-linux-x64.tar.gz": "84892970d93902886b4172cb76354443f7117d479f08f5f74e1da66559ee5538",
};

export async function stageUosRuntime(destination) {
  await mkdir(destination, { recursive: true });
  for (const [name, checksum] of Object.entries(archives)) {
    const file = join(import.meta.dirname, "../resources/uos-runtime", name);
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(file)) digest.update(chunk);
    if (digest.digest("hex") !== checksum) throw new Error("Invalid UOS runtime archive " + name);
    await extract({
      cwd: destination,
      file,
      strict: true,
      preserveOwner: false,
    });
  }
  await chmod(join(destination, "cua/cua-driver"), 0o755);
}
