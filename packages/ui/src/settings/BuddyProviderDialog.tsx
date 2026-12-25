import { useState } from "react";
import { isBuddyServiceUrl } from "@aibuddy/shared";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import type { useModelProviders } from "@/hooks/useModelProviders.js";
import { useAIbuddyIntl } from "@/i18n/IntlProvider.js";
import { TECHNICAL_INPUT_ATTRIBUTES } from "@/lib/technicalInputAttributes.js";
import { ApiKeyInput } from "./model-provider-section/ApiKeyInput.js";

export function BuddyProviderDialog({
  createPersonalProvider,
  hindsight = false,
  onClose,
  onCreated,
}: {
  hindsight?: boolean;
  createPersonalProvider: ReturnType<typeof useModelProviders>["createPersonalProvider"];
  onClose: () => void;
  onCreated: (providerId: string) => void;
}) {
  const { intl } = useAIbuddyIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const valid = name.trim().length > 0 && isBuddyServiceUrl(url.trim());
  const submit = async () => {
    if (!valid || pending) return;
    setPending(true);
    setFailed(false);
    try {
      const { providerId } = await createPersonalProvider({
        providerName: name.trim(),
        initialConfig: {
          api: { type: "openai-chat-completions", baseUrl: url.trim() },
          access: { type: "api-key", ...(key.trim() ? { apiKey: key.trim() } : {}) },
        },
      });
      onCreated(providerId);
    } catch {
      setFailed(true);
      setPending(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("settings.buddy.addProvider")}</DialogTitle>
          <DialogDescription>
            {t(hindsight ? "settings.buddy.addHindsight" : "settings.buddy.addDescription")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4 text-ui-base"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label className="block space-y-1.5">
            <span>{t("settings.buddy.providerName")}</span>
            <Input
              autoFocus
              data-testid="buddy-provider-name"
              value={name}
              maxLength={100}
              disabled={pending}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="block space-y-1.5">
            <span>{t("settings.buddy.url")}</span>
            <Input
              {...TECHNICAL_INPUT_ATTRIBUTES}
              data-testid="buddy-provider-url"
              type="url"
              placeholder={hindsight ? "https://hindsight.example" : "http://127.0.0.1:8000/v1"}
              value={url}
              disabled={pending}
              onChange={(event) => setUrl(event.target.value)}
            />
            {url && !isBuddyServiceUrl(url) ? (
              <span className="text-destructive">{t("settings.buddy.invalidUrl")}</span>
            ) : null}
          </label>
          <div className="space-y-1.5">
            <span>{t("settings.buddy.key")}</span>
            <ApiKeyInput
              value={key}
              visible={visible}
              onChange={setKey}
              readOnly={pending}
              onBlur={() => setVisible(false)}
              onToggleVisibility={() => setVisible((v) => !v)}
            />
          </div>
          {failed ? (
            <p role="alert" className="text-destructive">
              {t("settings.buddy.saveFailed")}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" data-testid="buddy-provider-create" disabled={!valid || pending}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
