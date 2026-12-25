import type { WorkspacePluginPreviewProps } from "./contract.js";

export const previewExample: WorkspacePluginPreviewProps = {
  workspacePath: "/workspace/project",
  onSelectPlugin: (mention) => {
    void mention.markdown;
  },
};
