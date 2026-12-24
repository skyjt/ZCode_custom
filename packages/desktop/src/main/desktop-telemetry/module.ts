export const desktopTelemetryModule = {
  id: "desktop-telemetry",
  requires: ["desktop", "shared"],
  provides: ["desktop-telemetry"],
  publicEntrypoints: [
    "index.ts",
    "contract.ts",
    "../databaseStartupTelemetry.ts",
    "../desktopMcpTelemetry.ts",
  ],
} as const;
