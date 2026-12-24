import { CoreErrorType, SessionEventType } from "../deps.js";
import type { ModelToolCall, TraceContext } from "../deps.js";
import type { ToolExecutionResult } from "../../tool/types.js";
import {
  type RecoveryStrategy,
  type ToolFailure,
  toRecordInput,
  isErrorForToolResult,
  buildRepeatedToolCallReminderBody,
  buildRepeatedToolResultReminderBody,
  buildToolCallBudgetReminderBody,
  detectRepeatedToolCallWarnings,
  detectRepeatedToolResultWarnings,
  detectToolCallBudgetWarning,
} from "../helpers/index.js";
import type { AgentRuntimeInternal } from "../internal.js";
import type { RegularTurnLoopState } from "./turn-loop-state.js";
import { systemReminderAttachmentEntry, toModelToolCall } from "../../agent/message-history.js";
import { commitTurnRequestEntries } from "./turn-output-token-continuation.js";
import { addPendingAnomalyGuardMarker } from "./turn-repetition-guard.js";

const DIAGNOSTIC_LIMIT = 512;
const UNCONFIRMED =
  /\b(?:cua_outcome_unknown|paste_unconfirmed|timeout|timed_out|timed out|ETIMEDOUT|ECONNRESET)\b/i;

export async function handleToolCallAnomalyWarnings(
  runtime: AgentRuntimeInternal,
  state: RegularTurnLoopState,
  options: {
    modelTraceContext: TraceContext;
    toolCalls: ModelToolCall[];
    /** 本批已结算的结果；§4.3 的「相同调用拿到相同结果」需要它，缺省时跳过该规则。 */
    results?: readonly ToolExecutionResult[];
  },
): Promise<void> {
  const budgetWarning = detectToolCallBudgetWarning(
    state.toolCallCount,
    options.toolCalls.length,
    state,
    runtime.config.modelAnomalyGuard,
  );
  if (budgetWarning) {
    if (budgetWarning.warningInjected) {
      commitTurnRequestEntries(runtime, state.turnRequestState, [
        systemReminderAttachmentEntry(
          "model_anomaly",
          buildToolCallBudgetReminderBody(budgetWarning.observedCount),
        ),
      ]);
    }
    const warningEvent = runtime.createEvent(
      SessionEventType.ModelAnomalyWarning,
      {
        category: "tool_call_budget",
        severity: "warning",
        observedCount: budgetWarning.observedCount,
        threshold: budgetWarning.threshold,
        warningInjected: budgetWarning.warningInjected,
      },
      options.modelTraceContext,
    );
    await runtime.appendEvent(warningEvent, options.modelTraceContext);
    state.events.push(warningEvent);
  }

  const repeatedWarnings = detectRepeatedToolCallWarnings(
    options.toolCalls.map(toModelToolCall),
    state,
    runtime.config.modelAnomalyGuard,
  );
  for (const warning of repeatedWarnings) {
    if (warning.warningInjected) {
      commitTurnRequestEntries(runtime, state.turnRequestState, [
        systemReminderAttachmentEntry(
          "model_anomaly",
          buildRepeatedToolCallReminderBody(warning.toolName, warning.observedCount),
        ),
      ]);
    }
    const warningEvent = runtime.createEvent(
      SessionEventType.ModelAnomalyWarning,
      {
        category: "repeated_tool_call",
        severity: "warning",
        observedCount: warning.observedCount,
        threshold: warning.threshold,
        toolCallId: warning.toolCallId,
        toolName: warning.toolName,
        warningInjected: warning.warningInjected,
      },
      options.modelTraceContext,
    );
    await runtime.appendEvent(warningEvent, options.modelTraceContext);
    state.events.push(warningEvent);
  }

  await handleRepeatedToolResultWarnings(runtime, state, options);
}

async function handleRepeatedToolResultWarnings(
  runtime: AgentRuntimeInternal,
  state: RegularTurnLoopState,
  options: {
    modelTraceContext: TraceContext;
    toolCalls: ModelToolCall[];
    results?: readonly ToolExecutionResult[];
  },
): Promise<void> {
  if (!options.results || options.results.length === 0) return;
  const threshold = runtime.config.modelAnomalyGuard?.repeatedToolResultWarningThreshold;
  if (threshold !== undefined && threshold <= 0) return;
  const callById = new Map(options.toolCalls.map((toolCall) => [toolCall.id, toolCall]));
  const settled = options.results.flatMap((result) => {
    const toolCall = callById.get(result.toolCallId);
    if (!toolCall) return [];
    return [
      {
        toolCallId: result.toolCallId,
        toolName: result.toolName,
        input: toolCall.input,
        resultContent: result.modelContent ?? result.output,
        failure: classifyToolFailure(runtime, result),
      },
    ];
  });
  const warnings = detectRepeatedToolResultWarnings(
    settled,
    state,
    runtime.config.modelAnomalyGuard,
  );
  for (const warning of warnings) {
    if (warning.warningInjected) {
      commitTurnRequestEntries(runtime, state.turnRequestState, [
        systemReminderAttachmentEntry(
          "model_anomaly",
          warning.recovery
            ? recoveryReminder(warning.toolName, warning.recovery)
            : buildRepeatedToolResultReminderBody(warning.toolName),
        ),
      ]);
    }
    // 首次结果未知立即提示回查，此时尚未发生重复调用。
    if (warning.readbackOnly) continue;
    if (warning.warningInjected) {
      // 线上统计按 header 识别「本次请求携带了该提醒」（model/README.md x-zcode-anomaly-guard）。
      addPendingAnomalyGuardMarker(state, "repeated_tool_result_reminder");
    }
    const warningEvent = runtime.createEvent(
      SessionEventType.ModelAnomalyWarning,
      {
        category: "repeated_tool_result",
        severity: "warning",
        observedCount: warning.observedCount,
        threshold: warning.threshold,
        toolCallId: warning.toolCallId,
        toolName: warning.toolName,
        warningInjected: warning.warningInjected,
      },
      options.modelTraceContext,
    );
    await runtime.appendEvent(warningEvent, options.modelTraceContext);
    state.events.push(warningEvent);
  }
}

/** 只使用失败结果的诊断片段分类，不将原文带入提醒或事件。 */
function diagnosticText(result: ToolExecutionResult): string {
  const output = toRecordInput(result.output);
  const content = result.modelContent ?? output.content;
  const first = Array.isArray(content) ? toRecordInput(content[0]).text : content;
  const text = [result.error?.message, output.error, output.stderr, first, output.message].find(
    (value) => typeof value === "string" && value.length > 0,
  );
  if (typeof text !== "string") return "";
  return text
    .slice(0, DIAGNOSTIC_LIMIT)
    .replace(/\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?Z?/g, "<time>")
    .replace(/\b(?:request|trace)[-_ ]?id[=: ]+[\w-]+/gi, "<id>");
}

function classifyToolFailure(
  runtime: AgentRuntimeInternal,
  result: ToolExecutionResult,
): ToolFailure | undefined {
  // 不按日志里的 "error" 判断。Bash 没有匹配与 MCP isError 的语义和工具结算共用。
  if (!isErrorForToolResult(result)) return undefined;
  const type = result.error?.type;
  switch (type) {
    case CoreErrorType.PermissionDenied:
    case CoreErrorType.PermissionEscalation:
    case CoreErrorType.PermissionTimeout:
      return { strategy: "respect-denial", diagnostic: type };
    case CoreErrorType.ToolNotFound:
      return { strategy: "discover", diagnostic: type };
  }
  const output = toRecordInput(result.output);
  const text = diagnosticText(result);
  const code = result.error?.code ?? (typeof output.code === "string" ? output.code : undefined);
  const uncertain =
    type === CoreErrorType.ToolTimeout ||
    type === CoreErrorType.ToolCancelled ||
    output.interrupted === true ||
    output.timedOut === true ||
    (type !== CoreErrorType.InvalidInput && UNCONFIRMED.test(text)) ||
    (code !== undefined && UNCONFIRMED.test(code));
  if (uncertain && runtime.registry.get(result.toolName)?.metadata.readOnly !== true)
    return { strategy: "read-back", diagnostic: "unconfirmed" };
  return {
    strategy: "diagnose",
    diagnostic: JSON.stringify([
      type,
      code,
      typeof output.exitCode === "number" ? output.exitCode : undefined,
      text,
    ]),
  };
}

function recoveryReminder(toolName: string, strategy: RecoveryStrategy): string {
  switch (strategy) {
    case "read-back":
      return `The outcome of ${toolName} is uncertain. Do a read-only check of the actual target before any further write. Never replay an action that may have succeeded. If you cannot verify the outcome, report it as unconfirmed.`;
    case "respect-denial":
      return `Access to ${toolName} remains blocked. Do not bypass the denial or retry via another tool. Respect the user's decision and explain the blocker.`;
    case "discover":
      return `${toolName} remains unavailable. Inspect the current tool catalog and use only an available, authorized capability. Otherwise explain what is missing.`;
    case "diagnose":
      return `${toolName} failed repeatedly on the same target. Change strategy. Inspect the target and prerequisites with a read-only operation, then address the cause before trying again. Respect permission limits. If blocked, report what remains unresolved.`;
  }
}
