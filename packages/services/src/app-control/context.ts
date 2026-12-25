import {
  isBuddyMainSessionId,
  isBuddyWorkOwner,
  isBuddyWorkSessionId,
  isRemoteWorkspaceIdentity,
} from "@aibuddy/shared";
import {
  SessionControlError,
  type AppTrustedContext,
  type SessionControlAction,
} from "@aibuddy/session-control/contracts";
import type {
  AppControlBinding,
  AppControlClientBinding,
  AppControlDiscoveryBatch,
} from "#src/app-control/contract.js";

export const appControlBindingKey = Symbol("app-control-binding");
/** 会话类（模型工具）或客户端类（§17.2）的连接事实，外加本次调用捕获的发现来源。 */
export type BoundAppBinding = (AppControlBinding | AppControlClientBinding) & {
  discovery?: AppControlDiscoveryBatch;
};
export type BoundAppContext = AppTrustedContext & { [appControlBindingKey]?: BoundAppBinding };
export function getAppControlBinding(context: AppTrustedContext): BoundAppBinding {
  const binding = (context as BoundAppContext)[appControlBindingKey];
  if (!binding) throw new SessionControlError("forbidden", "Missing trusted App binding");
  binding.assertCurrent();
  if (context.signal?.aborted || binding.signal.aborted)
    throw new SessionControlError("cancelled", "App control call cancelled");
  return binding;
}

/** 只有本机协议握手绑定的根会话能作为 Buddy 的委派来源。 */
export function buddyRoot(context: AppTrustedContext): string | undefined {
  if (context.caller === "client" || !isBuddyMainSessionId(context.rootSession.sessionId))
    return undefined;
  // 进程内的调用方可能拷贝上下文并改写 rootSession，仍以连接绑定时的身份为准。
  const binding = getAppControlBinding(context);
  if (
    !("callerSessionId" in binding) ||
    binding.callerSessionId !== context.rootSession.sessionId ||
    binding.workspacePath !== context.rootSession.workspacePath ||
    binding.sourceServerId !== "local" ||
    context.rootSession.sourceServerId !== "local" ||
    isRemoteWorkspaceIdentity(context.rootSession.workspaceIdentity ?? "")
  )
    throw new SessionControlError("forbidden", "Buddy requires its own local root binding");
  return context.rootSession.sessionId;
}

export function allowsBuddyAction(
  context: AppTrustedContext,
  sessionId: string,
  action: SessionControlAction,
): boolean {
  if (!isBuddyWorkSessionId(sessionId)) return true;
  if (action === "readSession" || action === "waitSessions" || action === "openSession")
    return true;
  return (
    isBuddyWorkOwner(buddyRoot(context), sessionId) &&
    (action === "sendToSession" || action === "forkSession" || action === "interruptSession")
  );
}
