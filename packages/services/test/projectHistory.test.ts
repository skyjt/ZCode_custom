import assert from "node:assert/strict";
import test from "node:test";
import {
  createAppControlService,
  type AppControlServiceDependencies,
} from "../src/app-control/index.js";
import { buildSearchableTextFromSnapshot } from "../src/aibuddy-agent/aibuddyTaskIndexSyncer.js";

const query = { searchIn: "messages" as const, query: "成本_15%" };
function task(taskId: string, projectId: string | null = "one") {
  return {
    taskId,
    hostId: "local",
    projectId,
    workspacePath: "/same",
    title: "周会",
    archived: false,
    pinned: false,
    updatedAt: 5,
  };
}
async function fixture(project: string | null = "one") {
  const root = task("sess_self", project);
  const tasks = [
    root,
    task("sess_other", "two"),
    task("sess_old", project),
    { ...task("sess_archived", project), archived: true },
  ];
  const tree = {
    projects: [
      { id: "one", hostId: "local" },
      { id: "two", hostId: "local" },
    ],
    tasks,
  };
  const batches: string[][] = [];
  let afterRead = () => {};
  const abort = new AbortController();
  const service = createAppControlService({
    sourceServerId: "local",
    projects: { readTree: async () => tree, readProjects: async () => tree.projects },
    tasks: {
      listTaskList: async (input: { taskIds: string[] }) => {
        batches.push(input.taskIds);
        const items = tasks
          .filter((t) => input.taskIds.includes(t.taskId))
          .map((t) => ({
            ...t,
            searchSnippet:
              t.taskId === "sess_secret" ? "成本_15% API_KEY=test" : "当时选择成本_15% 方案",
          }));
        afterRead();
        return { items, total: items.length, hasMore: false };
      },
    },
  } as unknown as AppControlServiceDependencies);
  const binding = {
    connectionId: "current",
    sourceServerId: "local",
    signal: abort.signal,
    assertCurrent() {},
  };
  const ctx = await service.bind({
    ...binding,
    workspacePath: root.workspacePath,
    callerSessionId: root.taskId,
  });
  const control = service.control;
  return {
    tasks,
    batches,
    abort,
    service,
    binding,
    ctx,
    control,
    afterRead: (f: () => void) => {
      afterRead = f;
    },
  };
}
test("项目归属优先于同名路径，默认排除自身、归档和疑似凭据，保留正文出处", async () => {
  const { tasks, batches, ctx, control, service, binding } = await fixture();
  tasks.push(task("sess_secret"));
  const result = await control.listSessions(ctx, query);
  assert.deepEqual(batches, [["sess_old", "sess_secret"]]);
  assert.equal(result.sessions.length, 1);
  assert.equal(result.sessions[0]?.session.sessionId, "sess_old");
  assert.equal(result.sessions[0]?.matchedText, "当时选择成本_15% 方案");
  assert.equal(
    (await control.listSessions(ctx, { ...query, archived: "only" })).sessions[0]?.session
      .sessionId,
    "sess_archived",
  );
  const client = await service.bindClient({ ...binding, kind: "client", clientId: "test" });
  await assert.rejects(control.listSessions(client, query), { code: "forbidden" });
});
test("未分类会话按身份隔离，空页可继续且每次最多检查32项", async () => {
  const { tasks, batches, ctx, control } = await fixture(null);
  tasks.push({ ...task("sess_wrong", null), workspaceIdentity: "elsewhere" } as ReturnType<
    typeof task
  >);
  for (let i = 0; i < 33; i++) tasks.push({ ...task("sess_" + i, null), updatedAt: 10 });
  const result = await control.listSessions(ctx, { ...query, query: "无命中" });
  assert.equal(result.sessions.length, 0);
  assert.equal(batches[0]?.length, 32);
  assert.ok(result.nextCursor);
  await control.listSessions(ctx, { ...query, query: "无命中", cursor: result.nextCursor });
  assert.equal(batches[1]?.length, 2);
  assert.ok(!batches.flat().includes("sess_wrong"));
  const limited = await control.listSessions(ctx, { ...query, limit: 1 });
  assert.equal(limited.sessions.length, 1);
  const more = await control.listSessions(ctx, { ...query, limit: 1, cursor: limited.nextCursor });
  assert.notEqual(limited.sessions[0]?.session.sessionId, more.sessions[0]?.session.sessionId);
});
test("索引读取期间项目变更或调用取消，不交付旧片段", async () => {
  const a = await fixture();
  a.afterRead(() => {
    a.tasks[2]!.projectId = "two";
  });
  assert.equal((await a.control.listSessions(a.ctx, query)).sessions.length, 0);
  const b = await fixture();
  b.afterRead(() => b.abort.abort());
  await assert.rejects(b.control.listSessions(b.ctx, query), { code: "cancelled" });
});
test("正文索引保持原有上限，同时找到开头与最后一次更正", () => {
  function read(texts: string[]) {
    return buildSearchableTextFromSnapshot({
      messages: texts.map((text) => ({ info: { role: "user" }, parts: [{ type: "text", text }] })),
      projection: {},
    } as never);
  }
  assert.equal(read(["第一条", "第二条"]), "第一条\n第二条");
  const text = read(["项目最初要求", "x".repeat(300000), "最终更正"]);
  assert.ok(text.startsWith("项目最初要求"));
  assert.ok(text.endsWith("最终更正"));
  assert.ok(text.length <= 200000);
});
