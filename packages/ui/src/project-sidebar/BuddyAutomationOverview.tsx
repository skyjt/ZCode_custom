import { useMemo, useState, type ReactNode } from "react";
import { Bot, CalendarClock, ChevronRight, Clock, Moon, RefreshCw, Settings2 } from "lucide-react";
import { type AIbuddyAutomation } from "@aibuddy/shared";
import { useAIbuddyIntl } from "@/i18n/IntlProvider.js";
import { Button } from "@/components/ui/button.js";
import { SETTINGS_FRAME_CONTENT_CLASSNAME } from "@/settings/SettingsPageParts.js";
import { describeAutomationCardSchedule } from "@/settings/automationCardSchedule.js";
import {
  formatDateTime,
  hasAutomationFailureState,
  resolveAutomationStatusKind,
} from "@/settings/automationFormat.js";
import type { BuddyNavigationProps, ProjectTask } from "./contract.js";
import { useBuddyAutomationOverview } from "./useBuddyAutomationOverview.js";
import { selectBuddyWorkRows, type BuddyRowStatus } from "./buddyWorkRows.js";

interface Props extends BuddyNavigationProps {
  workspacePath: string;
  workspaceIdentity?: string;
  onManage: (automationId?: string) => void;
  onOpenSession?: (target: {
    sessionId: string;
    workspacePath: string;
    workspaceIdentity?: string;
  }) => void;
}
const statusLabels: Record<BuddyRowStatus, string> = {
  running: "subagentDirectory.status.running",
  waiting: "subagentDirectory.status.waiting",
  blocked: "subagentDirectory.status.blocked",
  completed: "offPeak.status.completed",
  cancelled: "offPeak.status.cancelled",
  failed: "offPeak.status.failed",
  paused: "offPeak.status.paused",
  lost: "buddy.lost",
  attention: "taskList.permissionTag",
  unknown: "buddy.unknown",
  queued: "offPeak.status.queued",
  claimed: "buddy.claimed",
  dispatched: "buddy.dispatched",
};

function Row({
  icon,
  id,
  title,
  subtitle,
  action,
  children,
}: {
  icon: ReactNode;
  id: string;
  title: string;
  subtitle: string;
  action?: (() => void) | undefined;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 border-b border-border/60 py-1">
      <button
        type="button"
        data-testid={id}
        onClick={action}
        disabled={!action}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-2.5 text-left text-foreground enabled:hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <span className="shrink-0 text-foreground-subtle [&_svg]:size-4" aria-hidden>
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-ui-base font-medium" title={title}>
            {title}
          </span>
          <span className="line-clamp-2 text-ui-sm text-foreground-subtle">{subtitle}</span>
        </span>
        {action && !children && (
          <ChevronRight className="size-3.5 shrink-0 text-foreground-subtle" aria-hidden />
        )}
      </button>
      {children}
    </div>
  );
}

function Schedule({
  item,
  disabled,
  toggle,
  open,
}: {
  item: AIbuddyAutomation;
  disabled: boolean;
  toggle: (item: AIbuddyAutomation) => void;
  open: () => void;
}) {
  const { intl } = useAIbuddyIntl();
  const state = resolveAutomationStatusKind(item);
  const status = hasAutomationFailureState(item) ? "failed" : state;
  const once = item.recurring === false && (item.maxRuns ?? 1) <= 1;
  const summary = [
    status !== "active" ? intl.formatMessage({ id: statusLabels[status] }) : null,
    once
      ? intl.formatMessage({ id: "automations.schedule.once" })
      : describeAutomationCardSchedule(item, intl),
    state === "active" && item.nextRunAt
      ? intl.formatMessage({ id: "automations.nextRun" }, { when: formatDateTime(item.nextRunAt) })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const label = intl.formatMessage({
    id: item.enabled ? "automations.pause" : "automations.resume",
  });
  return (
    <Row
      id="buddy-schedule-details"
      title={item.title}
      subtitle={summary}
      icon={<CalendarClock />}
      action={open}
    >
      {(state === "active" || state === "paused") && (
        <Button
          variant="ghost"
          size="sm"
          data-testid="buddy-toggle-schedule"
          aria-label={label + " · " + item.title}
          disabled={disabled}
          onClick={() => toggle(item)}
        >
          {label}
        </Button>
      )}
    </Row>
  );
}

function taskKey(task: ProjectTask) {
  return JSON.stringify([
    task.hostId,
    task.workspaceIdentity?.trim() || task.workspacePath,
    task.taskId,
  ]);
}

interface Activity {
  status: BuddyRowStatus;
  render(): ReactNode;
}
function priority({ status }: Activity) {
  if (status === "blocked" || status === "attention" || status === "failed" || status === "lost")
    return 0;
  if (status === "waiting" || status === "running" || status === "queued" || status === "claimed")
    return 1;
  return 2;
}
function sideStatus(status?: string): BuddyRowStatus {
  return status === "waiting" ||
    status === "blocked" ||
    status === "running" ||
    status === "completed" ||
    status === "failed" ||
    status === "lost" ||
    status === "cancelled"
    ? status
    : "unknown";
}

export function BuddyAutomationOverview({
  workspacePath,
  workspaceIdentity,
  buddySideSessions,
  onOpenBuddy,
  onOpenBuddySideSession,
  onManage,
  onOpenSession,
}: Props) {
  const { intl } = useAIbuddyIntl();
  const { tasks, automations, offPeakTasks, error, loading, pending, refresh, toggle } =
    useBuddyAutomationOverview(workspacePath, workspaceIdentity);
  const [tab, setTab] = useState<"background" | "scheduled">("background");
  const [expanded, setExpanded] = useState(false);
  const workRows = useMemo(
    () => selectBuddyWorkRows(tasks).sort((a, b) => b.task.updatedAt - a.task.updatedAt),
    [tasks],
  );
  const text = (id: string) => intl.formatMessage({ id });
  const activity: Activity[] = [];
  function add(
    key: string,
    status: BuddyRowStatus,
    title: string,
    source: string,
    id: string,
    action?: () => void,
    icon: ReactNode = <Bot />,
  ) {
    const subtitle = [text(statusLabels[status]), source].filter(Boolean).join(" · ");
    activity.push({
      status,
      render: () => (
        <Row key={key} id={id} title={title} subtitle={subtitle} icon={icon} action={action} />
      ),
    });
  }
  if (tab === "background") {
    for (const side of buddySideSessions ?? []) {
      add(
        "side:" + side.sessionId,
        sideStatus(side.status),
        side.title,
        text("buddy.side"),
        "buddy-side-activity",
        onOpenBuddySideSession ? () => onOpenBuddySideSession(side.sessionId) : undefined,
      );
    }
    for (const { task, status } of workRows) {
      add(
        taskKey(task),
        status,
        task.title || text("buddy.work"),
        text("buddy.work"),
        "buddy-work-session",
        onOpenSession
          ? () =>
              onOpenSession({
                sessionId: task.taskId,
                workspacePath: task.workspacePath,
                workspaceIdentity: task.workspaceIdentity,
              })
          : undefined,
      );
    }
    for (const item of offPeakTasks) {
      add(
        "idle:" + item.offPeakTaskId,
        item.status,
        item.title,
        text("offPeak.tabs.idle"),
        "buddy-idle-activity",
        () => onManage(item.offPeakTaskId),
        <Moon />,
      );
    }
    // 派发只代表调度器已投递。未查证执行结果时不能将已投递视为已完成。
    for (const item of automations) {
      const status = hasAutomationFailureState(item)
        ? "failed"
        : item.dispatchStatus === "claimed"
          ? "claimed"
          : item.lastRunAt
            ? "dispatched"
            : null;
      if (status)
        add(
          "schedule:" + item.automationId,
          status,
          item.title,
          item.lastRunAt ? formatDateTime(item.lastRunAt) : text("buddy.scheduled"),
          "buddy-dispatch",
          () => onManage(item.automationId),
          <Clock />,
        );
    }
  }
  const visible = activity.sort((a, b) => priority(a) - priority(b));
  const empty = tab === "background" ? visible.length === 0 : !automations.length;
  return (
    <div data-automations-content className={SETTINGS_FRAME_CONTENT_CLASSNAME}>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-ui-settings-title font-semibold text-foreground lg:text-ui-settings-title-lg">
          {text("settings.automations.title")}
        </h1>
        <div className="flex items-center gap-1">
          <Button
            size="icon"
            variant="ghost"
            aria-label={text("automations.refresh")}
            disabled={pending || loading}
            onClick={() => void refresh()}
          >
            <RefreshCw aria-hidden />
          </Button>
          <Button variant="ghost" data-testid="buddy-manage" onClick={() => onManage()}>
            <Settings2 aria-hidden />
            {text("buddy.manage")}
          </Button>
        </div>
      </div>
      <div className="mb-3 flex gap-1">
        {(["background", "scheduled"] as const).map((key) => (
          <Button
            key={key}
            type="button"
            size="lg"
            variant="ghost"
            aria-pressed={tab === key}
            className="rounded-full px-4 text-foreground-subtle aria-pressed:bg-selected aria-pressed:text-foreground"
            data-testid={"buddy-" + key}
            onClick={() => setTab(key)}
          >
            {text("buddy." + key)}
          </Button>
        ))}
      </div>
      {error && (
        <p role="alert" className="px-3 py-2 text-ui-base text-destructive">
          {text("buddy.listError")}
        </p>
      )}
      {empty && !error ? (
        <div className="flex flex-col items-center gap-3 py-14 text-ui-base text-foreground-subtle">
          {loading ? (
            text("common.loading")
          ) : (
            <>
              <p>{text(tab === "scheduled" ? "buddy.noSchedule" : "buddy.noBackground")}</p>
              <Button data-testid="buddy-empty-open" variant="outline" onClick={onOpenBuddy}>
                <Bot aria-hidden />
                {text("buddy.open")}
              </Button>
            </>
          )}
        </div>
      ) : tab === "scheduled" ? (
        automations.map((item) => (
          <Schedule
            key={item.automationId}
            item={item}
            open={() => onManage(item.automationId)}
            toggle={toggle}
            disabled={pending || loading}
          />
        ))
      ) : (
        <>
          {visible.slice(0, expanded ? undefined : 10).map((row) => row.render())}
          {visible.length > 10 && (
            <Button variant="ghost" className="my-2" onClick={() => setExpanded(!expanded)}>
              {text(expanded ? "buddy.less" : "buddy.more")}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
