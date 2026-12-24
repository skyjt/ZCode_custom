import { z } from "zod";
import type { CommandAgentSource } from "./command-types.js";
import type { AIbuddyProvider } from "./aibuddy-task-types-core.js";

export const AIBUDDY_AGENT_PROVIDER = "glm" satisfies AIbuddyProvider;
export const AIBUDDY_AGENT_PROVIDER_LABEL = "AIbuddy Agent";
export const AIBUDDY_COMMAND_AGENT_SOURCE = "aibuddyAgent" satisfies CommandAgentSource;

/**
 * 解析持久化/relay 数据时的 provider 归一 schema：
 * 已移除的第三方 provider 历史值仅作为归一化输入保留，统一收敛为 glm；
 * 其它非法值保持拒绝，与收窄前的校验边界一致。
 */
export const legacyAIbuddyProviderSchema = z
  .enum(["claude", "opencode", "gemini", "codex", "glm"])
  .transform((): typeof AIBUDDY_AGENT_PROVIDER => AIBUDDY_AGENT_PROVIDER);

export const AIBUDDY_ENABLED_AGENT_PROVIDERS = [
  AIBUDDY_AGENT_PROVIDER,
] as const satisfies readonly AIbuddyProvider[];

export const AIBUDDY_COMMAND_AGENT_SOURCES = [
  AIBUDDY_COMMAND_AGENT_SOURCE,
] as const satisfies readonly CommandAgentSource[];

export function normalizeAgentProviderToAIbuddyAgent(
  _provider?: AIbuddyProvider | null,
): AIbuddyProvider {
  return AIBUDDY_AGENT_PROVIDER;
}

export function normalizeAgentProvidersToAIbuddyAgent(
  _providers?: ReadonlyArray<AIbuddyProvider> | null,
): AIbuddyProvider[] {
  return [...AIBUDDY_ENABLED_AGENT_PROVIDERS];
}

export function normalizeCommandAgentSourceToAIbuddyAgent(
  _agentSource?: CommandAgentSource | null,
): CommandAgentSource {
  return AIBUDDY_COMMAND_AGENT_SOURCE;
}

export function isAIbuddyAgentProvider(
  provider: AIbuddyProvider | null | undefined,
): provider is typeof AIBUDDY_AGENT_PROVIDER {
  return provider === AIBUDDY_AGENT_PROVIDER;
}
