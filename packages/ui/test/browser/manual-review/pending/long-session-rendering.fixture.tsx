import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ConversationRow } from "@aibuddy/shared/aibuddy-protocol-v4";
import { ConversationTimeline } from "@/v4/ConversationTimeline.js";
import { AIbuddyIntlProvider } from "@/i18n/IntlProvider.js";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { DEFAULT_CODE_PREVIEW_SETTINGS } from "@/lib/codePreviewSettings.js";
import "@/styles.css";
import { CodeViewer } from "@/components/ui/code-viewer.js";
import { useWorkerPool, WorkerPoolContextProvider } from "@pierre/diffs/react";
import { createDiffsWorkerHighlighterOptions } from "@/lib/diffsHighlighterEngine.js";

const params = new URLSearchParams(location.search);
const theme = params.get("theme") === "light" ? "light" : "dark";
document.documentElement.className = `${theme} theme-zai-${theme}`;
const fence = String.fromCharCode(96).repeat(3);
const initial = Array.from({ length: 300 }, (_, index): ConversationRow[] => {
  const rowId = index * 10 + 1;
  const base = { turnId: "perf-" + index, createdAt: 1, createdAtSeq: rowId };
  const code = Array.from(
    { length: 32 },
    (_, i) => "const item" + i + " = calculateTotal(" + index + ", " + i + ");",
  ).join("\n");
  return [
    {
      ...base,
      rowId,
      kind: "turnHeader",
      origin: "userInput",
      state: "completedSuccess",
      startedAt: 1,
      endedAt: 2,
    },
    {
      ...base,
      rowId: rowId + 1,
      kind: "userInput",
      origin: "realUser",
      text: "LSR query " + index,
      attachments: [],
    },
    ...Array.from({ length: 2 }, (_, child): ConversationRow => {
      const input = { file_path: "/fixture/row-" + index + "-" + child + ".ts" };
      return {
        ...base,
        rowId: rowId + 2 + child,
        kind: "toolCall",
        toolCallId: "perf-" + index + "-" + child,
        toolName: "Read",
        status: "success",
        input,
        inputText: JSON.stringify(input),
      };
    }),
    {
      ...base,
      rowId: rowId + 4,
      kind: "assistantText",
      state: "complete",
      text: "Review **" + index + "**\n\n" + fence + "typescript\n" + code + "\n" + fence,
    },
  ];
}).flat();
function Fixture() {
  const [rows, setRows] = useState(initial);
  const locate = useRef<((target: { unitIndex: number; rowId: number }) => void) | null>(null);
  const bottom = useRef<(() => void) | null>(null);
  const context = useRef({
    codePreviewSettings: DEFAULT_CODE_PREVIEW_SETTINGS,
    sessionId: "long-session",
    theme,
    workspacePath: "/fixture",
  }).current;
  Object.assign(window, {
    __longSession: {
      jump: (index: number) => locate.current?.({ unitIndex: index, rowId: index * 10 + 2 }),
      bottom: () => bottom.current?.(),
      stream: () =>
        setRows((current) =>
          current.map((row): ConversationRow => {
            if (row.turnId !== "perf-299") return row;
            if (row.kind === "turnHeader") return { ...row, state: "running", endedAt: undefined };
            if (row.kind === "assistantText")
              return { ...row, state: "streaming", text: row.text + "\n\nLSR_LIVE_APPEND" };
            return row;
          }),
        ),
      revise: (index: number) =>
        setRows((current) =>
          current.map((row) =>
            row.rowId === index * 10 + 5 && row.kind === "assistantText"
              ? { ...row, text: row.text.replaceAll("calculateTotal", "adjustTotal") }
              : row,
          ),
        ),
    },
  });
  return (
    <TooltipProvider>
      <AIbuddyIntlProvider initialLocale={params.get("mobile") === "true" ? "en-US" : "zh-CN"}>
        <div className="@container/conversation flex h-dvh min-w-0 flex-col bg-background text-foreground">
          <ConversationTimeline
            rows={rows}
            totalCount={rows.length}
            sessionKey="long-session"
            rowContext={context}
            scrollToQueryActionRef={locate}
            scrollToBottomActionRef={bottom}
            bottomDock={
              <div className="h-16 bg-background" data-testid="perf-composer">
                Composer
              </div>
            }
          />
        </div>
      </AIbuddyIntlProvider>
    </TooltipProvider>
  );
}
function CacheFixture() {
  const pool = useWorkerPool();
  const [code, setCode] = useState("const X7ps=1;");
  const [light, setLight] = useState(false);
  const [highlight, setHighlight] = useState(true);
  Object.assign(window, {
    __cache: { setCode, setLight, setHighlight, stats: () => pool?.getStats() },
  });
  return (
    <CodeViewer
      code={code}
      language="typescript"
      enableSyntaxHighlighting={highlight}
      theme={
        light ? DEFAULT_CODE_PREVIEW_SETTINGS.lightTheme : DEFAULT_CODE_PREVIEW_SETTINGS.darkTheme
      }
    />
  );
}
createRoot(document.getElementById("root")!).render(
  params.has("fallback") ? (
    <Fixture />
  ) : (
    <WorkerPoolContextProvider
      poolOptions={{
        workerFactory: () =>
          new Worker(new URL("../../../../src/workers/diffs.worker.ts", import.meta.url), {
            type: "module",
          }),
        poolSize: 2,
      }}
      highlighterOptions={createDiffsWorkerHighlighterOptions(DEFAULT_CODE_PREVIEW_SETTINGS)}
    >
      {params.has("cache") ? <CacheFixture /> : <Fixture />}
    </WorkerPoolContextProvider>
  ),
);
