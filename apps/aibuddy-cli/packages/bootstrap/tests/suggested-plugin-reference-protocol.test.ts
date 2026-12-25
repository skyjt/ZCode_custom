import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  buildPluginReferenceCatalog: vi.fn(),
  getAIbuddyPluginsOverview: vi.fn(),
  resolveAIbuddyPlugins: vi.fn(),
  updateAIbuddyPluginMarketplace: vi.fn(),
}));

vi.mock("@aibuddy/core", () => ({
  buildPluginReferenceCatalog: mocks.buildPluginReferenceCatalog,
}));

vi.mock("../src/plugins.js", () => ({
  enrichCachedClaudeMarketplaceIconsForOverview: vi.fn(),
  getAIbuddyPluginsOverview: mocks.getAIbuddyPluginsOverview,
  resolveAIbuddyPlugins: mocks.resolveAIbuddyPlugins,
  updateAIbuddyPluginMarketplace: mocks.updateAIbuddyPluginMarketplace,
}));

import {
  aibuddyPluginOperationStateSchema,
  aibuddyPluginOperationProgressNotificationSchema,
  aibuddyPluginsResolveSuggestedReferenceParamsSchema,
  aibuddyPluginsResolveSuggestedReferenceResultSchema,
} from "@aibuddy/shared";
import type { PluginReferenceCatalogEntry } from "@aibuddy/contracts";
import { resolveSuggestedPluginReference } from "../src/aibuddy-protocol/plugin-reference-catalog.js";
import type { AIbuddyProtocolAgentServerContext } from "../src/aibuddy-protocol/server-types.js";

const STABLE_ID = "document-skills@zcode-plugins-official";
const WORKSPACE = { workspacePath: "/workspace", workspaceKey: "ssh://host/workspace" };
const DESKTOP_BOUNDARY = {
  operationId: "suggested-test",
  clientMode: "desktop-continuous" as const,
  deliveryKind: "desktop-continuous" as const,
};
const notify = vi.fn();

function protocolContext(): AIbuddyProtocolAgentServerContext {
  return { notify } as unknown as AIbuddyProtocolAgentServerContext;
}

function catalogEntry(
  overrides: Partial<PluginReferenceCatalogEntry> = {},
): PluginReferenceCatalogEntry {
  return {
    pluginId: STABLE_ID,
    name: "document-skills",
    marketplace: "zcode-plugins-official",
    enabled: true,
    conflictingPluginIds: [],
    skillQualifiedNames: ["document-skills:pdf"],
    mcpServerNames: [],
    subagentNames: [],
    rootPath: "/plugins/document-skills",
    ...overrides,
  };
}

function overviewCandidate(overrides: Record<string, unknown> = {}) {
  return {
    id: STABLE_ID,
    name: "document-skills",
    marketplace: "zcode-plugins-official",
    installed: false,
    listing: { displayName: "Document skills" },
    ...overrides,
  };
}

describe("plugins/resolveSuggestedReference protocol", () => {
  let entries: PluginReferenceCatalogEntry[];

  beforeEach(() => {
    entries = [];
    mocks.buildPluginReferenceCatalog.mockReset();
    mocks.buildPluginReferenceCatalog.mockImplementation(() => ({ plugins: entries }));
    mocks.resolveAIbuddyPlugins.mockReset();
    mocks.resolveAIbuddyPlugins.mockReturnValue({ diagnostics: [], plugins: [] });
    mocks.updateAIbuddyPluginMarketplace.mockReset();
    mocks.updateAIbuddyPluginMarketplace.mockResolvedValue({ diagnostics: [], marketplaces: [] });
    mocks.getAIbuddyPluginsOverview.mockReset();
    mocks.getAIbuddyPluginsOverview.mockReturnValue({
      availablePlugins: [],
      diagnostics: [],
      installedPlugins: [],
      marketplaces: [],
      restorableBuiltins: [],
    });
    notify.mockReset();
  });

  it("registers a strict request/result contract with operation and delivery boundaries", () => {
    expect(aibuddyPluginOperationStateSchema.parse("cancelling")).toBe("cancelling");
    expect(aibuddyPluginOperationStateSchema.parse("cancelled")).toBe("cancelled");
    expect(
      aibuddyPluginOperationProgressNotificationSchema.parse({
        operationId: "suggested-1",
        state: "refreshing",
      }),
    ).toEqual({ operationId: "suggested-1", state: "refreshing" });
    expect(() =>
      aibuddyPluginOperationProgressNotificationSchema.parse({
        operationId: "suggested-1",
        state: "refreshing",
        unexpected: true,
      }),
    ).toThrow();
    expect(
      aibuddyPluginsResolveSuggestedReferenceParamsSchema.parse({
        workspace: WORKSPACE,
        stableId: STABLE_ID,
        operationId: "suggested-1",
        clientMode: "web-remote-replayable",
        deliveryKind: "web-remote-replayable",
      }),
    ).toEqual({
      workspace: WORKSPACE,
      stableId: STABLE_ID,
      operationId: "suggested-1",
      clientMode: "web-remote-replayable",
      deliveryKind: "web-remote-replayable",
    });
    expect(() =>
      aibuddyPluginsResolveSuggestedReferenceParamsSchema.parse({
        workspace: WORKSPACE,
        stableId: STABLE_ID,
        operationId: "suggested-missing-client-mode",
        deliveryKind: "desktop-continuous",
      }),
    ).toThrow();
    expect(() =>
      aibuddyPluginsResolveSuggestedReferenceParamsSchema.parse({
        workspace: WORKSPACE,
        stableId: STABLE_ID,
        clientMode: "desktop-continuous",
        deliveryKind: "desktop-continuous",
      }),
    ).toThrow();
    expect(() =>
      aibuddyPluginsResolveSuggestedReferenceParamsSchema.parse({
        workspace: WORKSPACE,
        stableId: STABLE_ID,
        unexpected: true,
      }),
    ).toThrow();
    expect(() =>
      aibuddyPluginsResolveSuggestedReferenceResultSchema.parse({
        stableId: STABLE_ID,
        status: "missing",
        diagnostics: [],
      }),
    ).toThrow(/trusted install identity/);
    expect(
      aibuddyPluginsResolveSuggestedReferenceResultSchema.parse({
        stableId: STABLE_ID,
        status: "ready",
        marketplace: "zcode-plugins-official",
        pluginName: "document-skills",
        sourceTrust: "official",
        icon: "https://cdn.example/plugin.svg",
        diagnostics: [],
      }).icon,
    ).toBe("https://cdn.example/plugin.svg");
  });

  it("rejects non-official stable IDs without refreshing any marketplace", async () => {
    const result = await resolveSuggestedPluginReference(protocolContext(), {
      workspace: WORKSPACE,
      stableId: "document-skills@personal",
      ...DESKTOP_BOUNDARY,
    });

    expect(result.status).toBe("unavailable");
    expect(result.diagnostics[0]?.code).toBe("plugin_suggested_reference_untrusted_source");
    expect(mocks.updateAIbuddyPluginMarketplace).not.toHaveBeenCalled();
    expect(() => aibuddyPluginsResolveSuggestedReferenceResultSchema.parse(result)).not.toThrow();
  });

  it.each([
    ["ready", true],
    ["disabled", false],
  ] as const)(
    "returns %s for an installed official plugin without refreshing",
    async (status, enabled) => {
      entries = [catalogEntry({ enabled })];
      mocks.getAIbuddyPluginsOverview.mockReturnValue({
        availablePlugins: [
          overviewCandidate({
            installed: true,
            listing: { icon: "https://cdn.example/document-skills.svg" },
          }),
        ],
        diagnostics: [],
        installedPlugins: [],
        marketplaces: [],
        restorableBuiltins: [],
      });

      const result = await resolveSuggestedPluginReference(protocolContext(), {
        workspace: WORKSPACE,
        stableId: STABLE_ID,
        ...DESKTOP_BOUNDARY,
      });

      expect(result).toMatchObject({
        stableId: STABLE_ID,
        status,
        marketplace: "zcode-plugins-official",
        pluginName: "document-skills",
        sourceTrust: "official",
        icon: "https://cdn.example/document-skills.svg",
      });
      expect(mocks.updateAIbuddyPluginMarketplace).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    },
  );

  it.each(["desktop-continuous", "web-remote-replayable"] as const)(
    "%s falls back immediately on a local miss, ignoring stale marketplace entries",
    async (mode) => {
      mocks.getAIbuddyPluginsOverview.mockResolvedValue({ availablePlugins: [overviewCandidate()] });
      const result = await resolveSuggestedPluginReference(protocolContext(), {
        workspace: WORKSPACE,
        stableId: STABLE_ID,
        operationId: "offline-missing",
        clientMode: mode,
        deliveryKind: mode,
      });
      expect(result.status).toBe("unavailable");
      expect(result.diagnostics[0]?.code).toBe("plugin_suggested_reference_not_installed");
      expect(mocks.resolveAIbuddyPlugins).toHaveBeenCalledTimes(1);
      expect(mocks.getAIbuddyPluginsOverview).not.toHaveBeenCalled();
      expect(mocks.updateAIbuddyPluginMarketplace).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    },
  );

  it("ignores a late local catalog after cancellation", async () => {
    const controller = new AbortController();
    entries = [catalogEntry({ enabled: true })];
    mocks.resolveAIbuddyPlugins.mockImplementationOnce(async () => {
      controller.abort();
      return { plugins: [] };
    });
    const result = await resolveSuggestedPluginReference(
      protocolContext(),
      { workspace: WORKSPACE, stableId: STABLE_ID, ...DESKTOP_BOUNDARY },
      controller.signal,
    );
    expect(result.status).toBe("unavailable");
    expect(result.diagnostics[0]?.code).toBe("plugin_operation_cancelled");
    expect(mocks.getAIbuddyPluginsOverview).not.toHaveBeenCalled();
    expect(mocks.updateAIbuddyPluginMarketplace).not.toHaveBeenCalled();
  });
});
