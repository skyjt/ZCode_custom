import { Fragment, useEffect, useMemo, useState } from "react";
import { PROJECT_INSTRUCTIONS_LIMIT } from "@aibuddy/shared";
import { Button } from "@/components/ui/button.js";
import { SettingsFormTextarea } from "@/settings/SettingsFormTextarea.js";
import type { IMemoryService, ProjectMemoryWorkspaceSummary } from "@aibuddy/services";
import {
  TID_SETTINGS_MEMORY_COUNT,
  TID_SETTINGS_MEMORY_FILE,
  TID_SETTINGS_MEMORY_FILE_EDITOR_ACTIONS,
  TID_SETTINGS_MEMORY_FILE_ICON,
  TID_SETTINGS_MEMORY_FILE_NAME,
  TID_SETTINGS_MEMORY_FILE_UPDATED_AT,
  TID_SETTINGS_MEMORY_REFRESH,
  TID_SETTINGS_MEMORY_SCOPE_ICON,
  TID_SETTINGS_MEMORY_SCOPE_TRIGGER,
  TID_SETTINGS_MEMORY_SEARCH_CLEAR,
  TID_SETTINGS_MEMORY_SEARCH_INPUT,
  TID_SETTINGS_MEMORY_WORKSPACE,
  testId,
} from "@aibuddy/shared/test-ids";
import { Alert, AlertDescription } from "@/components/ui/alert.js";
import { useAIbuddyIntl } from "@/i18n/IntlProvider.js";
import { FileDisplayIcon, resolveFileDisplayDescriptor } from "@/lib/fileDisplay.js";
import { PluginScopeMenu } from "@/settings/PluginScopeMenu.js";
import { PluginSearchEmptyState } from "@/settings/PluginInstallEmptyState.js";
import { SettingsSearchInput } from "@/settings/SettingsSearchInput.js";
import { SettingsResourceHeaderActions } from "@/settings/SettingsResourceHeaderActions.js";
import { formatMemoryUpdatedAt } from "@/settings/memoryUpdatedAt.js";
import { WorkspaceEditorButtonGroup } from "@/WorkspaceEditorButtonGroup.js";

export type MemoryViewerLoadingState = "idle" | "loading" | "ready" | "error";

export function MemorySettingsViewer({
  catalogError,
  catalogState,
  selectedWorkspace,
  workspaces,
  onRefresh,
  onScopeKeyChange,
}: {
  catalogError: string | null;
  catalogState: MemoryViewerLoadingState;
  selectedWorkspace: ProjectMemoryWorkspaceSummary | undefined;
  workspaces: ProjectMemoryWorkspaceSummary[];
  onRefresh: () => Promise<void>;
  onScopeKeyChange: (workspaceId: string) => void;
}) {
  const { intl, locale } = useAIbuddyIntl();
  const [searchQuery, setSearchQuery] = useState("");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);
  const formatMemoryCount = (count: number) =>
    intl.formatMessage(
      {
        id: `settings.memory.viewer.memoryCount.${count === 1 ? "one" : "other"}`,
      },
      { count },
    );
  const normalizedSearchQuery = searchQuery.trim().toLocaleLowerCase();
  const visibleFiles = useMemo(
    () =>
      selectedWorkspace?.files.filter((file) =>
        file.name.toLocaleLowerCase().includes(normalizedSearchQuery),
      ) ?? [],
    [normalizedSearchQuery, selectedWorkspace],
  );

  if (catalogError) {
    return (
      <Alert>
        <AlertDescription>{catalogError}</AlertDescription>
      </Alert>
    );
  }

  if (catalogState === "loading" && workspaces.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-transparent px-4 py-8 text-center text-ui-base text-foreground-subtle">
        {intl.formatMessage({ id: "settings.memory.viewer.loading" })}
      </div>
    );
  }

  if (!selectedWorkspace) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-transparent px-4 py-8 text-center text-ui-base text-foreground-subtle">
        {intl.formatMessage({ id: "settings.memory.viewer.empty" })}
      </div>
    );
  }

  return (
    <section className="space-y-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <PluginScopeMenu
            includeUser={false}
            selectedScopeKey={selectedWorkspace.id}
            workspaceOptions={workspaces.map((workspace) => ({
              key: workspace.id,
              label: workspace.label,
            }))}
            onScopeKeyChange={onScopeKeyChange}
            triggerIconTestId={TID_SETTINGS_MEMORY_SCOPE_ICON}
            triggerTestId={TID_SETTINGS_MEMORY_SCOPE_TRIGGER}
            workspaceOptionTestIdPrefix={TID_SETTINGS_MEMORY_WORKSPACE}
          />
          <div className="h-4 w-px bg-border" aria-hidden="true" />
          <span
            data-testid={TID_SETTINGS_MEMORY_COUNT}
            className="shrink-0 text-ui-sm text-foreground-subtle"
          >
            {formatMemoryCount(selectedWorkspace.files.length)}
          </span>
        </div>
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
          <SettingsSearchInput
            containerClassName="w-full sm:w-64"
            clearLabel={intl.formatMessage({ id: "settings.search.clear" })}
            clearTestId={TID_SETTINGS_MEMORY_SEARCH_CLEAR}
            data-testid={TID_SETTINGS_MEMORY_SEARCH_INPUT}
            value={searchQuery}
            onClear={() => setSearchQuery("")}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={intl.formatMessage({
              id: "settings.memory.viewer.searchPlaceholder",
            })}
          />
        </div>
      </div>

      {normalizedSearchQuery && visibleFiles.length === 0 ? (
        <PluginSearchEmptyState
          label={intl.formatMessage({
            id: "settings.memory.viewer.searchEmpty",
          })}
        />
      ) : (
        <>
          <div className="flex min-h-7 flex-wrap items-center justify-between gap-3">
            <h3 className="text-ui-base font-medium text-foreground">
              {intl.formatMessage({ id: "settings.memory.viewer.files" })}
            </h3>
            <SettingsResourceHeaderActions
              onRefresh={() => void onRefresh()}
              refreshing={catalogState === "loading"}
              refreshTestId={TID_SETTINGS_MEMORY_REFRESH}
              refreshLabel={intl.formatMessage({
                id: "settings.memory.viewer.refresh",
              })}
            />
          </div>
          <div className="overflow-hidden rounded-xl bg-surface">
            {visibleFiles.map((file, index) => (
              <Fragment key={file.name}>
                {index > 0 ? <div className="h-px bg-border/50" aria-hidden="true" /> : null}
                <div className="flex min-w-0 items-center hover:bg-hover">
                  <div
                    data-testid={testId(TID_SETTINGS_MEMORY_FILE, file.name)}
                    className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left"
                  >
                    <span
                      data-testid={testId(TID_SETTINGS_MEMORY_FILE_ICON, file.name)}
                      className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-background"
                    >
                      <FileDisplayIcon
                        src={resolveFileDisplayDescriptor(file.path).fileIconSrc}
                        size={16}
                        className="size-4 shrink-0"
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        data-testid={testId(TID_SETTINGS_MEMORY_FILE_NAME, file.name)}
                        className="block truncate text-ui-base font-medium text-foreground"
                      >
                        {file.name}
                      </span>
                      <span
                        data-testid={testId(TID_SETTINGS_MEMORY_FILE_UPDATED_AT, file.name)}
                        className="mt-0.5 block truncate text-ui-sm text-foreground-subtle"
                      >
                        {formatMemoryUpdatedAt({
                          formatMessage: intl.formatMessage,
                          locale,
                          now,
                          updatedAt: file.updatedAt,
                        })}
                      </span>
                    </span>
                  </div>
                  <span
                    data-testid={testId(TID_SETTINGS_MEMORY_FILE_EDITOR_ACTIONS, file.name)}
                    className="mr-3 shrink-0"
                  >
                    <WorkspaceEditorButtonGroup workspaceAbsPath={file.path} />
                  </span>
                </div>
              </Fragment>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/** 编辑内容只在当前本机项目的设置面板中保留，切换工作区时由 key 隔离。 */
export function ProjectInstructionsEditor({
  workspacePath,
  memoryService,
}: {
  workspacePath: string;
  memoryService: Pick<IMemoryService, "readProjectInstructions" | "saveProjectInstructions">;
}) {
  const { intl } = useAIbuddyIntl();
  const [baseline, setBaseline] = useState<{ content: string; version: string } | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<"invalid" | "failed" | "stale" | null>(null);
  const [saved, setSaved] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    setBusy(true);
    setBaseline(null);
    setDraft("");
    setError(null);
    setSaved(false);
    void memoryService.readProjectInstructions({ workspacePath }).then(
      (value) => {
        if (!current) return;
        setBaseline(value);
        setDraft(value.content);
        setBusy(false);
      },
      () => {
        if (!current) return;
        setError("failed");
        setBusy(false);
      },
    );
    return () => {
      current = false;
    };
  }, [memoryService, workspacePath, refresh]);

  async function save() {
    if (!baseline || busy) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    const content = draft.trim();
    try {
      const result = await memoryService.saveProjectInstructions({
        workspacePath,
        content,
        version: baseline.version,
      });
      if (result.status !== "saved") {
        setError(result.status);
        return;
      }
      setBaseline({ content, version: result.version });
      setDraft(content);
      setSaved(true);
    } catch {
      setError("failed");
    } finally {
      setBusy(false);
    }
  }

  const title = intl.formatMessage({ id: "settings.memory.pinned.title" });
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-ui-base font-medium">{title}</h3>
      <div className="break-all text-ui-sm text-foreground-subtle" dir="auto">
        {workspacePath}
      </div>
      <p className="text-ui-sm text-foreground-subtle">
        {intl.formatMessage({ id: "settings.memory.pinned.description" })}
      </p>
      <SettingsFormTextarea
        rows={4}
        aria-label={title}
        data-testid="settings-project-instructions"
        className="w-full resize-y"
        maxLength={PROJECT_INSTRUCTIONS_LIMIT}
        value={draft}
        disabled={busy || !baseline}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          setSaved(false);
          if (error !== "stale") setError(null);
        }}
      />
      {error ? (
        <div
          role="alert"
          data-testid="settings-project-instructions-error"
          className="text-ui-sm text-destructive"
        >
          {intl.formatMessage({ id: `settings.memory.pinned.${error}` })}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-ui-sm text-foreground-subtle tabular-nums">
          {draft.length} / {PROJECT_INSTRUCTIONS_LIMIT}
        </span>
        {saved ? (
          <span
            role="status"
            data-testid="settings-project-instructions-saved"
            className="text-ui-sm text-foreground-subtle"
          >
            {intl.formatMessage({ id: "settings.personalization.saved" })}
          </span>
        ) : null}
        {error === "stale" || (error && !baseline) ? (
          <Button variant="outline" size="sm" onClick={() => setRefresh((n) => n + 1)}>
            {intl.formatMessage({ id: "settings.memory.viewer.refresh" })}
          </Button>
        ) : null}
        <Button
          size="sm"
          data-testid="settings-project-instructions-save"
          disabled={busy || !baseline || draft.trim() === baseline.content || error === "stale"}
          onClick={() => void save()}
        >
          {intl.formatMessage({ id: busy && baseline ? "common.saving" : "common.save" })}
        </Button>
      </div>
    </section>
  );
}
