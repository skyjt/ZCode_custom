import { describe, expect, it, vi } from "vitest";
import {
  createMessageId,
  createRootTraceContext,
  createSessionId,
  createTurnId,
  type ToolArtifactStorePort,
} from "@aibuddy/contracts";
import {
  filePartToContentBlock,
  projectPersistedToolMediaContent,
} from "../src/agent/file-part-hydration.js";
import {
  persistToolResultMediaAttachments,
  stageDesktopScreenshot,
  takeDesktopScreenshot,
  type DesktopScreenshotState,
} from "../src/runtime/helpers/tool-result-media-persistence.js";

describe("tool result media persistence", () => {
  it("fails the turn when provider-ready media cannot be written durably", async () => {
    const sessionId = createSessionId("tool-media-write-failure");
    const turnId = createTurnId("tool-media-write-failure");
    const writeToolResultArtifact = vi.fn(async () => {
      throw new Error("artifact write failed");
    });

    await expect(
      persistToolResultMediaAttachments({
        artifactStore: { writeToolResultArtifact } as never,
        assistantMessageId: createMessageId("assistant-tool-media-write-failure"),
        content: [
          {
            type: "video",
            mediaType: "video/mp4",
            dataUrl: "data:video/mp4;base64,dmlkZW8=",
          },
        ],
        sessionId,
        sessionStore: {} as never,
        toolCallId: "read-video",
        toolName: "Read",
        traceContext: createRootTraceContext({ sessionId, turnId }),
        turnId,
      }),
    ).rejects.toThrow("artifact write failed");
    expect(writeToolResultArtifact).toHaveBeenCalledTimes(1);
  });

  it("does not require artifact persistence for text-only tool content", async () => {
    const sessionId = createSessionId("tool-text-no-artifact");
    const turnId = createTurnId("tool-text-no-artifact");

    await expect(
      persistToolResultMediaAttachments({
        assistantMessageId: createMessageId("assistant-tool-text-no-artifact"),
        content: "plain text",
        sessionId,
        sessionStore: {} as never,
        toolCallId: "read-text",
        toolName: "Read",
        traceContext: createRootTraceContext({ sessionId, turnId }),
        turnId,
      }),
    ).resolves.toBeUndefined();
  });

  it("restores PDF page images in their original order after a cold resume", async () => {
    const sessionId = createSessionId("tool-pdf-media-order");
    const turnId = createTurnId("tool-pdf-media-order");
    const contents = new Map<string, string>();
    const artifactStore: ToolArtifactStorePort = {
      async writeToolResultArtifact(request) {
        const uri = `aibuddy-artifact://pdf-page-${contents.size + 1}`;
        contents.set(uri, request.content);
        return {
          id: `pdf-page-${contents.size}`,
          uri,
          bytes: Buffer.byteLength(request.content),
          contentType: request.contentType ?? "text/plain",
          createdAt: new Date(0),
        };
      },
      async readToolResultArtifact(request) {
        const content = contents.get(request.uri);
        if (content === undefined) throw new Error(`Missing artifact: ${request.uri}`);
        return {
          uri: request.uri,
          content,
          bytes: Buffer.byteLength(content),
          contentType: "text/plain",
        };
      },
    };
    const summary = "PDF pages extracted: 2 page(s) from /tmp/report.pdf (2KB)";
    const persisted = await persistToolResultMediaAttachments({
      artifactStore,
      assistantMessageId: createMessageId("assistant-tool-pdf-media-order"),
      content: [
        { type: "text", text: summary },
        {
          type: "image",
          mediaType: "image/jpeg",
          dataUrl: "data:image/jpeg;base64,cGFnZS0x",
        },
        {
          type: "image",
          mediaType: "image/jpeg",
          dataUrl: "data:image/jpeg;base64,cGFnZS0y",
        },
      ],
      sessionId,
      sessionStore: {} as never,
      toolCallId: "read-pdf",
      toolName: "Read",
      traceContext: createRootTraceContext({ sessionId, turnId }),
      turnId,
    });

    expect(persisted?.modelContentLayout).toEqual([
      { type: "text", text: summary },
      { type: "attachment", attachmentIndex: 0 },
      { type: "attachment", attachmentIndex: 1 },
    ]);
    const attachmentBlocks = await Promise.all(
      persisted!.attachments.map((attachment) => filePartToContentBlock(attachment, artifactStore)),
    );
    const restored = projectPersistedToolMediaContent(
      persisted!.modelContentLayout,
      attachmentBlocks,
    );
    expect(restored?.map((block) => (block.type === "text" ? block.text : block.dataUrl))).toEqual([
      summary,
      "data:image/jpeg;base64,cGFnZS0x",
      "data:image/jpeg;base64,cGFnZS0y",
    ]);
  });
});

describe("UOS screenshot delivery", () => {
  const name = "mcp__uos_vision__screenshot";
  const image = {
    type: "image",
    mediaType: "image/jpeg",
    dataUrl: "data:image/jpeg;base64,ZmFrZQ==",
  } as const;
  const model = { providerId: "provider", modelId: "model" };
  const makeResult = (id: string) => ({
    toolName: name,
    toolCallId: id,
    success: true,
    output: {},
    durationMs: 1,
    startedAt: new Date(),
    completedAt: new Date(),
    modelContent: [image, { type: "text" as const, text: id }],
  });
  const user = { role: "user" as const, content: [image] };
  const tool = (id: string) => ({
    role: "tool" as const,
    toolName: name,
    toolCallId: id,
    content: "expired",
  });

  it("sends only the most recent frame to the next matching request, without replaying it", () => {
    const state: DesktopScreenshotState = { model };
    const first = makeResult("first");
    const last = makeResult("last");
    const other = { ...makeResult("another"), toolName: "mcp__other__screenshot" };
    const history = stageDesktopScreenshot(state, [first, other, last]);
    expect(history[1]).toBe(other);
    expect(history[0]!.modelContent).toEqual(expect.any(String));
    expect(history[2]!.modelContent).toEqual(expect.any(String));
    expect(last.modelContent[0]).toBe(image);
    const messages = [user, tool("first"), tool("last")];
    const request = takeDesktopScreenshot(state, messages, 0);
    expect(request[0]).toBe(user);
    expect(request[1]).toBe(messages[1]);
    expect(request[2]!.content).toEqual(last.modelContent);
    expect(takeDesktopScreenshot(state, messages, 0)).toBe(messages);
    expect(messages[2]!.content).toBe("expired");
  });

  it("never falls back to a prior frame after failure or refusal", () => {
    for (const failure of [
      { ...makeResult("last"), success: false },
      { ...makeResult("last"), output: { isError: true } },
      { ...makeResult("last"), modelContent: "denied" },
    ]) {
      const state: DesktopScreenshotState = { model };
      const messages = [tool("first"), tool("last")];
      stageDesktopScreenshot(state, [makeResult("first"), failure]);
      expect(takeDesktopScreenshot(state, messages)).toBe(messages);
    }
  });

  it("drops an unmatched, stale, or redirected frame without affecting user media", () => {
    for (const messages of [
      [tool("missing")],
      [{ ...tool("current"), toolName: "other" }],
      [tool("current"), user],
    ]) {
      const state: DesktopScreenshotState = { model };
      stageDesktopScreenshot(state, [makeResult("current")]);
      expect(takeDesktopScreenshot(state, messages, messages.indexOf(user))).toBe(messages);
      expect(state.pendingDesktopScreenshot).toBeUndefined();
    }
    const state: DesktopScreenshotState = { model };
    const messages = [tool("current")];
    stageDesktopScreenshot(state, [makeResult("current")]);
    state.model = { ...model, modelId: "different" };
    expect(takeDesktopScreenshot(state, messages)).toBe(messages);
  });
});
