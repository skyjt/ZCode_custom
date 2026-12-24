import { describe, expect, it } from "vitest";
import { resolveDefaultEmbeddedSearchBackend } from "../src/app/embedded-search-backend.js";

describe("resolveDefaultEmbeddedSearchBackend", () => {
  it("uses bundled bfs, ugrep, and ripgrep paths by default", () => {
    expect(
      resolveDefaultEmbeddedSearchBackend({
        env: {
          AIBUDDY_BFS_BINARY: "/opt/aibuddy/tools/bfs/bfs",
          AIBUDDY_RG_BINARY: "/opt/aibuddy/tools/ripgrep/rg",
          AIBUDDY_UGREP_BINARY: "/opt/aibuddy/tools/ugrep/ugrep",
        },
      }),
    ).toEqual({
      kind: "native-binaries",
      findCommand: "/opt/aibuddy/tools/bfs/bfs",
      grepCommand: "/opt/aibuddy/tools/ugrep/ugrep",
      rgCommand: "/opt/aibuddy/tools/ripgrep/rg",
    });
  });

  it("falls back to bfs, ugrep, and rg command names when bundled paths are unavailable", () => {
    expect(resolveDefaultEmbeddedSearchBackend({ env: {} })).toEqual({
      kind: "native-binaries",
      findCommand: "bfs",
      grepCommand: "ugrep",
      rgCommand: "rg",
    });
  });

  it("preserves the explicit internal CLI compatibility override", () => {
    expect(
      resolveDefaultEmbeddedSearchBackend({
        env: { AIBUDDY_EMBEDDED_SEARCH_COMMAND: "/tmp/aibuddy-test" },
      }),
    ).toEqual({
      kind: "internal-cli",
      command: "/tmp/aibuddy-test",
      args: ["__internal-search"],
    });
  });
});
