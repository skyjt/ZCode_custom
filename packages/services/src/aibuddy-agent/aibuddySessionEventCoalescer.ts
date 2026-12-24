import { Emitter, Event } from "@aibuddy/rpc";
import type { AIbuddySessionEvent } from "@aibuddy/shared";
import type { AIbuddyAgentServiceEvent } from "#src/aibuddy-agent/aibuddyAgent.js";

/**
 * Host 生命周期长于会话。以前只在 Host 关闭时清表，退订后空分发器仍占用内存。
 * 只在实际监听时查找当前实例，让缓存的 Event 在最后一次退订后仍能重新订阅。
 */
export class SessionEventEmitters<T> {
  private readonly emitters = new Map<string, Emitter<T>>();
  private disposed = false;

  get size(): number {
    return this.emitters.size;
  }

  event(key: string): Event<T> {
    return (listener) => {
      if (this.disposed) return Event.None(listener);
      let emitter = this.emitters.get(key);
      if (!emitter) {
        const created = new Emitter<T>({
          onDidRemoveLastListener: () => {
            if (this.emitters.get(key) !== created) return;
            this.emitters.delete(key);
            created.dispose();
          },
        });
        this.emitters.set(key, created);
        emitter = created;
      }
      return emitter.event(listener);
    };
  }

  fire(key: string, value: T): void {
    this.emitters.get(key)?.fire(value);
  }

  fireMatching(matches: (key: string) => boolean, value: T): void {
    // 回调可以同步退订并重订同一个键，直接迭代 Map 会给新实例重复投递当前广播。
    const targets: Emitter<T>[] = [];
    for (const [key, emitter] of this.emitters) {
      if (matches(key)) targets.push(emitter);
    }
    for (const emitter of targets) emitter.fire(value);
  }

  dispose(): void {
    this.disposed = true;
    for (const emitter of this.emitters.values()) emitter.dispose();
    this.emitters.clear();
  }
}

const DEFAULT_BACKGROUND_SESSION_EVENT_COALESCE_MS = 1_500;
const DEFAULT_BACKGROUND_SESSION_EVENT_MAX_ITEMS = 96;
const SESSION_EVENT_KEY_SEPARATOR = "\u0000";
const COALESCIBLE_MODEL_STREAMING_KINDS = new Set([
  "text_delta",
  "reasoning_delta",
  "tool_input_delta",
]);

type SessionServiceEvent = Extract<AIbuddyAgentServiceEvent, { type: "session.event" }>;

interface PendingBackgroundSessionEvent {
  key: string;
  event: SessionServiceEvent;
}

export interface BackgroundSessionEventCoalescer {
  accept(event: AIbuddyAgentServiceEvent): void;
  flush(): void;
  dispose(): void;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function getBackgroundSessionEventCoalesceKey(event: AIbuddySessionEvent): string | null {
  const payload = asRecord(event.payload);
  if (event.type === "model.streaming") {
    const kind = stringField(payload, "kind");
    if (!kind || !COALESCIBLE_MODEL_STREAMING_KINDS.has(kind)) {
      return null;
    }
    if (stringField(payload, "delta") === undefined) {
      return null;
    }
    return [
      event.type,
      event.sessionId,
      event.turnId ?? "",
      kind,
      stringField(payload, "inputId") ?? "",
      stringField(payload, "assistantMessageId") ?? "",
      stringField(payload, "toolCallId") ?? "",
      stringField(payload, "parentToolUseId") ?? "",
      stringField(payload, "parentToolCallId") ?? "",
    ].join(SESSION_EVENT_KEY_SEPARATOR);
  }

  if (event.type === "tool.updated" && stringField(payload, "kind") === "progress") {
    return [
      event.type,
      event.sessionId,
      event.turnId ?? "",
      stringField(payload, "inputId") ?? "",
      stringField(payload, "toolCallId") ?? "",
    ].join(SESSION_EVENT_KEY_SEPARATOR);
  }

  if (event.type === "streamRecovery.updated") {
    return [
      event.type,
      event.sessionId,
      event.turnId ?? "",
      stringField(payload, "inputId") ?? "",
      event.traceId ?? "",
    ].join(SESSION_EVENT_KEY_SEPARATOR);
  }

  return null;
}

function mergeBackgroundSessionEvents(
  current: AIbuddySessionEvent,
  next: AIbuddySessionEvent,
): AIbuddySessionEvent {
  if (current.type === "model.streaming" && next.type === "model.streaming") {
    const currentPayload = asRecord(current.payload);
    const nextPayload = asRecord(next.payload);
    const currentDelta = stringField(currentPayload, "delta") ?? "";
    const nextDelta = stringField(nextPayload, "delta") ?? "";
    return {
      ...next,
      payload: {
        ...nextPayload,
        delta: `${currentDelta}${nextDelta}`,
      },
    } as AIbuddySessionEvent;
  }

  // 性能优化：后台工具 progress 只用于“还在跑”的可见摘要，保留最新状态即可。
  return next;
}

export function createBackgroundSessionEventCoalescer(params: {
  emit: (event: AIbuddyAgentServiceEvent) => void;
  flushDelayMs?: number;
  maxItems?: number;
}): BackgroundSessionEventCoalescer {
  const flushDelayMs = params.flushDelayMs ?? DEFAULT_BACKGROUND_SESSION_EVENT_COALESCE_MS;
  const maxItems = params.maxItems ?? DEFAULT_BACKGROUND_SESSION_EVENT_MAX_ITEMS;
  let pendingEvents: PendingBackgroundSessionEvent[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  function clearFlushTimer(): void {
    if (!flushTimer) {
      return;
    }
    clearTimeout(flushTimer);
    flushTimer = null;
  }

  function flushPending(): void {
    if (pendingEvents.length === 0) {
      clearFlushTimer();
      return;
    }
    const events = pendingEvents.map((item) => item.event);
    pendingEvents = [];
    clearFlushTimer();
    for (const event of events) {
      params.emit(event);
    }
  }

  function scheduleFlush(): void {
    if (disposed || flushTimer || flushDelayMs <= 0) {
      return;
    }
    flushTimer = setTimeout(() => {
      flushTimer = null;
      if (!disposed) {
        flushPending();
      }
    }, flushDelayMs);
  }

  function acceptSessionEvent(event: SessionServiceEvent): void {
    const key = getBackgroundSessionEventCoalesceKey(event.event);
    if (!key) {
      // 后台降频只能影响可重组的增量。权限、终态、tool result 等结构化事件
      // 必须先落完已有摘要再立即投递，否则会破坏 task 的交互边界。
      flushPending();
      params.emit(event);
      return;
    }

    const existing = pendingEvents.find((item) => item.key === key);
    if (existing) {
      existing.event = {
        type: "session.event",
        event: mergeBackgroundSessionEvents(existing.event.event, event.event),
      };
    } else {
      pendingEvents.push({ key, event });
    }

    if (pendingEvents.length >= maxItems || flushDelayMs <= 0) {
      flushPending();
      return;
    }
    scheduleFlush();
  }

  return {
    accept(event: AIbuddyAgentServiceEvent): void {
      if (disposed) {
        return;
      }
      if (event.type !== "session.event") {
        flushPending();
        params.emit(event);
        return;
      }
      acceptSessionEvent(event);
    },

    flush(): void {
      flushPending();
    },

    dispose(): void {
      // desktop continuous 后台订阅被前台接管时会 dispose。
      // 待 flush 的 text/reasoning delta 仍是用户可见正文，不能按普通清理丢弃；
      // 否则切回 session 后运行中消息会从下一段 delta 才开始显示。
      flushPending();
      disposed = true;
      clearFlushTimer();
    },
  };
}
