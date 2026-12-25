import { exposeWindowHostAttachmentServices } from "./contract.js";

/** 连接类型由宿主判定。远端窗口无权通过记忆频道读写本机项目固定要求。 */
export function exposeRemoteWindow(
  deps: Pick<Parameters<typeof exposeWindowHostAttachmentServices>[0], "server" | "services">,
) {
  exposeWindowHostAttachmentServices({
    ...deps,
    clientMode: "web-remote-replayable",
    attachmentScope: { kind: "remote" },
  });
}
