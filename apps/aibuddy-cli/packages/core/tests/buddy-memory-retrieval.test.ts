import { dirname, join, resolve } from "node:path";
import { createSessionId } from "@aibuddy/contracts";
import { expect, it, vi } from "vitest";
import { resolveProjectMemoryRoot } from "../src/memory/project-root.js";
import { MemoryFileSystem } from "./memory-test-utils.js";
import { createTestAgentRuntime } from "./test-agent-runtime.js";
import { createTestSessionEventStore } from "./test-event-store.js";
import { createTestModelFactory } from "./test-runtime-model.js";

const sessionId = createSessionId("buddy_main_" + "8".repeat(32));
const workspacePath = resolve("project");
const cliStorageRoot = resolve("storage");
const root = join(
  dirname(resolveProjectMemoryRoot({ cliStorageRoot, workspacePath })),
  "buddy-memory",
);
const index = join(root, "MEMORY.md");
const selected = join(root, "case-travel.md");

function fixture() {
  const files = new MemoryFileSystem({
    [index]: [
      "- [报销](case-travel.md) — 申请出差费用",
      "- [开票](case-sales.md) — 销售申请",
      "- [登录](case-login.md) — access_token=sensitive-example",
      "- [偏好](core-format.md) — 个人习惯",
      "- [其他](../case-other.md) — 越界",
    ].join("\n"),
    [selected]: "整理票据、交财务",
    [join(root, "case-sales.md")]: "销售部资料",
    [join(root, "case-login.md")]: "保密资料",
    [join(root, "core-format.md")]: "使用公文格式",
  });
  const rankCases = vi.fn(async () => [0, 0, 999]);
  const recallBank = vi.fn(async () => ["先核对到账时间", "密码是示例", "第三条参考", "超出限制"]);
  const open = (
    query: string,
    enabled = true,
    remote = false,
    id = sessionId,
    displayInput?: string,
  ) => {
    let prompt = "";
    const runtime = createTestAgentRuntime(
      id,
      {
        workingDirectory: workspacePath,
        titleGeneration: { enabled: false },
        memory: { cliStorageRoot, enabled, extractionEnabled: false, use: true },
      },
      {
        eventStore: createTestSessionEventStore(),
        fileSystemPort: files,
        isRemoteWorkspace: () => remote,
        readBuddyMemory: async () => ({ enabled, port: { rankCases, recallBank } }),
        modelFactory: createTestModelFactory({
          async generateText(request) {
            prompt = JSON.stringify(request.messages);
            return {
              finishReason: "stop",
              text: "已核对",
              usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
            };
          },
        }),
      },
    );
    return runtime.executeTurn(query, undefined, { displayInput }).then(() => prompt);
  };
  return { files, rankCases, recallBank, open };
}

it("语义结果仅指向有效本地索引，核心偏好不参与重排，外部库单独标记和过滤", async () => {
  const { files, rankCases, recallBank, open } = fixture();
  const query = "差旅如何处理？";
  const prompt = await open(query);
  expect(rankCases).toHaveBeenCalledTimes(1);
  expect(rankCases).toHaveBeenCalledWith(
    expect.objectContaining({
      query,
      documents: ["报销 — 申请出差费用", "开票 — 销售申请"],
    }),
  );
  expect(recallBank).toHaveBeenCalledWith(expect.objectContaining({ query }));
  expect(prompt).toContain("使用公文格式");
  expect(prompt).toContain("整理票据、交财务");
  expect(prompt).not.toContain("销售部资料");
  expect(prompt).toContain("Hindsight");
  expect(prompt).toContain("先核对到账时间");
  expect(prompt).not.toContain("密码是示例");
  expect(prompt).not.toContain("超出限制");
  expect(files.readRequests.filter((r) => r.path === selected)).toHaveLength(1);
  delete files.files[selected];
  expect(await open(query)).not.toContain("整理票据、交财务");
});

it("没有本地索引时也支持查询既有 Hindsight 库，服务失败时回退本地文本", async () => {
  const { files, rankCases, recallBank, open } = fixture();
  rankCases.mockRejectedValueOnce(new Error("unavailable"));
  recallBank.mockRejectedValueOnce(new Error("unavailable"));
  expect(await open("出差费用怎么申请？")).toContain("整理票据、交财务");
  delete files.files[index];
  expect(await open("历史流程")).toContain("先核对到账时间");
  expect(rankCases).toHaveBeenCalledTimes(1);
});

it("疑似凭据、临时请求、纠错、遗忘和非主会话不发送检索请求", async () => {
  const { rankCases, recallBank, open } = fixture();
  for (const input of [
    "API_KEY=example",
    "仅本次使用",
    "纠正报销流程",
    "忘掉刚才说的",
    "长".repeat(513),
  ]) {
    await open(input);
  }
  await open("关闭", false);
  await open("远程", true, true);
  await open("项目", true, false, createSessionId("regular"));
  expect(rankCases).not.toHaveBeenCalled();
  expect(recallBank).not.toHaveBeenCalled();
});

it("同一热会话在下一轮读取开关与新供应商，Host 故障不能沿用旧配置", async () => {
  const first = vi.fn(async () => ["第一次检索"]);
  const second = vi.fn(async () => ["第二次检索"]);
  const readBuddyMemory = vi
    .fn()
    .mockResolvedValueOnce({ enabled: true })
    .mockResolvedValueOnce({ enabled: true, port: { recallBank: first } })
    .mockResolvedValueOnce({ enabled: false })
    .mockResolvedValueOnce({ enabled: true, port: { recallBank: second } })
    .mockRejectedValueOnce(new Error("Host unavailable"));
  const prompts: string[] = [];
  const runtime = createTestAgentRuntime(
    sessionId,
    {
      workingDirectory: workspacePath,
      memory: { cliStorageRoot, enabled: false, use: true, extractionEnabled: false },
      titleGeneration: { enabled: false },
    },
    {
      readBuddyMemory,
      fileSystemPort: fixture().files,
      eventStore: createTestSessionEventStore(),
      modelFactory: createTestModelFactory({
        async generateText(request) {
          prompts.push(JSON.stringify(request.messages));
          return {
            finishReason: "stop",
            text: "已核对",
            usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
          };
        },
      }),
    },
  );
  for (let i = 0; i < 5; i++) await runtime.executeTurn("第" + i + "轮");
  expect(readBuddyMemory).toHaveBeenCalledTimes(5);
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
  expect(prompts[0]).toContain("使用公文格式");
  expect(prompts[1]).toContain("第一次检索");
  expect(prompts[2]).not.toContain("第一次检索");
  expect(prompts[2]).not.toContain("使用公文格式");
  expect(prompts[3]).toContain("第二次检索");
  expect(prompts[4]).not.toContain("第二次检索");
});

it("检索只读取可见原话，重排中被删的索引不能把旧记忆带回来", async () => {
  const { files, rankCases, recallBank, open } = fixture();
  rankCases.mockImplementationOnce(async () => {
    files.files[index] = "- [开票](case-sales.md) — 销售申请";
    return [0];
  });
  const prompt = await open("内部展开的引擎文本", true, false, sessionId, "差旅怎么处理？");
  expect(recallBank).toHaveBeenCalledWith(expect.objectContaining({ query: "差旅怎么处理？" }));
  expect(prompt).not.toContain("整理票据、交财务");
  expect(prompt).not.toContain("销售部资料");
});
