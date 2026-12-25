import {
  Blocks,
  Bot,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  LockKeyhole,
} from "lucide-react";
import { memo, useState } from "react";
import { TID_AUTOMATIONS_OPEN } from "@aibuddy/shared/test-ids";
import type { BuddyNavigationProps, ProjectSidebarProps } from "@/project-sidebar/contract.js";
import { Button } from "@/components/ui/button.js";
import { NewTaskButtonGroup } from "@/NewTaskButtonGroup.js";
import { useAIbuddyIntl } from "@/i18n/IntlProvider.js";
import { WebRemoteControlDeviceHeader } from "@/web-remote-control/WebRemoteControlDeviceHeader.js";
import { NavPrimarySlot } from "@/extension-slots/index.js";

/** 顶部导航只展示 Shell 的选中状态，路由仍由 Shell 唯一持有。 */
// 展开偏好会更新侧栏父组件；导航按原 props 和稳定命令隔离，避免无关菜单跟随渲染。
export const ProjectSidebarNavigation = memo(function ProjectSidebarNavigation({
  props,
  onCreate,
}: {
  props: Pick<
    ProjectSidebarProps,
    | "isWebRemoteControl"
    | "onOpenBuddy"
    | "buddyActive"
    | "buddyOpening"
    | "buddyUnread"
    | "onOpenAutomations"
    | "automationsActive"
    | "onOpenPluginStore"
    | "pluginStoreActive"
    | "webRemoteControlWorkspaceSwitcher"
    | "navPrimarySlot"
    | "workspacePath"
    | "workspaceIdentity"
    | "workspaceRemoteSessionId"
  >;
  onCreate(): void;
}) {
  const { intl } = useAIbuddyIntl();
  const hasBuddy = !!props.onOpenBuddy && !props.isWebRemoteControl;
  const deviceNavigation = props.webRemoteControlWorkspaceSwitcher?.deviceNavigation;
  return (
    <div
      data-testid="sidebar-primary-navigation"
      className={`flex flex-col gap-1 px-2 py-3 ${props.isWebRemoteControl && !deviceNavigation ? "max-md:pt-11" : ""}`}
    >
      {/* Relay V2 远控：当前电脑是项目与任务的上一级，放在导航首行；手机端占用原顶部留白。 */}
      {deviceNavigation ? <WebRemoteControlDeviceHeader navigation={deviceNavigation} /> : null}
      {hasBuddy ? (
        <Button
          variant="ghost"
          size="lg"
          data-testid="buddy-open"
          aria-busy={!!props.buddyOpening}
          disabled={props.buddyOpening}
          aria-pressed={!!props.buddyActive && !props.automationsActive && !props.pluginStoreActive}
          className="w-full justify-start gap-2 aria-pressed:bg-selected"
          onClick={props.onOpenBuddy}
        >
          <Bot className="size-4" aria-hidden />
          Buddy
          {props.buddyOpening && (
            <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden />
          )}
          {props.buddyUnread && (
            <span
              className="ml-auto size-2 rounded-full bg-icon-blue"
              role="img"
              aria-label={intl.formatMessage({ id: "buddy.unread" })}
            />
          )}
        </Button>
      ) : (
        <NewTaskButtonGroup onCreateTask={onCreate} />
      )}
      {/* 远控主视图会把自动化和插件市场重置为聊天；入口必须一同隐藏，避免点击无效。 */}
      {!props.isWebRemoteControl && props.onOpenAutomations ? (
        <Button
          variant="ghost"
          size="lg"
          className={`w-full justify-start gap-2 ${props.automationsActive ? "bg-selected text-foreground" : ""}`}
          aria-pressed={props.automationsActive ?? false}
          data-testid={TID_AUTOMATIONS_OPEN}
          // 点击事件不能进入业务导航的可选 automationId 参数。
          onClick={() => props.onOpenAutomations?.()}
        >
          <CalendarClock className="size-4" />
          {intl.formatMessage({ id: "workspace.openScheduledSettings" })}
        </Button>
      ) : null}
      {!hasBuddy && <SidebarExtensions props={props} />}
    </div>
  );
});

export function SidebarExtensions({
  props,
}: {
  props: Pick<
    ProjectSidebarProps,
    | "isWebRemoteControl"
    | "onOpenPluginStore"
    | "pluginStoreActive"
    | "navPrimarySlot"
    | "workspacePath"
    | "workspaceIdentity"
    | "workspaceRemoteSessionId"
  >;
}) {
  const { intl } = useAIbuddyIntl();
  return (
    <>
      {!props.isWebRemoteControl ? (
        <Button
          variant="ghost"
          size="lg"
          className={`w-full justify-start gap-2 ${props.pluginStoreActive ? "bg-selected text-foreground" : ""}`}
          aria-pressed={props.pluginStoreActive ?? false}
          data-testid="plugin-store-sidebar-open"
          onClick={() => props.onOpenPluginStore?.()}
        >
          <Blocks className="size-4" />
          {intl.formatMessage({ id: "workspace.openPluginsSettings" })}
        </Button>
      ) : null}
      {/* 扩展导航条目（nav.primary）：手机远控与「插件市场」一同隐藏；逻辑都在 extension-slots。 */}
      {!props.isWebRemoteControl && props.navPrimarySlot ? (
        <NavPrimarySlot
          workspacePath={props.workspacePath}
          {...(props.workspaceIdentity ? { workspaceIdentity: props.workspaceIdentity } : {})}
          {...(props.workspaceRemoteSessionId
            ? { workspaceRemoteSessionId: props.workspaceRemoteSessionId }
            : {})}
          {...props.navPrimarySlot}
        />
      ) : null}
    </>
  );
}

export function BuddySideSessions({
  buddySideSessions,
  onOpenBuddySideSession,
}: BuddyNavigationProps) {
  const { intl } = useAIbuddyIntl();
  const [open, setOpen] = useState(true);
  if (!buddySideSessions?.length || !onOpenBuddySideSession) return null;
  const hint = intl.formatMessage({ id: "buddy.readOnly" });
  return (
    <section className="min-w-0 px-2" aria-label={intl.formatMessage({ id: "buddy.side" })}>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="mb-1 max-w-full gap-1 px-2.5 font-medium text-foreground-subtle"
        data-testid="buddy-side-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {intl.formatMessage({ id: "buddy.side" })}
        {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
      </Button>
      {open &&
        buddySideSessions.map((row) => (
          <Button
            key={row.sessionId}
            type="button"
            variant="ghost"
            size="lg"
            title={row.title + " · " + hint}
            className="flex w-full min-w-0 justify-start gap-2 font-normal"
            data-testid="buddy-side-session"
            onClick={() => onOpenBuddySideSession(row.sessionId)}
          >
            <Bot className="size-4 text-foreground-subtle" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-left">{row.title}</span>
            {(row.status === "waiting" || row.status === "blocked") && (
              <span className="max-w-1/3 shrink-0 truncate text-ui-sm text-foreground-subtle">
                {intl.formatMessage({ id: "subagentDirectory.status." + row.status })}
              </span>
            )}
            {row.status === "running" && (
              <span
                role="img"
                aria-label={intl.formatMessage({ id: "offPeak.status.running" })}
                className="size-1.5 shrink-0 rounded-full bg-success"
              />
            )}
            <LockKeyhole role="img" aria-label={hint} className="size-3 text-foreground-subtle" />
          </Button>
        ))}
    </section>
  );
}
