import { useState } from "react";
import { Plus } from "lucide-react";
import {
  buddyPermissionModeSchema,
  buddyRetrievalSchema,
  buddyRetrievalMode,
  isBuddyServiceUrl,
  type AppSettings,
  type BuddyModelRef,
  type BuddyProbe,
  type BuddyProbeResult,
  type BuddyRetrieval,
} from "@aibuddy/shared";
import { getModelReasoningLevels, resolveBuddyChatModel } from "@aibuddy/provider";
import { thoughtLevelLabelId } from "@/chat-input-toolbar/thoughtLevelLabels.js";
import { useModelSelectionServiceView } from "@/hooks/useModelSelectionView.js";
import { useServices } from "@/hooks/useServices.js";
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
type Option = { value: string; label: string; disabled?: boolean };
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
          <SelectItem key={item.value} value={item.value} disabled={item.disabled}>
            <span className="truncate" title={item.label}>
              {item.label}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function probeMessage(kind: BuddyProbe["kind"], status: BuddyProbeResult) {
  if (kind === "localHindsight" && ["ok", "unavailable", "request", "timeout"].includes(status))
    return "settings.buddy.localResult." + status;
  if (kind === "hindsight" && ["format", "notFound", "invalid", "request"].includes(status))
    return "settings.buddy.externalResult." + status;
  return "settings.buddy.result." + status;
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
  const local = input.kind === "localHindsight";
  const testId = "buddy-" + (local ? "hindsight" : input.kind);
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
        data-testid={testId + "-test"}
        variant="outline"
        disabled={disabled || status === "pending"}
        onClick={() => void run()}
      >
        {intl.formatMessage({
          id:
            status === "pending"
              ? "settings.buddy.testing"
              : local
                ? "settings.buddy.testLocal"
                : "settings.buddy.test",
        })}
      </Button>
      {status === "pending" && local ? (
        <span role="status" className="order-last basis-full text-ui-base text-foreground-subtle">
          {intl.formatMessage({ id: "settings.buddy.starting" })}
        </span>
      ) : null}
      {status && status !== "pending" ? (
        <span
          role="status"
          data-testid={testId + "-result"}
          className={
            status === "ok"
              ? "order-last text-ui-base text-success"
              : "order-last basis-full text-ui-base text-destructive"
          }
        >
          {intl.formatMessage({ id: probeMessage(input.kind, status) })}
        </span>
      ) : null}
    </>
  );
}

type RetrievalKind = "embedding" | "rerank" | "hindsight";

function RetrievalRow({
  kind,
  catalog,
  retrieval,
  save,
  disabled,
}: {
  kind: RetrievalKind;
  catalog: Catalog;
  retrieval: BuddyRetrieval;
  save: (patch: Partial<AppSettings>) => void;
  disabled: boolean;
}) {
  const { intl } = useAIbuddyIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const bank = kind === "hindsight";
  const savedMode = buddyRetrievalMode(retrieval);
  const [mode, setMode] = useState<string>(savedMode);
  const external = bank && mode === "external";
  const local = bank && mode === "local";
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
  if (bank) {
    if (external) next.hindsight = { providerId, bankId: targetId };
    else delete next.hindsight;
    if (mode === "local" || mode === "off") next.localHindsight = local;
    else delete next.localHindsight;
  } else {
    if (providerId) next[kind] = { providerId, modelId: targetId };
    else delete next[kind];
    if (savedMode === "local") next.localHindsight = true;
  }
  const providerChanged =
    providerId !== (reference?.providerId ?? "") || targetId !== (originalId ?? "");
  const changed = (bank && mode !== savedMode) || ((!bank || external) && providerChanged);
  const showTarget = (!bank || external) && Boolean(providerId);
  const valid =
    (bank && !external) ||
    (!bank && !providerId) ||
    (Boolean(selected) && buddyRetrievalSchema.safeParse(next).success);
  const testId = "buddy-" + kind;
  const labelId = ("settings.buddy." + kind) as `settings.buddy.${RetrievalKind}`;
  const targetLabel = t(bank ? "settings.buddy.bankId" : "settings.buddy.modelId");
  const options = [
    { value: "off", label: t(bank ? "settings.buddy.selectService" : "settings.buddy.off") },
    ...providers.map((p) => ({ value: "id:" + p.providerId, label: getProviderFormLabel(p) })),
    { value: "add", label: "+ " + t("settings.buddy.addProvider") },
  ];
  function selectProvider(id: string) {
    setProviderId(id);
    // 记忆库 ID 属于指定服务。切换地址时不能沿用另一家的库或猜测 default。
    if (!id || (bank && id !== providerId)) setTarget("");
  }
  const providerChoice = (
    <Choice
      label={t(bank ? "settings.buddy.selectService" : labelId)}
      testId={testId + "-provider"}
      options={options}
      disabled={disabled}
      value={providerId ? "id:" + providerId : "off"}
      onChange={(value) =>
        value === "add" ? setAdding(true) : selectProvider(value === "off" ? "" : value.slice(3))
      }
    />
  );
  const probe: BuddyProbe | undefined =
    local && retrieval.embedding
      ? {
          kind: "localHindsight",
          providerId: "local",
          targetId: "buddy",
          embedding: retrieval.embedding,
          ...(retrieval.rerank ? { rerank: retrieval.rerank } : {}),
        }
      : showTarget
        ? { providerId, kind, targetId }
        : undefined;
  return (
    <SettingsRow
      searchId={labelId}
      label={t(labelId)}
      description={t(bank ? "settings.buddy.modeDescription." + mode : labelId + "Description")}
      control={
        bank ? (
          <Choice
            label={t(labelId)}
            testId={testId + "-mode"}
            options={["local", "off", "external", ...(savedMode === "index" ? ["index"] : [])].map(
              (value) => ({
                value,
                label: t("settings.buddy.mode." + value),
              }),
            )}
            disabled={disabled}
            value={mode}
            onChange={setMode}
          />
        ) : (
          providerChoice
        )
      }
      detail={
        local || external || showTarget || changed || adding ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {local && !retrieval.embedding ? (
                <span
                  data-testid="buddy-hindsight-needs-embedding"
                  className="text-ui-base text-foreground-subtle"
                >
                  {t("settings.buddy.needsEmbedding")}
                </span>
              ) : null}
              {external ? <div className="w-48 max-w-full">{providerChoice}</div> : null}
              {showTarget ? (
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
              ) : null}
              {probe ? (
                <Probe
                  key={JSON.stringify([probe, catalog.providerSettingsView?.revision])}
                  input={probe}
                  test={catalog.testBuddyRetrieval}
                  disabled={disabled || !valid}
                />
              ) : null}
              {changed ? (
                <>
                  <Button
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => {
                      setMode(savedMode);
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
            {showTarget && !selected ? (
              <p className="mt-1 text-ui-base text-destructive">{t("settings.buddy.missing")}</p>
            ) : null}
            {external && targetId && selected && !valid ? (
              <p className="mt-1 text-ui-base text-destructive">{t("settings.buddy.bankError")}</p>
            ) : null}
            {adding ? (
              <BuddyProviderDialog
                hindsight={bank}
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

function BuddyReasoningSetting({
  settings,
  disabled,
  save,
}: {
  settings: AppSettings;
  disabled: boolean;
  save: (patch: Partial<AppSettings>) => Promise<void>;
}) {
  const { intl } = useAIbuddyIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const label = (value: string) => {
    const id = thoughtLevelLabelId(value);
    return id ? t(id) : value;
  };
  // 编辑用供应商视图不含首选模型。只在此行订阅本机可执行目录，沿用主对话解析规则。
  const read = useModelSelectionServiceView(useServices().modelSelectionService);
  const view = read.state.status === "ready" ? read.state.view : undefined;
  const model = view && resolveBuddyChatModel(view, settings.buddyModel);
  const levels = view && model ? getModelReasoningLevels(view, model) : [];
  const initial = model?.options?.reasoningLevel;
  const saved = settings.buddyReasoningLevel;
  const stale = Boolean(initial && saved && !levels.includes(saved));
  const title = t("settings.buddy.reasoning");
  const fallback = initial
    ? intl.formatMessage({ id: "settings.buddy.reasoningDefault" }, { level: label(initial) })
    : t(read.state.status === "loading" ? "common.loading" : "settings.buddy.missing");
  const options: Option[] = [
    {
      value: "default",
      label: stale ? t("settings.modelProvider.restoreDefaultAction") : fallback,
    },
  ];
  // 原始档名可以是 default，使用独立的选择值，不能覆盖恢复默认的入口。
  if (stale) options.push({ value: "stale", label: fallback, disabled: true });
  for (const level of levels) options.push({ value: "level:" + level, label: label(level) });
  return (
    <SettingsRow
      label={title}
      searchId="settings.buddy.reasoning"
      description={t(
        stale
          ? "settings.buddy.reasoningChanged"
          : view && !initial
            ? "buddy.chatModelUnavailable"
            : levels.length === 1
              ? "settings.buddy.reasoningFixed"
              : "settings.buddy.reasoningDescription",
      )}
      controlLayout="wide"
      control={
        read.state.status === "error" ||
        (read.state.status === "ready" && read.state.refreshError) ? (
          <Button variant="outline" onClick={read.reload}>
            {t("common.retry")}
          </Button>
        ) : (
          <Choice
            label={title}
            testId="buddy-reasoning-level"
            disabled={disabled || !initial || (levels.length === 1 && !saved)}
            value={stale ? "stale" : initial && saved ? "level:" + saved : "default"}
            options={options}
            onChange={(value) =>
              void save({
                buddyReasoningLevel: levels.find((level) => "level:" + level === value) ?? null,
              })
            }
          />
        )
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
                void save({
                  buddyModel: models.find((m) => m.value === value)?.ref ?? null,
                  buddyReasoningLevel: null,
                })
              }
            />
          }
        />
        <BuddyReasoningSetting settings={settings} disabled={disabled} save={save} />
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
        {(["hindsight", "embedding", "rerank"] as const).map((kind) => (
          <RetrievalRow
            key={kind + JSON.stringify([retrieval[kind], buddyRetrievalMode(retrieval), memory])}
            kind={kind}
            catalog={catalog}
            retrieval={retrieval}
            disabled={
              disabled ||
              !memory ||
              (kind !== "hindsight" && buddyRetrievalMode(retrieval) === "off")
            }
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
