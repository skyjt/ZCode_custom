export const compactUserRequirementsModule = {
  id: "compact-user-requirements",
  requires: ["aibuddy-cli"],
  provides: ["compact-user-requirements"],
  publicEntrypoints: ["contract.ts"],
} as const;
