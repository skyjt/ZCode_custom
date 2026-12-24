export const goalVerificationModule = {
  id: "cli-goal-verification",
  requires: ["aibuddy-cli"],
  provides: ["cli-goal-verification"],
  publicEntrypoints: ["contract.ts"],
} as const;
