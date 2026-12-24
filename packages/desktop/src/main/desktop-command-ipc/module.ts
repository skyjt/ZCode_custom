export const desktopCommandIpcModule = {
  id: "desktop-command-ipc",
  requires: ["shared"],
  provides: ["desktop-command-ipc"],
  publicEntrypoints: ["contract.ts", "../desktopCommandIpc.ts"],
} as const;
