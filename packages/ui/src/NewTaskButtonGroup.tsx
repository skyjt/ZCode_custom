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
}: {
  onCreateTask: () => void;
  disabled?: boolean;
}) {
  const { intl } = useAIbuddyIntl();
  const newTaskShortcutLabel = useShortcutCommandLabel("newTask");
  return (
    <Button
      type="button"
      size="lg"
      disabled={disabled}
      aria-disabled={disabled}
      className="mb-1 w-full min-w-0 justify-start gap-2 overflow-hidden font-medium focus-visible:ring-2 focus-visible:ring-ring/50"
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
      <span className="truncate">{intl.formatMessage({ id: "taskList.newThread" })}</span>
      {newTaskShortcutLabel && (
        <Kbd className="ml-auto max-w-1/2 shrink truncate bg-primary-foreground/10 text-primary-foreground">
          {newTaskShortcutLabel}
        </Kbd>
      )}
    </Button>
  );
}
