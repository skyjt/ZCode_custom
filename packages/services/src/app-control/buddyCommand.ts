import { isBuddyWorkSessionId } from "@aibuddy/shared";
import { assertBuddyWorkCommand, type CommandEnvelope } from "@aibuddy/shared/aibuddy-protocol-v4";

// 权限只存在于本地 Host 内部的这次派发。RPC 和 JSON 无法携带该 Symbol。
const trustedBuddy = Symbol("trustedBuddy");

export function withBuddyOwner<T extends object>(params: T, owner: string): T {
  return { ...params, [trustedBuddy]: owner };
}

export function authorizeBuddyCommand(params: {
  envelope: CommandEnvelope;
  [trustedBuddy]?: string;
}): CommandEnvelope {
  const { envelope, [trustedBuddy]: owner } = params;
  if (envelope.buddyOwnerSessionId !== undefined)
    throw new Error("fault.command.buddySourceUntrusted");
  const command = owner ? { ...envelope, buddyOwnerSessionId: owner } : envelope;
  assertBuddyWorkCommand(command);
  return command;
}

export function requireOrdinarySession(sessionId?: string): void {
  if (isBuddyWorkSessionId(sessionId?.trim())) throw new Error("guard.buddyReadOnly");
}
