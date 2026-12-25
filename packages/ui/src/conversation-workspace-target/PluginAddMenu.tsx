import { LoaderCircle, Sparkles } from "lucide-react";
import type { CreateTaskRequest } from "@/app-shell/types.js";
import { Button } from "@/components/ui/button.js";
import { usePluginCreator } from "@/conversation-workspace-target/usePluginCreator.js";
import { useAIbuddyIntl } from "@/i18n/IntlProvider.js";

export function PluginAddMenu({
  onCreateTask,
  testId,
  isWebRemoteControl = false,
}: {
  onCreateTask?: (request?: CreateTaskRequest) => void;
  testId: string;
  isWebRemoteControl?: boolean;
}) {
  const { intl } = useAIbuddyIntl();
  const creator = usePluginCreator(onCreateTask, isWebRemoteControl);
  if (!creator.available) return null;
  return (
    <Button
      type="button"
      data-testid={testId}
      disabled={creator.busy}
      onClick={() => void creator.create()}
    >
      {creator.busy ? (
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
      ) : (
        <Sparkles className="size-4" aria-hidden />
      )}
      {intl.formatMessage({ id: "pluginCreator.create" })}
    </Button>
  );
}
