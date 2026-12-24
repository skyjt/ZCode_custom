import { UOS_VISION_SCREENSHOT_TOOL } from "../../mcp/name.js";
import type { FilePart } from "@aibuddy/contracts";
import { isErrorForToolResult } from "./tool-result.js";
import { createPartId } from "../deps.js";
import type {
  MessageId,
  ModelInputMessage,
  ToolExecutionResult,
  ModelMessageContent,
  ModelMessageContentBlock,
  SessionId,
  SessionStorePort,
  ToolArtifactStorePort,
  TraceContext,
  TurnId,
} from "../deps.js";

type DataBackedToolMediaBlock =
  | Extract<ModelMessageContentBlock, { type: "image" | "video" }>
  | (Extract<ModelMessageContentBlock, { type: "file" }> & { dataUrl: string });

type PersistedToolMediaLayoutEntry =
  | { type: "attachment"; attachmentIndex: number }
  | { type: "text"; text: string };

export async function persistToolResultMediaAttachments(input: {
  artifactStore?: ToolArtifactStorePort;
  assistantMessageId: MessageId;
  content: ModelMessageContent;
  sessionId: SessionId;
  sessionStore?: SessionStorePort;
  toolCallId: string;
  toolName: string;
  traceContext: TraceContext;
  turnId: TurnId;
}): Promise<
  | {
      attachments: FilePart[];
      modelContentLayout: PersistedToolMediaLayoutEntry[];
    }
  | undefined
> {
  if (!input.sessionStore) return undefined;
  const projection = persistedToolMediaProjection(input.content);
  if (!projection) return undefined;
  if (!input.artifactStore) {
    throw new Error("Cannot persist tool result media without an artifact store");
  }

  const attachments: FilePart[] = [];
  for (const [index, block] of projection.mediaBlocks.entries()) {
    const existingArtifactUri = block.source?.uri?.startsWith("aibuddy-artifact://")
      ? block.source.uri
      : undefined;
    // 已完成工具的媒体属于结果收尾；继承本轮 Stop 信号会中断保存并丢失冷恢复内容。
    const artifactUri =
      existingArtifactUri ??
      (
        await input.artifactStore.writeToolResultArtifact({
          content: block.dataUrl,
          contentType: "text/plain",
          retention: "session",
          sessionId: input.sessionId,
          toolCallId: `${input.toolCallId}-media-${index + 1}`,
          toolName: input.toolName,
          trace: input.traceContext,
          turnId: input.turnId,
        })
      ).uri;

    attachments.push({
      id: createPartId(),
      messageID: input.assistantMessageId,
      sessionID: input.sessionId,
      type: "file",
      mime: block.mediaType,
      ...(block.type === "file" && block.name
        ? { filename: block.name }
        : block.source?.placeholder
          ? { filename: block.source.placeholder }
          : {}),
      url: artifactUri,
      metadata: {
        artifactUri,
        recoverability: "provider_ready",
        storageKind: "artifact",
        ...(block.source?.sizeBytes !== undefined ? { sizeBytes: block.source.sizeBytes } : {}),
        ...(block.source?.sha256 ? { sha256: block.source.sha256 } : {}),
      },
    });
  }
  return { attachments, modelContentLayout: projection.modelContentLayout };
}

function persistedToolMediaProjection(content: ModelMessageContent):
  | {
      mediaBlocks: DataBackedToolMediaBlock[];
      modelContentLayout: PersistedToolMediaLayoutEntry[];
    }
  | undefined {
  if (!Array.isArray(content) || content.length === 0) return undefined;
  const mediaBlocks: DataBackedToolMediaBlock[] = [];
  const modelContentLayout: PersistedToolMediaLayoutEntry[] = [];
  for (const block of content) {
    if (block.type === "text") {
      modelContentLayout.push({ type: "text", text: block.text });
      continue;
    }
    if ((block.type === "image" || block.type === "video") && block.dataUrl.startsWith("data:")) {
      modelContentLayout.push({ type: "attachment", attachmentIndex: mediaBlocks.length });
      mediaBlocks.push(block);
      continue;
    }
    if (block.type === "file" && block.dataUrl?.startsWith("data:")) {
      modelContentLayout.push({ type: "attachment", attachmentIndex: mediaBlocks.length });
      mediaBlocks.push(block as DataBackedToolMediaBlock);
      continue;
    }
    return undefined;
  }
  return mediaBlocks.length > 0 ? { mediaBlocks, modelContentLayout } : undefined;
}

const SCREENSHOT_HISTORY_TEXT =
  "[Transient desktop screenshot omitted. Request a new screenshot before another action.]";

export interface DesktopScreenshotState {
  model: { readonly providerId: string; readonly modelId: string };
  pendingDesktopScreenshot?: {
    model: DesktopScreenshotState["model"];
    toolCallId: string;
    content: ModelMessageContent;
  };
}

/** 通用工具图片会被保存到会话并在每次请求中重送。桌面截图只授权给下一步模型，
 * 结算时先分出图片和对应文字，历史、压缩和冷恢复只留文字占位。 */
export function stageDesktopScreenshot(
  state: DesktopScreenshotState,
  results: ToolExecutionResult[],
): ToolExecutionResult[] {
  if (!results.some((result) => result.toolName === UOS_VISION_SCREENSHOT_TOOL)) return results;
  return results.map((result) => {
    if (result.toolName !== UOS_VISION_SCREENSHOT_TOOL) return result;
    // 同一批最后一次检查失败、取消或被拒绝时，不能退回先前已授权的截图。
    state.pendingDesktopScreenshot = undefined;
    const content = result.modelContent;
    if (!Array.isArray(content) || !content.some((part) => part.type === "image")) return result;
    if (!isErrorForToolResult(result)) {
      state.pendingDesktopScreenshot = {
        model: state.model,
        toolCallId: result.toolCallId,
        content,
      };
    }
    return { ...result, modelContent: SCREENSHOT_HISTORY_TEXT };
  });
}

/** 正式调用前才还原，事件、历史和其他工具的原始消息保持不变。 */
export function takeDesktopScreenshot(
  state: DesktopScreenshotState,
  messages: ModelInputMessage[],
  latestRealUserMessageIndex = -1,
): ModelInputMessage[] {
  const pending = state.pendingDesktopScreenshot;
  if (!pending) return messages;
  state.pendingDesktopScreenshot = undefined;
  if (pending.model !== state.model) return messages;
  for (let index = messages.length - 1; index > latestRealUserMessageIndex; index--) {
    const message = messages[index]!;
    if (message.role !== "tool" || message.toolName !== UOS_VISION_SCREENSHOT_TOOL) continue;
    if (message.toolCallId !== pending.toolCallId || message.isError) return messages;
    const request = messages.slice();
    request[index] = { ...message, content: pending.content };
    return request;
  }
  return messages;
}
