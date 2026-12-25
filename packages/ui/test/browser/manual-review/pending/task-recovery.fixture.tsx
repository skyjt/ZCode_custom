import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { ConversationSnapshot } from "@aibuddy/shared/aibuddy-protocol-v4";
import { AIbuddyIntlProvider } from "@/i18n/IntlProvider.js";
import { TaskRecoveryBanner } from "@/v4/PendingCommandRecoveryBanner.js";
import "@/styles.css";

const query = new URLSearchParams(location.search);
document.documentElement.className = query.has("light") ? "theme-zai-light" : "dark theme-zai-dark";
const calls: string[] = [];
function Fixture() {
  const [mode, setMode] = useState("stop");
  const goal = mode === "pause" || mode === "check";
  const success = mode === "success" || mode === "old" || mode === "todo";
  const snapshot = {
    sessionId: mode === "other" ? "other" : "test",
    revision: 9,
    logEpoch: "epoch",
    inputRouting: { mode: "startNow" },
    runtimeInitialization: { status: mode === "cold" ? "initializing" : "ready" },
    queue: { items: mode === "queued" ? [{}] : [] },
    backgroundWorks: mode === "background" ? [{ status: "running" }] : [],
    pendingInteractions: mode === "ask" ? [{}] : [],
    pendingCommands: mode === "command" ? [{}] : [],
    control: {
      phase: success ? "completedSuccess" : mode === "busy" ? "running" : "completedInterrupted",
      activeWorks: [],
    },
    availability: { resumeGoal: { allowed: true } },
    goal: goal
      ? {
          targetId: "goal",
          status: "paused",
          iteration: 1,
          objective: "核验分组总计",
          iterations: [],
          verifications: mode === "check" ? [{ iteration: 1, outcome: "failed" }] : [],
        }
      : null,
    plan:
      mode === "todo" || mode === "old"
        ? {
            updatedAt: mode === "old" ? 1 : 5,
            items: [
              { status: "completed", content: "保存报表" },
              { status: "pending", content: "归档记录" },
              { status: "inProgress", content: "核对合计" },
            ],
          }
        : null,
    rows: {
      window: [
        {
          get kind(): never {
            throw new Error("Recovery should not scan a previous turn");
          },
        },
        {
          kind: "turnHeader",
          origin: goal ? "goalContinuation" : mode === "auto" ? "backgroundResult" : "userInput",
          turnId: "last",
          state: success ? "completedSuccess" : "completedInterrupted",
          startedAt: 3,
        },
        { kind: "userInput", origin: "realUser", turnId: "last", text: "生成报表 OPAQUE_INPUT" },
        {
          kind: "toolCall",
          status: "success",
          turnId: "last",
          toolName: "Read",
          inputText: "RAW_ARG",
        },
        { kind: "toolCall", status: "cancelled", turnId: "last", toolName: "Bash" },
      ],
    },
  } as unknown as ConversationSnapshot;
  const record = async (text: string) => {
    calls.push(text);
    document.body.dataset.calls = JSON.stringify(calls);
    if (mode === "deferred")
      await new Promise<void>((resolve) =>
        document.addEventListener("ack", () => resolve(), { once: true }),
      );
    return mode !== "blocked";
  };
  return (
    <AIbuddyIntlProvider initialLocale={query.has("light") ? "en-US" : "zh-CN"}>
      <div className="min-h-screen bg-background p-3 text-foreground">
        <select value={mode} onChange={(e) => setMode(e.target.value)}>
          {[
            "stop",
            "other",
            "success",
            "old",
            "todo",
            "busy",
            "cold",
            "pause",
            "check",
            "auto",
            "queued",
            "ask",
            "background",
            "command",
            "blocked",
            "deferred",
            "edit",
          ].map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
        <TaskRecoveryBanner
          snapshot={snapshot}
          blocked={mode === "edit"}
          onContinue={record}
          onResumeGoal={() => record("resumeGoal")}
        />
        <textarea aria-label="draft" />
      </div>
    </AIbuddyIntlProvider>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
