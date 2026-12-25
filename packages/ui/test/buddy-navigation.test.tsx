// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { AIbuddyAutomation } from "@aibuddy/shared";
import {
  ProjectSidebarNavigation,
  BuddySideSessions,
} from "@/project-sidebar/ProjectSidebarNavigation.js";
import { BuddyAutomationOverview } from "@/project-sidebar/BuddyAutomationOverview.js";
import { BuddyWelcome, BuddyExamples } from "@/v4/ConversationDraftEmptyState.js";
import { getConversationContentWidthClassName } from "@/v4/conversationLayout.js";
import { BuddyTaskIcon } from "@/components/TaskTitleOverflowText.js";
import { selectProjectRows } from "@/project-sidebar/view.js";
import { projectGroupedNodes } from "@/project-sidebar/grouped-view.js";
import { selectBuddySidebarTree, selectBuddyWorkRows } from "@/project-sidebar/buddyWorkRows.js";
import { attachTaskListRowActivity } from "@/v4/taskListRowActivity.js";
import { pendingPermissionToLegacyRequest } from "@/v4/pendingInteractionAdapter.js";
import type { ProjectTask } from "@/project-sidebar/contract.js";

const view = vi.hoisted(() => ({
  automations: [] as AIbuddyAutomation[],
  tasks: [] as ProjectTask[],
  offPeakTasks: [],
  toggle: vi.fn(),
  refresh: vi.fn(),
  error: false,
  loading: false,
  pending: false,
}));
vi.mock("@/project-sidebar/useBuddyAutomationOverview.js", () => ({
  useBuddyAutomationOverview: () => view,
}));
vi.mock("@/i18n/IntlProvider.js", async () => {
  const { default: zh } = await import("@/i18n/locales/zh-CN.js");
  return {
    useAIbuddyIntl: () => ({
      locale: "zh-CN",
      intl: {
        formatMessage: ({ id }: { id: string }, params?: Record<string, string>) =>
          zh[id]?.replace("{when}", params?.when ?? "") ?? id,
      },
    }),
  };
});
vi.mock("@/project-sidebar/contract.js", () => ({
  LEGACY_SINGLE_ROOT_PROJECT_PREFIX: "legacy-single-root:",
}));
vi.mock("@/extension-slots/index.js", () => ({ NavPrimarySlot: () => null }));
vi.mock("@/web-remote-control/WebRemoteControlDeviceHeader.js", () => ({
  WebRemoteControlDeviceHeader: () => null,
}));
vi.mock("@/NewTaskButtonGroup.js", () => ({ NewTaskButtonGroup: () => <button>手动</button> }));
vi.mock("@/settings/SettingsPageParts.js", () => ({ SETTINGS_FRAME_CONTENT_CLASSNAME: "" }));
const buddy = vi.fn(),
  side = vi.fn(),
  manage = vi.fn(),
  open = vi.fn();
const props = {
  workspacePath: "/work",
  onOpenBuddy: buddy,
  onOpenBuddySideSession: side,
  onManage: manage,
  onOpenSession: open,
};
const sessions = [{ sessionId: "nested-1", title: "金额核对", status: "running" }];
let root: Root;
const mount = (node: React.ReactNode) => act(() => root.render(node));
const get = (id: string) =>
  document.querySelector<HTMLButtonElement>('[data-testid="' + id + '"]')!;
const click = (id: string) => act(() => get(id).click());
const title = "核对合同台账";
const workId = "sess_buddy_work_" + "a".repeat(32) + "_aa622af3-53c4-457e-ace2-b13c030220ac";
const task = {
  workspacePath: "/work",
  hostId: "local",
  taskId: workId,
  status: "running",
  title,
  updatedAt: 1,
} as ProjectTask;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  Object.assign(view, { automations: [], tasks: [], error: false, loading: false, pending: false });
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
describe("Buddy desktop navigation", () => {
  it("keeps only two primary entries and preserves non-Buddy surfaces", () => {
    const auto = vi.fn();
    mount(
      <ProjectSidebarNavigation props={{ ...props, onOpenAutomations: auto }} onCreate={vi.fn()} />,
    );
    expect(get("sidebar-primary-navigation").querySelectorAll("button")).toHaveLength(2);
    expect(get("buddy-open").querySelector("svg.lucide-bot")).not.toBeNull();
    click("buddy-open");
    expect(buddy).toHaveBeenCalledOnce();
    mount(
      <ProjectSidebarNavigation
        props={{ workspacePath: "/work", isWebRemoteControl: true }}
        onCreate={vi.fn()}
      />,
    );
    expect(get("buddy-open")).toBeNull();
    expect(document.body.textContent).toContain("手动");
  });
  it("keeps installed extension navigation without the marketplace", () => {
    mount(<ProjectSidebarNavigation props={{ workspacePath: "/work" }} onCreate={vi.fn()} />);
    expect(get("plugin-store-sidebar-open")).toBeNull();
    expect(document.body.textContent).toContain("手动");
  });
  it("keeps the Buddy icon visible and prevents duplicate clicks while the host opens", () => {
    mount(<ProjectSidebarNavigation props={{ ...props, buddyOpening: true }} onCreate={vi.fn()} />);
    const button = get("buddy-open");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.querySelector("svg.lucide-bot")).not.toBeNull();
    button.click();
    expect(buddy).not.toHaveBeenCalled();
  });
  it("opens only the selected branch and can collapse without submitting anything", () => {
    mount(<BuddySideSessions {...props} buddySideSessions={sessions} />);
    expect(get("buddy-side-session").querySelector("svg.lucide-bot")).not.toBeNull();
    click("buddy-side-session");
    expect(side).toHaveBeenCalledWith("nested-1");
    click("buddy-side-toggle");
    expect(get("buddy-side-session")).toBeNull();
    expect(buddy).not.toHaveBeenCalled();
  });
  it("checks owner instead of title, keeps activity separate from persisted status", () => {
    const manual = { ...task, taskId: "manual" };
    const main = { ...task, taskId: "sess_buddy_main_" + "a".repeat(32) };
    const archived = { ...task, archived: true };
    mount(
      <>
        <BuddyTaskIcon taskId={workId} />
        <BuddyTaskIcon taskId={manual.taskId} />
      </>,
    );
    expect(document.querySelectorAll("svg.lucide-bot")).toHaveLength(1);
    expect(selectBuddyWorkRows([manual, main, archived, task]).map((r) => r.status)).toEqual([
      "unknown",
    ]);
    const live = attachTaskListRowActivity(task, {
      phase: "running",
      hasBackgroundWork: false,
      lastActivityAt: 5,
    });
    expect(selectBuddyWorkRows([live])[0]?.status).toBe("running");
  });
  it("removes only the primary session in projects, pinned, recent, unread and grouped views", () => {
    const normal = { ...task, projectId: "p", taskId: "manual", unreadAt: 4 };
    const main = { ...normal, taskId: "sess_buddy_main_" + "a".repeat(32) };
    const host = {
      projects: [
        {
          id: "p",
          name: "周报",
          hostId: "local",
          deleted: false,
          pinned: false,
          nameOverridden: false,
          roots: [],
          position: 0,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      tasks: [main, normal],
    };
    const tree = selectBuddySidebarTree(host);
    expect(host.tasks).toHaveLength(2);
    expect(selectProjectRows(tree, { kind: "project", projectId: "p" })).toEqual([normal]);
    expect(selectProjectRows(tree, { kind: "timeline" })).toEqual([normal]);
    expect(selectProjectRows(tree, { kind: "unread" })).toEqual([normal]);
    expect(
      projectGroupedNodes(tree.tasks, { groups: [], members: [], order: [] }, new Set()),
    ).toMatchObject([{ type: "task", task: normal }]);
    const pinned = selectBuddySidebarTree({ projects: [], tasks: [{ ...main, pinned: true }] });
    expect(selectProjectRows(pinned, { kind: "pinned" })).toEqual([]);
  });
  it("shows waiting and blocked states, preserves the management entrance and prioritizes blocked work", () => {
    const rows = [
      ...sessions,
      { sessionId: "waiting", title: "等待材料", status: "waiting" },
      { sessionId: "blocked", title: "待确认", status: "blocked" },
    ];
    mount(<BuddyAutomationOverview {...props} buddySideSessions={rows} />);
    expect(document.body.textContent).toContain("运行中");
    expect(document.body.textContent).toContain("等待中");
    expect(get("buddy-side-activity").textContent).toContain("已阻塞");
    click("buddy-side-activity");
    expect(side).toHaveBeenCalledWith("blocked");
    click("buddy-manage");
    expect(manage).toHaveBeenCalledOnce();
    mount(<BuddySideSessions {...props} buddySideSessions={rows} />);
    expect(document.body.textContent).toContain("等待中");
    expect(document.body.textContent).toContain("已阻塞");
  });
  it("shows live work and lets the user pause a scheduled definition without reconfiguring it", () => {
    const item = {
      automationId: "auto-a",
      title: "每周核对",
      recurring: true,
      cronExpr: "0 9 * * 1",
      enabled: true,
      lifecycleStatus: "active",
      nextRunAt: Date.now() + 60000,
    } as AIbuddyAutomation;
    view.tasks = [task];
    view.automations = [
      item,
      { ...item, automationId: "auto-b", title: "上周", lifecycleStatus: "completed" },
    ];
    mount(<BuddyAutomationOverview {...props} buddySideSessions={sessions} />);
    expect(document.body.textContent).toContain(title);
    click("buddy-work-session");
    expect(open).toHaveBeenCalledWith({
      sessionId: workId,
      workspacePath: "/work",
      workspaceIdentity: undefined,
    });
    click("buddy-scheduled");
    expect(document.body.textContent).toContain(item.title);
    expect(document.querySelectorAll('[data-testid="buddy-toggle-schedule"]')).toHaveLength(1);
    click("buddy-toggle-schedule");
    expect(view.toggle).toHaveBeenCalledWith(item);
    click("buddy-schedule-details");
    expect(manage).toHaveBeenCalledWith(item.automationId);
  });
  it("distinguishes empty, loading and failure", () => {
    mount(<BuddyAutomationOverview {...props} />);
    click("buddy-empty-open");
    expect(buddy).toHaveBeenCalledOnce();
    view.loading = true;
    mount(<BuddyAutomationOverview {...props} />);
    expect(get("buddy-empty-open")).toBeNull();
    view.loading = false;
    view.error = true;
    mount(<BuddyAutomationOverview {...props} />);
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(get("buddy-empty-open")).toBeNull();
  });
});

it("Buddy 的审批保留允许和拒绝，不从对话切换权限", () => {
  const prompt = {
    interactionId: "restart",
    payload: {
      kind: "permission",
      toolCallId: "t",
      toolName: "run",
      summary: "confirm",
      detail: {},
      modeSwitch: "fullAccessOnly",
      options: [
        { optionId: "allowOnce", label: "允许", kind: "allowOnce" },
        { optionId: "deny", label: "拒绝", kind: "deny" },
      ],
    },
  } as Parameters<typeof pendingPermissionToLegacyRequest>[1];
  const actions = (id: string) =>
    pendingPermissionToLegacyRequest(id, prompt).options.map((option) => option.optionId);
  expect(actions("sess_buddy_main_" + "a".repeat(32))).toEqual(["allowOnce", "deny"]);
  expect(actions("project")).toEqual(["allowOnce", "deny", "fullAccess"]);
});

describe("Buddy 独立主对话", () => {
  it("三个本地示例只回填草稿，不提交表单", () => {
    const insert = vi.fn();
    const submit = vi.fn();
    mount(
      <form onSubmit={submit}>
        <BuddyWelcome />
        <BuddyExamples onInsert={insert} />
      </form>,
    );
    expect(get("buddy-welcome").querySelector("svg")).not.toBeNull();
    expect(get("buddy-welcome").textContent).toContain("Buddy");
    const buttons = get("buddy-examples").querySelectorAll("button");
    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      expect(button.type).toBe("button");
      act(() => button.click());
    }
    expect(insert.mock.calls.flat()).toEqual([
      expect.stringContaining("提醒"),
      expect.stringContaining("上次"),
      expect.stringContaining("材料"),
    ]);
    expect(submit).not.toHaveBeenCalled();
  });
  it("仅 Buddy 历史采用阅读列，普通项目和空白会话的宽度保持不变", () => {
    expect(getConversationContentWidthClassName({ centeredEmptyLayout: false })).toBe(
      "w-full max-w-6xl",
    );
    expect(
      getConversationContentWidthClassName({ centeredEmptyLayout: true, buddyChat: true }),
    ).toBe("max-w-2xl");
    expect(
      getConversationContentWidthClassName({ centeredEmptyLayout: false, buddyChat: true }),
    ).toBe("w-full max-w-3xl");
  });
});
