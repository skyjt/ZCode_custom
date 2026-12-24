import { createHash } from "node:crypto";
import {
  TASK_OUTPUT_ALIASES,
  TASK_OUTPUT_TOOL_NAME,
  TASK_STOP_TOOL_NAME,
} from "@aibuddy/contracts";
import type { ModelAnomalyGuardConfig, ModelToolCall, ToolCallId } from "../deps.js";

const TARGET_FIELDS = ["file_path", "filePath", "path", "command", "url"] as const;
const FAILURE_PREFIX = "failure:";
const DEFAULT_REPEATED_TOOL_RESULT_WARNING_THRESHOLD = 2;
/** §4.3 的窗口：最近 10 个已结算工具批次（含当前批次）。 */
const REPEATED_TOOL_RESULT_WINDOW_BATCHES = 10;
/**
 * 轮询、任务类工具：重复调用并拿到相同结果本来就是它们的用法（等后台任务、查待办），
 * 不参与「相同调用拿到相同结果」提醒。§4.1 的连续 streak 不受影响。
 */
const REPEATED_TOOL_RESULT_EXEMPT_TOOL_NAMES: ReadonlySet<string> = new Set([
  TASK_OUTPUT_TOOL_NAME,
  ...TASK_OUTPUT_ALIASES,
  TASK_STOP_TOOL_NAME,
  "TodoRead",
  "TodoWrite",
  "CronList",
  "OffPeakList",
  "GetWorkflowRun",
  "ListWorkflowRuns",
  "WaitForMcpServers",
]);

interface RepeatedToolCallWarningState {
  anomalyWarningsInjected: number;
  repeatedToolCallSignature?: string;
  repeatedToolCallStreakCount: number;
}

interface RepeatedToolCallWarningObservation {
  observedCount: number;
  threshold: number;
  toolCallId: ToolCallId;
  toolName: string;
  warningInjected: boolean;
}

interface RepeatedToolResultWarningState {
  anomalyWarningsInjected: number;
  repeatedToolResultHistory?: string[][];
  repeatedToolResultWarnedKeys?: string[];
}

export type RecoveryStrategy = "respect-denial" | "discover" | "read-back" | "diagnose";

export interface ToolFailure {
  strategy: RecoveryStrategy;
  diagnostic: string;
}

/** 仅用于比较。目标相同而 limit、超时等选项变化时仍能识别重复故障。 */
function recoveryTarget(input: unknown): unknown {
  if (!input || typeof input !== "object") return input;
  const fields = input as Record<string, unknown>;
  const target = TARGET_FIELDS.find((key) => typeof fields[key] === "string" && fields[key]);
  return target ? [target, fields[target], fields.cwd, fields.workdir] : input;
}

export interface SettledToolCallForAnomaly {
  toolCallId: string;
  toolName: string;
  input: unknown;
  /** 模型可见的结果内容（modelContent 优先，否则 output）；只取摘要比较，不保留原文。 */
  resultContent: unknown;
  failure?: ToolFailure;
}

interface RepeatedToolResultWarningObservation {
  recovery?: RecoveryStrategy;
  readbackOnly: boolean;
  observedCount: number;
  threshold: number;
  toolCallId: ToolCallId;
  toolName: string;
  warningInjected: boolean;
}

interface ToolCallBudgetWarningObservation {
  observedCount: number;
  threshold: number;
  warningInjected: boolean;
}

export function detectRepeatedToolCallWarnings(
  toolCalls: readonly ModelToolCall[],
  state: RepeatedToolCallWarningState,
  config: Partial<ModelAnomalyGuardConfig> | undefined,
): RepeatedToolCallWarningObservation[] {
  const threshold = config?.repeatedToolCallWarningThreshold ?? 3;
  const maxBudgetWarningsPerTurn = config?.maxBudgetWarningsPerTurn ?? 3;
  if (threshold <= 0) return [];

  const observations: RepeatedToolCallWarningObservation[] = [];

  for (const toolCall of toolCalls) {
    const signature = digest(buildRepeatedToolCallSignature(toolCall.name, toolCall.input));
    if (state.repeatedToolCallSignature === signature) {
      state.repeatedToolCallStreakCount += 1;
    } else {
      state.repeatedToolCallSignature = signature;
      state.repeatedToolCallStreakCount = 1;
    }

    if (state.repeatedToolCallStreakCount !== threshold) {
      continue;
    }

    const warningInjected = state.anomalyWarningsInjected < maxBudgetWarningsPerTurn;
    if (warningInjected) {
      state.anomalyWarningsInjected += 1;
    }

    observations.push({
      observedCount: state.repeatedToolCallStreakCount,
      threshold,
      toolCallId: toolCall.id as ToolCallId,
      toolName: toolCall.name,
      warningInjected,
    });
  }

  return observations;
}

/**
 * §4.3：当前批次某个调用的「调用 + 结果」比较键在最近 10 个批次内累计出现次数首次达到阈值时提醒。
 * 必须在结果结算之后调用；每次调用把当前批次写入窗口。
 */
export function detectRepeatedToolResultWarnings(
  settled: readonly SettledToolCallForAnomaly[],
  state: RepeatedToolResultWarningState,
  config: Partial<ModelAnomalyGuardConfig> | undefined,
): RepeatedToolResultWarningObservation[] {
  const threshold =
    config?.repeatedToolResultWarningThreshold ?? DEFAULT_REPEATED_TOOL_RESULT_WARNING_THRESHOLD;
  const maxBudgetWarningsPerTurn = config?.maxBudgetWarningsPerTurn ?? 3;
  if (threshold <= 0 || settled.length === 0) return [];

  const keyedCalls = new Map<string, SettledToolCallForAnomaly>();
  const recoveredTargets = new Set<string>();
  const previous = (state.repeatedToolResultHistory ?? []).slice(
    1 - REPEATED_TOOL_RESULT_WINDOW_BATCHES,
  );
  const hasFailures = previous.some((batch) => batch.some((key) => key.startsWith(FAILURE_PREFIX)));
  for (const call of settled) {
    if (REPEATED_TOOL_RESULT_EXEMPT_TOOL_NAMES.has(call.toolName)) continue;
    if (call.failure || hasFailures) {
      const target = digest(
        buildRepeatedToolCallSignature(call.toolName, recoveryTarget(call.input)),
      );
      if (call.failure) {
        // 抛错的 output 常为 null，不同故障不能按同一个空结果处理。
        const key = `${FAILURE_PREFIX}${target}:${digest(stableJson(call.failure))}`;
        if (!keyedCalls.has(key)) keyedCalls.set(key, call);
        continue;
      }
      recoveredTargets.add(target);
    }
    const signature = buildRepeatedToolCallSignature(call.toolName, call.input);
    const key = digest(signature, stableJson(call.resultContent));
    if (!keyedCalls.has(key)) keyedCalls.set(key, call);
  }
  // 同一目标已有成功结果时清除旧故障，保留其他目标和成功结果的计数。
  const keep = (key: string) =>
    !key.startsWith(FAILURE_PREFIX) || !recoveredTargets.has(key.split(":")[1]!);
  const retained =
    recoveredTargets.size > 0 ? previous.map((batch) => batch.filter(keep)) : previous;
  const history = [...retained, [...keyedCalls.keys()]];
  state.repeatedToolResultHistory = history;
  // 失败记录离开窗口或目标已恢复后，新的失败仍应触发回查。
  const warnedKeys = (state.repeatedToolResultWarnedKeys ?? []).filter(
    (key) => !key.startsWith(FAILURE_PREFIX) || retained.some((batch) => batch.includes(key)),
  );

  const observations: RepeatedToolResultWarningObservation[] = [];
  for (const [key, call] of keyedCalls) {
    if (warnedKeys.includes(key)) continue;
    const observedCount = history.filter((keys) => keys.includes(key)).length;
    const readbackOnly =
      call.failure?.strategy === "read-back" && observedCount === 1 && threshold > 1;
    if (!readbackOnly && observedCount < threshold) continue;
    if (!readbackOnly) warnedKeys.push(key);
    const warningInjected = state.anomalyWarningsInjected < maxBudgetWarningsPerTurn;
    if (warningInjected) {
      state.anomalyWarningsInjected += 1;
    }
    observations.push({
      readbackOnly,
      recovery: call.failure?.strategy,
      observedCount,
      threshold,
      toolCallId: call.toolCallId as ToolCallId,
      toolName: call.toolName,
      warningInjected,
    });
  }
  state.repeatedToolResultWarnedKeys = warnedKeys;
  return observations;
}

export function detectToolCallBudgetWarning(
  currentToolCallCount: number,
  newToolCallCount: number,
  state: RepeatedToolCallWarningState,
  config: Partial<ModelAnomalyGuardConfig> | undefined,
): ToolCallBudgetWarningObservation | undefined {
  const threshold = config?.toolCallWarningThreshold;
  if (threshold === undefined || threshold <= 0) {
    return undefined;
  }

  const previousToolCallCount = currentToolCallCount - newToolCallCount;
  if (previousToolCallCount >= threshold || currentToolCallCount < threshold) {
    return undefined;
  }

  const maxBudgetWarningsPerTurn = config?.maxBudgetWarningsPerTurn ?? 3;
  const warningInjected = state.anomalyWarningsInjected < maxBudgetWarningsPerTurn;
  if (warningInjected) {
    state.anomalyWarningsInjected += 1;
  }

  return {
    observedCount: currentToolCallCount,
    threshold,
    warningInjected,
  };
}

export function buildRepeatedToolCallReminderBody(toolName: string, observedCount: number): string {
  return [
    `You have called ${toolName} with the same input ${observedCount} times in a row.`,
    "Do not repeat the exact same tool call again unless the user explicitly asked you to retry it unchanged.",
    "Use the existing result to take a different next step, explain the blocker, or ask the user for guidance.",
  ].join("\n");
}

export function buildRepeatedToolResultReminderBody(toolName: string): string {
  return [
    `You just called ${toolName} with exactly the same input as an earlier call in this turn, and got exactly the same result.`,
    "Repeating it will not change the outcome. If you are deliberately waiting for something to change, that is fine; otherwise, use the existing result and take a different next step.",
  ].join("\n");
}

export function buildToolCallBudgetReminderBody(observedCount: number): string {
  return [
    `This turn has already made ${observedCount} tool calls.`,
    "Do not keep calling tools reflexively. Use the gathered results to choose a different next step, summarize the blocker, or ask the user for guidance if you are stuck.",
  ].join("\n");
}

/** `toolName + stableJson(input)`；§4.1、§4.3 与单轮重复调用检测（§5）共用同一口径。 */
export function buildRepeatedToolCallSignature(toolName: string, input: unknown): string {
  return `${JSON.stringify(toolName)}:${stableJson(input)}`;
}

function digest(value: string, result?: string): string {
  const hash = createHash("sha256").update(value);
  if (result !== undefined) hash.update("\0").update(result);
  return hash.digest("hex");
}

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}
