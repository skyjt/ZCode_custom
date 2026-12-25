import {
  SessionControlError,
  type AppSessionControlDependencies,
  type AppSessionRef,
  type SessionSummary,
} from "@aibuddy/session-control/contracts";
import type { ProjectTask, ProjectTree } from "#src/project/contract.js";
import type { AppControlServiceDependencies } from "./contract.js";
import { getAppControlBinding } from "./context.js";
import { appScopeIncludesTask } from "./discovery.js";

const CANDIDATES = 32;
const RESULTS = 8;
const SENSITIVE =
  /密码|口令|密钥|令牌|凭证|private key|api[ _-]?key|secret|passw(?:or)?d|bearer|authorization|cookie|token\s*[=:：]|sk-[a-z\d_-]{10,}/iu;
const key = (value: { workspaceIdentity?: string; workspacePath: string }) =>
  value.workspaceIdentity?.trim() || value.workspacePath;
const cursorFor = (task: ProjectTask) =>
  Buffer.from(JSON.stringify([task.hostId, key(task), task.workspacePath, task.taskId])).toString(
    "base64url",
  );

export function createProjectHistorySearch(
  deps: AppControlServiceDependencies,
  summarize: (task: ProjectTask) => SessionSummary<AppSessionRef>,
): AppSessionControlDependencies["sessions"]["listSessions"] {
  return async (context, input, grants) => {
    const binding = getAppControlBinding(context);
    const grant = grants[0];
    if (
      context.caller === "client" ||
      !grant ||
      grants.length !== 1 ||
      grant.fence !== binding.connectionId ||
      grant.scope.scope === "host" ||
      grant.scope.sourceServerId !== deps.sourceServerId
    )
      throw new SessionControlError("forbidden", "Current history scope required");
    const scope = grant.scope;
    const root = context.rootSession;
    const query = input.query!.trim();
    function authorizedTasks(tree: ProjectTree) {
      getAppControlBinding(context);
      const projectId = scope.scope === "project" ? scope.projectId : null;
      const validProject =
        projectId === null ||
        tree.projects.some(
          (p) => p.id === projectId && p.hostId === deps.sourceServerId && !p.deleted,
        );
      const tasks = tree.tasks.filter((task) => appScopeIncludesTask(scope, task));
      if (
        !validProject ||
        !tasks.some(
          (task) =>
            task.taskId === root.sessionId &&
            key(task) === key(root) &&
            task.workspacePath === root.workspacePath,
        )
      )
        throw new SessionControlError("forbidden", "Caller project changed");
      return tasks.filter(
        (task) =>
          task.taskId !== root.sessionId &&
          (input.archived === "include" || task.archived === (input.archived === "only")),
      );
    }
    const tasks = authorizedTasks(await deps.projects.readTree()).sort(
      (a, b) => b.updatedAt - a.updatedAt || a.taskId.localeCompare(b.taskId),
    );
    const start = input.cursor
      ? tasks.findIndex((task) => cursorFor(task) === input.cursor) + 1
      : 0;
    if (input.cursor && start === 0)
      throw new SessionControlError("invalid_input", "History cursor expired");
    const batch = tasks.slice(start, start + CANDIDATES);
    const sessions = [];
    const limit = Math.min(input.limit ?? RESULTS, RESULTS);
    let scanned = 0;
    if (batch.length) {
      const page = await deps.tasks.listTaskList({
        kind: "all",
        workspaceScopes: "host",
        taskIds: batch.map((task) => task.taskId),
        sortBy: "updated",
        search: query,
        limit: batch.length,
      });
      getAppControlBinding(context);
      // 查询期间可移动、删除或归档任务，返回前再次向项目 owner 验证身份。
      const current = new Map(
        authorizedTasks(await deps.projects.readTree()).map((task) => [task.taskId, task]),
      );
      const indexed = new Map(page.items.map((item) => [item.taskId, item]));
      const needle = query.toLowerCase();
      for (const task of batch) {
        scanned++;
        const now = current.get(task.taskId);
        const row = indexed.get(task.taskId);
        if (
          !now ||
          !row ||
          cursorFor(now) !== cursorFor(task) ||
          key(row) !== key(task) ||
          row.workspacePath !== task.workspacePath
        )
          continue;
        // 列表还会返回仅标题命中时的首段预览，只交付包含原查询字面的片段。
        const matchedText = (row.searchSnippets ?? [row.searchSnippet]).find(
          (s) => s?.toLowerCase().includes(needle) && !SENSITIVE.test(s),
        );
        if (!matchedText) continue;
        sessions.push({ ...summarize(now), matchedText });
        if (sessions.length >= limit) break;
      }
    }
    return {
      sessions,
      searchScope: { scopes: [scope], unavailableSources: [] },
      ...(start + scanned < tasks.length && scanned
        ? { nextCursor: cursorFor(batch[scanned - 1]!) }
        : {}),
    };
  };
}
