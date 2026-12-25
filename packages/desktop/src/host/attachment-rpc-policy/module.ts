export const windowHostAttachmentRpcPolicyModule = {
  id: "window-host-attachment-rpc-policy",
  requires: ["rpc", "services", "shared"],
  provides: ["window-host-attachment-rpc-policy"],
  publicEntrypoints: ["contract.ts", "../windowHostAttachmentRpcPolicy.ts"],
} as const;
