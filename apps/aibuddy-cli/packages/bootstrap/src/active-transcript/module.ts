export const activeTranscriptModule = {
  id: "cli-active-transcript",
  requires: ["shared", "aibuddy-cli"],
  provides: ["cli-active-transcript"],
  publicEntrypoints: ["index.ts", "contract.ts"],
} as const;
