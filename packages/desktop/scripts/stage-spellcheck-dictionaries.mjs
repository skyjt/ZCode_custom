import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import yauzl from "yauzl";

// https://github.com/electron/electron/releases/download/v44.7.0/SHASUMS256.txt
const version = "44.7.0";
const sha256 = "29cc45950a87c913e41914075e8923bb408d7e447775c1206b5d9e8144df4a35";
const archive = fileURLToPath(new URL("../resources/hunspell_dictionaries.zip", import.meta.url));

// 构建时展开，应用启动无需解压或读取整个词典包。只接受官方包内的单层文件。
export async function stageSpellcheckDictionaries(resources, electronVersion) {
  if (electronVersion !== version)
    throw new Error("Update the offline dictionaries for this Electron version");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  if (hash.digest("hex") !== sha256) throw new Error("Invalid Electron dictionary archive");
  const target = join(resources, "dictionaries");
  await mkdir(target, { recursive: true });
  await new Promise((resolve, reject) => {
    yauzl.open(archive, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      const fail = (cause) => {
        zip.close();
        reject(cause);
      };
      zip.once("error", fail);
      zip.once("end", resolve);
      zip.on("entry", (entry) => {
        if (!/^(?:[a-zA-Z0-9-]+\.bdic|LICENSE|COPYING(?:\.[A-Z0-9a-z]+)?)$/.test(entry.fileName))
          return fail(new Error("Unexpected dictionary archive entry"));
        zip.openReadStream(entry, (readError, stream) => {
          if (readError) return fail(readError);
          pipeline(stream, createWriteStream(join(target, entry.fileName))).then(
            () => zip.readEntry(),
            fail,
          );
        });
      });
      zip.readEntry();
    });
  });
}
