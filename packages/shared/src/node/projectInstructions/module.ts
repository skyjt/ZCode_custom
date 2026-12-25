export const localProjectInstructionsModule = {
  id: "local-project-instructions",
  requires: ["shared"],
  provides: ["local-project-instructions"],
  publicEntrypoints: ["contract.ts"],
} as const;
