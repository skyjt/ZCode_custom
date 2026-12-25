import { MessageCirclePlus } from "lucide-react";
import { TID_TASK_NEW_BUTTON } from "@aibuddy/shared/test-ids";
import { Button } from "@/components/ui/button.js";
import { Kbd } from "@/components/ui/kbd.js";
import { useAIbuddyIntl } from "@/i18n/IntlProvider.js";
import { useShortcutCommandLabel } from "@/shortcuts/useShortcutBindings.js";
import { runUserAction } from "@/lib/userActionTelemetry.js";

export function NewTaskButtonGroup({
  onCreateTask,
  disabled = false,
  compact = false,
}: {
  onCreateTask: () => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const { intl } = useAIbuddyIntl();
  const newTaskShortcutLabel = useShortcutCommandLabel("newTask");
  const label = intl.formatMessage({ id: "taskList.newThread" });
  return (
    <Button
      type="button"
      size={compact ? "icon-sm" : "lg"}
      variant={compact ? "ghost" : "default"}
      aria-label={label}
      title={compact ? [label, newTaskShortcutLabel].filter(Boolean).join(" · ") : undefined}
      disabled={disabled}
      aria-disabled={disabled}
      className={
        compact
          ? "text-foreground-subtle hover:text-foreground"
          : "mb-1 w-full min-w-0 justify-start gap-2 overflow-hidden font-medium focus-visible:ring-2 focus-visible:ring-ring/50"
      }
      data-testid={TID_TASK_NEW_BUTTON}
      onClick={() => {
        if (!disabled) {
          runUserAction({
            input: { featureId: "task.lifecycle", action: "create", trigger: "button" },
            operation: onCreateTask,
            completed: { resultSource: "optimistic_projection" },
            failureStage: "task_create",
          });
        }
      }}
    >
      <MessageCirclePlus className="size-4" aria-hidden="true" />
      {!compact && <span className="truncate">{label}</span>}
      {!compact && newTaskShortcutLabel && (
        <Kbd className="ml-auto max-w-1/2 shrink truncate bg-primary-foreground/10 text-primary-foreground">
          {newTaskShortcutLabel}
        </Kbd>
      )}
    </Button>
  );
}
