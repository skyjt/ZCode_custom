import { AIBUDDY_AGENT_PROVIDER_NOT_READY_CODE } from "@aibuddy/shared";

type RpcLogLevel = "debug" | "info" | "warn";

/**
 * host 之前把 RPC 日志统一走 error，主日志里看起来像所有 RPC 都失败了。
 * 注册、订阅与快速调用使用开发调试级别，保留失败和耗时调用，避免窗口启动和设置切换时逐条 IPC 写盘。
 */
export function resolveRpcLogLevel(message: string, ...args: unknown[]): RpcLogLevel {
  if (
    message.startsWith("[rpc:register]") ||
    (message.startsWith("[rpc:listen]") && message.endsWith(" subscribed"))
  )
    return "debug";
  if (message.startsWith("[rpc:call]")) {
    const match = / OK \(([0-9]+(?:\.[0-9]+)?)ms\)$/u.exec(message);
    if (match && Number(match[1]) < 1_000) return "debug";
  }

  // workspace 首次绑定时，provider registry 会在 runtime identity 查询之后同步；
  // 这个明确带错误码的失败是启动握手状态，不是服务降级，避免每个 workspace 都留下一条 warn。
  if (
    message.includes("aibuddy-session.getWorkspaceRuntimeIdentity FAIL") &&
    args.some(
      (arg) =>
        typeof arg === "object" &&
        arg !== null &&
        "code" in arg &&
        (arg as { code?: unknown }).code === AIBUDDY_AGENT_PROVIDER_NOT_READY_CODE,
    )
  ) {
    return "info";
  }

  return / FAIL(?: |$)/u.test(message) ? "warn" : "info";
}
