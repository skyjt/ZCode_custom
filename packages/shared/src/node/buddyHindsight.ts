import childProcess from "node:child_process";
import { homedir } from "node:os";
import { z } from "zod";
import { buddyProbeResultSchema, type BuddyHindsightModels } from "../buddy-retrieval.js";

// 安装包内固定的隔离入口。项目配置与模型供应商均不得指定可执行文件、脚本或参数。
const ROOT = "/opt/AIbuddy/resources/buddy-memory";
const MAX_RESPONSE_BYTES = 32 * 1024;
const FOREGROUND_MS = 1_500;
const CLIENT_TIMEOUT_MS = 90_000;
// 明确回顾旧案例时，首次加载需要超过普通聊天的短预算，否则每次冷启动都会漏召回。
const HISTORY_REQUEST =
  /还记得|回忆|回顾|上次|之前|以前|历史案例|过往|曾经|以往|过去的|\b(?:recall|remember|last time|previously|past cases)\b/iu;
const resultSchema = z
  .object({
    status: buddyProbeResultSchema,
    ids: z
      .array(z.string().regex(/^[a-f0-9]{64}$/u))
      .max(200)
      .optional(),
  })
  .strict();
type Result = z.infer<typeof resultSchema>;
type Input = BuddyHindsightModels &
  (
    | { op: "probe" }
    | { op: "recall"; query: string; documents: readonly { id: string; text: string }[] }
  );
let indexing = false;

export async function runBuddyHindsight(
  input: Input,
  options: { dataBaseDir?: string; signal?: AbortSignal } = {},
): Promise<Result> {
  const { signal } = options;
  signal?.throwIfAborted();
  if (process.platform !== "linux" || process.arch !== "x64") return { status: "unavailable" };
  if (input.op === "recall" && indexing) return { status: "busy" };
  const child = childProcess.spawn(
    ROOT + "/python/bin/python3",
    ["-I", "-B", ROOT + "/client.py"],
    {
      cwd: ROOT,
      stdio: ["pipe", "pipe", "ignore"],
      env: {
        PATH: "/usr/bin:/bin",
        LANG: "C.UTF-8",
        HOME: homedir(),
        SSL_CERT_FILE: process.env.SSL_CERT_FILE,
        SSL_CERT_DIR: process.env.SSL_CERT_DIR,
        AIBUDDY_DATA_BASE_DIR:
          options.dataBaseDir || process.env.AIBUDDY_DATA_BASE_DIR?.trim() || homedir(),
      },
    },
  );
  if (input.op === "recall") indexing = true;
  return new Promise<Result>((resolve) => {
    let bytes = 0;
    let output = "";
    let finished = false;
    const cancel = () => {
      child.kill();
      settle({ status: "timeout" });
    };
    function settle(result: Result) {
      clearTimeout(front);
      signal?.removeEventListener("abort", cancel);
      resolve(result);
    }
    function finish(result: Result) {
      if (finished) return;
      finished = true;
      if (input.op === "recall") indexing = false;
      clearTimeout(limit);
      settle(result);
    }
    // 索引首次构建较慢。前台退回 Markdown 时允许本次同步在后台结束，禁止并发堆积。
    const front =
      input.op === "recall" && !HISTORY_REQUEST.test(input.query)
        ? setTimeout(() => settle({ status: "timeout" }), FOREGROUND_MS)
        : undefined;
    const limit = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ status: "timeout" });
    }, CLIENT_TIMEOUT_MS);
    signal?.addEventListener("abort", cancel, { once: true });
    child.once("error", () => finish({ status: "unavailable" }));
    child.stdin.once("error", () => {
      child.kill();
      settle({ status: "unavailable" });
    });
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        child.kill();
        settle({ status: "format" });
      } else output += chunk.toString("utf8");
    });
    child.once("close", (code) => {
      if (code !== 0 && !output) return finish({ status: "unavailable" });
      try {
        const result = resultSchema.parse(JSON.parse(output));
        if (input.op === "recall" && result.status === "ok" && !result.ids)
          return finish({ status: "format" });
        finish(result);
      } catch {
        finish({ status: "format" });
      }
    });
    child.stdin.end(JSON.stringify(input) + "\n");
  });
}
