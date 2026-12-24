import {
  AIBUDDY_AGENT_PROVIDER,
  AIBUDDY_COMMAND_AGENT_SOURCES,
  type AIbuddyProvider,
  type CommandAgentSource,
} from "@aibuddy/shared";

export const COMMAND_AGENT_SOURCES = [
  ...AIBUDDY_COMMAND_AGENT_SOURCES,
] as const satisfies readonly CommandAgentSource[];

export const COMMAND_AGENT_SOURCE_META: Record<
  CommandAgentSource,
  {
    labelId: string;
    provider: AIbuddyProvider;
    pathHint: string;
  }
> = {
  aibuddyAgent: {
    labelId: "settings.commands.source.aibuddyAgent",
    pathHint: "~/.aibuddy/commands",
    provider: AIBUDDY_AGENT_PROVIDER,
  },
};
