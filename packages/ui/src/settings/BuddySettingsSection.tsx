import { useState } from "react";
import { Plus } from "lucide-react";
import {
  buddyPermissionModeSchema,
  buddyRetrievalSchema,
  isBuddyServiceUrl,
  type AppSettings,
  type BuddyModelRef,
  type BuddyProbe,
  type BuddyProbeResult,
  type BuddyRetrieval,
} from "@aibuddy/shared";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.js";
import { Switch } from "@/components/ui/switch.js";
import { useYoloModeConfirmation } from "@/hooks/useConfirmDialog.js";
import { useModelProviders } from "@/hooks/useModelProviders.js";
import { useSettings } from "@/hooks/useSettingService.js";
import { useAIbuddyIntl } from "@/i18n/IntlProvider.js";
import { getProviderFormLabel } from "@/lib/providerSettingsFormTypes.js";
import { TECHNICAL_INPUT_ATTRIBUTES } from "@/lib/technicalInputAttributes.js";
import { BuddyProviderDialog } from "./BuddyProviderDialog.js";
import { SettingsGroupCard, SettingsRow } from "./SettingsPageParts.js";

type Catalog = ReturnType<typeof useModelProviders>;
type Option = { value: string; label: string };
function Choice({
  value,
  options,
  onChange,
  label,
  testId,
  disabled,
}: {
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  label: string;
  testId: string;
  disabled: boolean;
}) {
  const { intl } = useAIbuddyIntl();
  const available = options.some((item) => item.value === value);
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger aria-label={label} data-testid={testId} className="w-full min-w-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {!available ? (
          <SelectItem value={value} disabled>
            {intl.formatMessage({ id: "settings.buddy.missing" })}
          </SelectItem>
        ) : null}
        {options.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            <span className="truncate" title={item.label}>
              {item.label}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Probe({
  input,
  test,
  disabled,
}: {
  input: BuddyProbe;
  test: Catalog["testBuddyRetrieval"];
  disabled: boolean;
}) {
  const { intl } = useAIbuddyIntl();
  const [status, setStatus] = useState<BuddyProbeResult | "pending">();
  const run = async () => {
    setStatus("pending");
    try {
      setStatus(await test(input));
    } catch {
      setStatus("request");
    }
  };
  return (
    <>
      <Button
        type="button"
        data-testid={"buddy-" + input.kind + "-test"}
        variant="outline"
        disabled={disabled || status === "pending"}
        onClick={() => void run()}
      >
        {intl.formatMessage({
          id: status === "pending" ? "settings.buddy.testing" : "settings.buddy.test",
        })}
      </Button>
      {status && status !== "pending" ? (
        <span
          role="status"
          data-testid={"buddy-" + input.kind + "-result"}
          className={
            status === "ok" ? "text-ui-base text-success" : "text-ui-base text-destructive"
          }
        >
          {intl.formatMessage({ id: "settings.buddy.result." + status })}
        </span>
      ) : null}
    </>
  );
}

function RetrievalRow({
  kind,
  catalog,
  retrieval,
  save,
  disabled,
}: {
  kind: BuddyProbe["kind"];
  catalog: Catalog;
  retrieval: BuddyRetrieval;
  save: (patch: Partial<AppSettings>) => void;
  disabled: boolean;
}) {
  const { intl } = useAIbuddyIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const reference = retrieval[kind];
  const originalId = reference && ("bankId" in reference ? reference.bankId : reference.modelId);
  const [providerId, setProviderId] = useState(reference?.providerId ?? "");
  const [target, setTarget] = useState(originalId ?? "");
  const [adding, setAdding] = useState(false);
  const providers = catalog.modelProviders.filter(
    (p) =>
      p.enabled &&
      p.config.access?.type === "api-key" &&
      (p.hasPersonalConfig || p.config.access.apiKey?.trim()) &&
      isBuddyServiceUrl(p.config.api?.baseUrl ?? ""),
  );
  const selected = providers.find((p) => p.providerId === providerId);
  const targetId = target.trim();
  const next = { ...retrieval };
  if (!providerId) delete next[kind];
  else if (kind === "hindsight") next.hindsight = { providerId, bankId: targetId };
  else next[kind] = { providerId, modelId: targetId };
  const changed = providerId !== (reference?.providerId ?? "") || targetId !== (originalId ?? "");
  const valid = !providerId || (Boolean(selected) && buddyRetrievalSchema.safeParse(next).success);
  const testId = "buddy-" + kind;
  const labelId = ("settings.buddy." + kind) as `settings.buddy.${BuddyProbe["kind"]}`;
  const targetLabel = t(kind === "hindsight" ? "settings.buddy.bankId" : "settings.buddy.modelId");
  const options = [
    { value: "off", label: t("settings.buddy.off") },
    ...providers.map((p) => ({ value: "id:" + p.providerId, label: getProviderFormLabel(p) })),
    { value: "add", label: "+ " + t("settings.buddy.addProvider") },
  ];
  const selectProvider = (id: string) => {
    setProviderId(id);
    if (!id) setTarget("");
    else if (kind === "hindsight" && !target.trim()) setTarget("default");
  };
  return (
    <SettingsRow
      searchId={labelId}
      label={t(labelId)}
      description={t(labelId + "Description")}
      control={
        <Choice
          label={t(labelId)}
          testId={testId + "-provider"}
          options={options}
          disabled={disabled}
          value={providerId ? "id:" + providerId : "off"}
          onChange={(value) =>
            value === "add"
              ? setAdding(true)
              : selectProvider(value === "off" ? "" : value.slice(3))
          }
        />
      }
      detail={
        providerId || changed || adding ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {providerId ? (
                <>
                  <label className="flex min-w-0 flex-1 basis-48 items-center gap-2 text-ui-base">
                    <span className="shrink-0 text-foreground-subtle">{targetLabel}</span>
                    <Input
                      {...TECHNICAL_INPUT_ATTRIBUTES}
                      data-testid={testId + "-target"}
                      value={target}
                      maxLength={512}
                      disabled={disabled}
                      placeholder={t("settings.buddy.placeholder." + kind)}
                      onChange={(e) => setTarget(e.target.value)}
                    />
                  </label>
                  <Probe
                    key={JSON.stringify([
                      providerId,
                      targetId,
                      catalog.providerSettingsView?.revision,
                    ])}
                    input={{ providerId, kind, targetId }}
                    test={catalog.testBuddyRetrieval}
                    disabled={disabled || !valid}
                  />
                </>
              ) : null}
              {changed ? (
                <>
                  <Button
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => {
                      setProviderId(reference?.providerId ?? "");
                      setTarget(originalId ?? "");
                    }}
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button
                    data-testid={testId + "-save"}
                    disabled={!valid || disabled}
                    onClick={() => save({ buddyRetrieval: next })}
                  >
                    {t("common.save")}
                  </Button>
                </>
              ) : null}
            </div>
            {providerId && !selected ? (
              <p className="mt-1 text-ui-base text-destructive">{t("settings.buddy.missing")}</p>
            ) : null}
            {kind === "hindsight" && targetId && selected && !valid ? (
              <p className="mt-1 text-ui-base text-destructive">{t("settings.buddy.bankError")}</p>
            ) : null}
            {adding ? (
              <BuddyProviderDialog
                createPersonalProvider={catalog.createPersonalProvider}
                onClose={() => setAdding(false)}
                onCreated={(id) => {
                  selectProvider(id);
                  setAdding(false);
                }}
              />
            ) : null}
          </>
        ) : null
      }
    />
  );
}

const modelValue = (model: BuddyModelRef) => JSON.stringify([model.providerId, model.modelId]);
export function BuddySettingsSection({ onManageProviders }: { onManageProviders: () => void }) {
  const { intl } = useAIbuddyIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const { settings, loading, error, update, refresh } = useSettings();
  const catalog = useModelProviders({ workspacePath: "" });
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const mode = settings?.buddyPermissionMode ?? "build";
  const confirmMode = useYoloModeConfirmation("buddy", mode);
  async function save(patch: Partial<AppSettings>) {
    setFailed(false);
    setSaving(true);
    try {
      await update(patch);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  if (error || catalog.loadError)
    return (
      <Button
        variant="outline"
        onClick={() => {
          void refresh();
          catalog.reload();
        }}
      >
        {t("common.retry")}
      </Button>
    );
  if (!settings || catalog.loading)
    return <p className="text-ui-base text-foreground-subtle">{t("common.loading")}</p>;
  const disabled = saving || loading;
  const models = catalog.modelProviders.flatMap((p) =>
    p.enabled && p.executable
      ? p.models
          .filter((m) => m.selectable && m.executable)
          .map((m) => {
            const ref = { providerId: p.providerId, modelId: m.modelId };
            return {
              value: modelValue(ref),
              label: getProviderFormLabel(p) + " / " + m.modelId,
              ref,
            };
          })
      : [],
  );
  const memory = settings.buddyMemoryEnabled !== false;
  const retrieval = settings.buddyRetrieval ?? {};
  return (
    <div className="space-y-5">
      {failed ? (
        <p className="text-ui-base text-destructive" role="alert">
          {t("settings.buddy.saveFailed")}
        </p>
      ) : null}
      <SettingsGroupCard>
        <SettingsRow
          label={t("settings.buddy.model")}
          searchId="settings.buddy.model"
          description={t("settings.buddy.modelDescription")}
          controlLayout="wide"
          control={
            <Choice
              label={t("settings.buddy.model")}
              testId="buddy-chat-model"
              disabled={disabled}
              value={settings.buddyModel ? modelValue(settings.buddyModel) : "default"}
              options={[{ value: "default", label: t("settings.buddy.follow") }, ...models]}
              onChange={(value) =>
                void save({ buddyModel: models.find((m) => m.value === value)?.ref ?? null })
              }
            />
          }
        />
        <SettingsRow
          label={t("settings.buddy.permission")}
          searchId="settings.buddy.permission"
          description={t("settings.buddy.permissionDescription")}
          controlLayout="wide"
          control={
            <Choice
              label={t("settings.buddy.permission")}
              testId="buddy-permission"
              disabled={disabled}
              value={mode}
              options={buddyPermissionModeSchema.options.map((value) => ({
                value,
                label: t("mode.label.glm." + value),
              }))}
              onChange={(value) =>
                confirmMode(
                  value,
                  () => void save({ buddyPermissionMode: buddyPermissionModeSchema.parse(value) }),
                )
              }
            />
          }
        />
      </SettingsGroupCard>
      <SettingsGroupCard>
        <SettingsRow
          label={t("settings.memory.buddy")}
          searchId="settings.memory.buddy"
          description={t("settings.memory.buddyDescription")}
          control={
            <Switch
              data-testid="settings-buddy-memory-switch"
              aria-label={t("settings.memory.buddy")}
              checked={memory}
              disabled={disabled}
              onCheckedChange={(checked) => void save({ buddyMemoryEnabled: checked })}
            />
          }
        />
        {(["embedding", "rerank", "hindsight"] as const).map((kind) => (
          <RetrievalRow
            key={kind + JSON.stringify(retrieval[kind])}
            kind={kind}
            catalog={catalog}
            retrieval={retrieval}
            disabled={disabled || !memory}
            save={(patch) => void save(patch)}
          />
        ))}
      </SettingsGroupCard>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" data-testid="buddy-add-provider" onClick={() => setAdding(true)}>
          <Plus />
          {t("settings.buddy.addProvider")}
        </Button>
        <Button variant="ghost" onClick={onManageProviders}>
          {t("settings.buddy.manage")}
        </Button>
      </div>
      {adding ? (
        <BuddyProviderDialog
          createPersonalProvider={catalog.createPersonalProvider}
          onClose={() => setAdding(false)}
          onCreated={() => setAdding(false)}
        />
      ) : null}
    </div>
  );
}
