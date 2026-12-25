import { memo, useRef, useState } from "react";
import { HistoryIcon, XIcon } from "lucide-react";
import type { ConversationSnapshot } from "@aibuddy/shared/aibuddy-protocol-v4";
import { Button } from "@/components/ui/button.js";
import { goalNeedsVerification } from "@/v4/conversationGoalSummaryModel.js";
import { useAIbuddyIntl } from "@/i18n/IntlProvider.js";
import type { PendingCommandEntry } from "@/v4/pendingCommandRegistry.js";

export interface PendingCommandRecoveryBannerProps {
  entry: PendingCommandEntry;
  onResend?: () => void;
  onDismiss: () => void;
}

/** 明确被 restart 丢弃的 startNow 输入只提供显式用户决策，组件本身不自动重放。 */
export const PendingCommandRecoveryBanner = memo(function PendingCommandRecoveryBanner({
  entry,
  onResend,
  onDismiss,
}: PendingCommandRecoveryBannerProps) {
  const { intl } = useAIbuddyIntl();
  const hasReplayPayload = entry.replay.kind === "input";
  // 根因：恢复提示过去用了整块 warning 黄色，和同一 bottom dock 的普通 error
  // 形成了错误的视觉层级。这里复用 ChatErrorBanner 的默认 surface/border/foreground。
  return (
    <div
      role="status"
      className="mb-3 flex w-full shrink-0 flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-ui-base text-foreground backdrop-blur-md"
    >
      <p className="min-w-0 flex-1">
        {intl.formatMessage({ id: "chat.pendingCommand.discarded" })}
      </p>
      {hasReplayPayload && onResend ? (
        <button
          type="button"
          className="shrink-0 rounded-md bg-primary px-2.5 py-1 text-primary-foreground hover:bg-primary/80"
          onClick={onResend}
        >
          {intl.formatMessage({ id: "chat.pendingCommand.resend" })}
        </button>
      ) : null}
      <button
        type="button"
        className="shrink-0 rounded-md px-2 py-1 text-foreground-subtle hover:bg-hover"
        onClick={onDismiss}
      >
        {intl.formatMessage({ id: "chat.pendingCommand.dismiss" })}
      </button>
    </div>
  );
});

interface TaskRecoveryProps {
  snapshot: ConversationSnapshot;
  blocked: boolean;
  onContinue: (message: string) => Promise<boolean>;
  onResumeGoal: () => Promise<boolean>;
}

/** 已经进入历史的任务只允许基于当前会话接续，不能复用上面的丢弃命令重发。 */
export function taskRecoveryOffer(snapshot: ConversationSnapshot) {
  const { control, goal, plan } = snapshot;
  if (
    (snapshot.runtimeInitialization && snapshot.runtimeInitialization.status !== "ready") ||
    snapshot.inputRouting.mode !== "startNow" ||
    control.canStop ||
    control.activeWorks.length > 0 ||
    snapshot.pendingInteractions.length ||
    snapshot.pendingCommands.length ||
    snapshot.queue.items.length ||
    snapshot.subagents?.running.length ||
    snapshot.backgroundWorks.some(
      (work) => work.status === "running" || work.status === "resultPending",
    )
  )
    return null;
  const interrupted = control.phase === "completedInterrupted" || control.phase === "error";
  if (
    !interrupted &&
    (control.phase !== "completedSuccess" || (!plan && goal?.status !== "paused"))
  )
    return null;

  // 只看最后一个产品轮。不能越过工作流、后台结果或不完整窗口，拿到更早的用户请求。
  const rows = snapshot.rows.window;
  const index = rows.findLastIndex((row) => row.kind === "turnHeader");
  const turn = rows[index];
  if (
    !turn ||
    turn.kind !== "turnHeader" ||
    turn.state === "running" ||
    turn.executionKind === "controlOnly" ||
    turn.origin === "workflowLaunch" ||
    turn.origin === "backgroundResult"
  )
    return null;
  let request = "";
  let tool = "";
  let goalTurn = turn.origin === "goalContinuation";
  for (let i = index + 1; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.turnId !== turn.turnId) continue;
    if (row.kind === "userInput" && row.origin === "realUser") {
      request = row.text.slice(0, 160).trim();
      if (row.inputKind === "sendGoalCommand") goalTurn = true;
    }
    if (row.kind === "toolCall" && row.status === "success") tool = row.toolName.slice(0, 64);
  }

  const paused = goalTurn && goal?.status === "paused" ? goal : null;
  if (goalTurn ? !paused || !snapshot.availability.resumeGoal.allowed : !request) return null;
  if (!paused && goal && goal.status !== "verified" && goal.status !== "paused") return null;
  const checklist = paused
    ? paused.iterations.at(-1)
    : plan && plan.updatedAt >= turn.startedAt
      ? plan
      : null;
  const items = checklist?.items ?? [];
  const next =
    items.find((item) => item.status === "inProgress") ??
    items.find((item) => item.status === "pending");
  if (
    !paused &&
    !(interrupted && (turn.state === "completedInterrupted" || turn.state === "failed")) &&
    !next
  )
    return null;
  const verify = paused && goalNeedsVerification(paused);
  return {
    key: JSON.stringify([
      snapshot.sessionId,
      snapshot.logEpoch,
      turn.turnId,
      paused?.targetId,
      paused?.iteration,
    ]),
    goal: !!paused,
    verify,
    interrupted,
    title: next?.content.slice(0, 160) || paused?.objective.slice(0, 160) || request,
    tool,
    total: items.length,
    done: items.filter((item) => item.status === "completed").length,
  };
}

export function TaskRecoveryBanner(props: TaskRecoveryProps) {
  const offer = taskRecoveryOffer(props.snapshot);
  return offer ? <TaskRecoveryOffer key={offer.key} {...props} offer={offer} /> : null;
}

function TaskRecoveryOffer({
  offer,
  blocked,
  onContinue,
  onResumeGoal,
}: TaskRecoveryProps & { offer: NonNullable<ReturnType<typeof taskRecoveryOffer>> }) {
  const { intl } = useAIbuddyIntl();
  const [stage, setStage] = useState<"ready" | "sending" | "hidden" | "rejected">("ready");
  const submitted = useRef(false);
  if (stage === "hidden" || blocked) return null;

  async function resume() {
    if (submitted.current) return;
    submitted.current = true;
    setStage("sending");
    try {
      const sent = offer.goal
        ? await onResumeGoal()
        : await onContinue(intl.formatMessage({ id: "chat.recovery.prompt" }));
      if (sent) {
        setStage("hidden");
        return;
      }
    } catch {
      // 失败由原命令账本对账，不能自动重发。只有未挂起的卡片才能再次操作。
    }
    submitted.current = false;
    setStage("rejected");
  }
  return (
    <div
      data-testid="task-recovery"
      className="mb-2 flex w-full shrink-0 items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-ui-base text-foreground"
    >
      <HistoryIcon aria-hidden className="size-4 shrink-0 text-foreground-subtle" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="font-medium">
            {intl.formatMessage({
              id: offer.verify
                ? "chat.goalVerification.pending"
                : offer.interrupted
                  ? "chat.recovery.interrupted"
                  : "chat.recovery.remaining",
            })}
          </span>
          {offer.total || offer.tool ? (
            <span className="truncate text-ui-sm text-foreground-subtle">
              {offer.total
                ? intl.formatMessage(
                    { id: "chat.recovery.progress" },
                    { done: offer.done, total: offer.total },
                  )
                : intl.formatMessage({ id: "chat.recovery.tool" }, { tool: offer.tool })}
            </span>
          ) : null}
        </div>
        <p className="truncate text-ui-sm text-foreground-subtle" title={offer.title}>
          {offer.title}
        </p>
        {stage === "rejected" ? (
          <p role="alert" className="text-ui-sm text-destructive">
            {intl.formatMessage({ id: "chat.recovery.stale" })}
          </p>
        ) : null}
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="continue-task"
        disabled={stage === "sending"}
        onClick={resume}
      >
        {intl.formatMessage({
          id: offer.verify ? "chat.goalVerification.recheck" : "chat.recovery.task",
        })}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={intl.formatMessage({ id: "common.close" })}
        onClick={() => setStage("hidden")}
      >
        <XIcon aria-hidden />
      </Button>
    </div>
  );
}
