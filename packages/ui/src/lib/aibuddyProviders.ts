import {
  AIBUDDY_AGENT_PROVIDER,
  AIBUDDY_AGENT_PROVIDER_LABEL,
  type AIbuddyProvider,
} from "@aibuddy/shared";

export const AIBUDDY_AGENT_PROVIDERS: AIbuddyProvider[] = [AIBUDDY_AGENT_PROVIDER];

export const AIBUDDY_AGENT_PROVIDER_LABELS: Record<AIbuddyProvider, string> = {
  glm: AIBUDDY_AGENT_PROVIDER_LABEL,
};

export function supportsAIbuddySessionFork(provider: AIbuddyProvider): boolean {
  void provider;
  // 功能开关：fork 入口恢复对所有 AIbuddy provider 开放；实际可操作性仍由 task 状态、
  // assistant 目标和运行中保护 guard 控制，避免把 active/failed 分支暴露为可 fork。
  return true;
}

export function shouldHideAIbuddySessionForkAction(provider: AIbuddyProvider): boolean {
  return !supportsAIbuddySessionFork(provider);
}
