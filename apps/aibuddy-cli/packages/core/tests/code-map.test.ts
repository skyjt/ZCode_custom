import { basename, dirname, join, resolve, sep } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createFileSystemError, type FileSystemPort } from "@aibuddy/contracts";
import { codeMapToolEntry as tool } from "../src/tool/code-map/contract.js";
import { createToolRegistry } from "../src/tool/registry.js";
import { registerBuiltInTools } from "../src/tool/handlers/index.js";
import { PermissionService } from "../src/permission/service.js";
import type { ToolExecutionContext } from "../src/tool/types.js";
import { MemoryFileSystem } from "./memory-test-utils.js";

const root = resolve("test-project");
function fixture(files: Record<string, string>, links: string[] = []) {
  const fs = new MemoryFileSystem(
    Object.fromEntries(Object.entries(files).map(([file, text]) => [join(root, file), text])),
  );
  const listDirectory: FileSystemPort["listDirectory"] = vi.fn(
    async ({ path }: { path: string }) => {
      const names = new Set(
        Object.keys(fs.files)
          .filter((f) => f.startsWith(path + sep))
          .map((f) => f.slice(path.length + 1).split(sep)[0]),
      );
      const entries = [...names].map((name) => {
        const child = join(path, name);
        const kind = child in fs.files ? ("file" as const) : ("directory" as const);
        return { name, kind, path: child };
      });
      const symlinks = links
        .map((p) => join(root, p))
        .filter((p) => dirname(p) === path)
        .map((p) => ({ name: basename(p), path: p, kind: "symlink" as const }));
      return {
        path,
        entries: [...entries, ...symlinks],
        numEntries: entries.length + symlinks.length,
        durationMs: 0,
      };
    },
  );
  const readTextFile = vi.fn(fs.readTextFile.bind(fs));
  const controller = new AbortController();
  const context: ToolExecutionContext = {
    abortSignal: controller.signal,
    traceId: "trace_test",
    turnId: "turn_test",
    sessionId: "sess_test",
    toolCallId: "code",
    workingDirectory: root,
    workspaceRoot: root,
    fileSystemPort: { listDirectory, readTextFile } as unknown as FileSystemPort,
  };
  async function run(input: unknown) {
    const output = await tool.handler(input, context);
    return String(tool.formatModelContent!(output));
  }
  return { run, fs, controller, readTextFile, context };
}

describe("CodeMap", () => {
  it.each([true, false])(
    "exposes read-only code search with embedded search %s",
    (embeddedSearchEnabled) => {
      const registry = createToolRegistry();
      registerBuiltInTools(registry, { embeddedSearchEnabled });
      const contract = registry.toContracts().find((t) => t.name === "CodeMap");
      expect(contract?.description).toContain("definition");
      expect(tool.metadata).toMatchObject({
        readOnly: true,
        needsApproval: false,
        sideEffectScope: "none",
      });
      expect(tool.runtimeInputSchema?.safeParse({ mode: "references" }).success).toBe(false);
      expect(
        tool.runtimeInputSchema?.safeParse({ mode: "definition", symbol: "foo.*" }).success,
      ).toBe(false);
    },
  );
  it.each(["Read", "Glob", "Grep", "CodeMap"])(
    "honors restrictions for %s even on a directory",
    (name) => {
      const registry = createToolRegistry();
      registerBuiltInTools(registry, { disallowedTools: [name + "(private/*)"] });
      expect(registry.has("CodeMap")).toBe(false);
      const service = new PermissionService();
      for (const behavior of ["deny", "ask"] as const) {
        expect(
          service.checkPermission(
            { toolName: "CodeMap", input: { path: "." }, riskLevel: "low", mode: "build" },
            tool.metadata,
            { version: 1, [behavior]: [{ toolName: name, ruleContent: "private/*" }] },
          ).decision,
        ).toBe(behavior);
      }
    },
  );
  it("reports declarations ahead of calls with Chinese identifier boundaries and comment masking", async () => {
    const { run, readTextFile, context } = fixture({
      "src/a.ts":
        "import { 汇总金额 } from './b';\n汇总金额();\n另外汇总金额();\n/*\n汇总金额();\n*/\nconst s = '汇总金额()';\n// 汇总金额();\nconsume(汇总金额);",
      "src/b.ts": "export function 汇总金额() {}\n",
      "other.js": "汇总金额();",
    });
    const input = { mode: "references", symbol: "汇总金额", path: "src" };
    const text = await run(input);
    expect(text).toContain("[definition] src/b.ts:1");
    expect(text).toContain("[import] src/a.ts:1");
    expect(text).toContain("[call] src/a.ts:2");
    expect(text).toContain("[reference] src/a.ts:9");
    expect(text.indexOf("[definition]")).toBeLessThan(text.indexOf("[call]"));
    expect(text).not.toMatch(/other.js|src\/a\.ts:[3-8]/);
    expect(await run({ ...input, mode: "definition" })).not.toContain("src/a.ts");
    expect(readTextFile).toHaveBeenCalledWith(
      expect.objectContaining({ trace: expect.objectContaining({ traceId: context.traceId }) }),
      expect.objectContaining({ signal: context.abortSignal }),
    );
  });
  it.each([
    ["ts", "export const calculate = (n: number) => n * 2;"],
    ["tsx", "export async function calculate<T>(data: T) {"],
    ["js", "  async calculate(x) {"],
    ["java", "public static int calculate(int n) {"],
    ["py", "    async def calculate(self, x):"],
    ["go", "func (s *Service) calculate(n int) int {"],
    ["kt", "fun calculate(n: Int): Int {"],
    ["cpp", "int calculate(int x) {"],
    ["rs", "pub fn calculate(n: usize) -> usize {"],
    ["cs", "private int calculate(int n) {"],
  ])("maps %s declaration without equating a call to a definition", async (ext, line) => {
    const { run } = fixture({ ["src/a." + ext]: line + "\n    return calculate(1);" });
    const text = await run({ mode: "definition", symbol: "calculate" });
    expect(text).toContain("[definition] src/a." + ext + ":1");
    expect(text).not.toContain("return calculate");
  });
  it("lists structure, reads fresh data and leaves write preconditions untouched", async () => {
    const { run, fs, context } = fixture({
      "src/entry.py": "from api import main\nclass Main:\n  def run(self):\n    main()",
    });
    const input = { mode: "outline", path: "src/entry.py" };
    context.readFileState = new Map();
    expect(await run(input)).toMatch(/\[import\].*entry\.py:1.*\n.*class Main.*\n.*def run/);
    fs.files[join(root, "src/entry.py")] = "class Next:\n  pass";
    expect(await run(input)).toContain("class Next");
    expect(context.readFileState.size).toBe(0);
  });
  it("skips links, hidden files, dependencies and build trees, and refuses explicit escapes", async () => {
    const { run, readTextFile } = fixture(
      {
        "src/code.ts": "export class Good {}",
        ".git/bad.js": "class Bad {}",
        "node_modules/bad.js": "class Bad {}",
        "dist/bad.js": "class Bad {}",
        ".env": "do not read",
      },
      ["link", "src/alias.ts"],
    );
    expect(await run({ mode: "outline" })).toContain("class Good");
    for (const path of [
      "../elsewhere",
      "node_modules/bad.js",
      ".git",
      "link/out.ts",
      "src/alias.ts",
      ".env",
    ]) {
      await expect(run({ mode: "outline", path })).rejects.toThrow();
    }
    expect(readTextFile).toHaveBeenCalledTimes(1);
  });
  it("caps output and notes incomplete coverage for large, unreadable or binary data", async () => {
    const { run, readTextFile } = fixture({
      "a.js": "a",
      "b.js": "\x00binary",
      "c.js": "x".repeat(450000),
      "d.js": Array.from({ length: 80 }, (_, i) => "function test" + i + "() {}").join("\n"),
    });
    readTextFile.mockRejectedValueOnce(
      createFileSystemError({ code: "permission_denied", message: "permission denied" }),
    );
    const text = await run({ mode: "outline" });
    expect(text).toMatch(/partial/i);
    expect(text.match(/\[definition\]/g)).toHaveLength(48);
    expect(text).not.toMatch(/binary|test79/);
  });
  it("bounds an unproductive search and reports partial results", async () => {
    const files = Object.fromEntries(
      Array.from({ length: 540 }, (_, i) => ["src/file" + i + ".js", "x();"]),
    );
    const { run, readTextFile } = fixture(files);
    expect(await run({ mode: "definition", symbol: "missing" })).toContain("Partial");
    expect(readTextFile).toHaveBeenCalledTimes(512);
  });

  it("distinguishes identifier prefixes from declarations and includes generator functions", async () => {
    const { run } = fixture({
      "test.ts": "functionality();\nfunction* stream() {}\nfunctionality();",
    });
    const text = await run({ mode: "outline" });
    expect(text).toContain("test.ts:2");
    expect(text).not.toContain("functionality");
  });

  it("does not return stale matches after cancellation", async () => {
    const { run, controller, readTextFile } = fixture({ "file.ts": "const answer=42;" });
    readTextFile.mockImplementationOnce(async () => {
      controller.abort();
      return {} as never;
    });
    await expect(run({ mode: "outline" })).rejects.toMatchObject({ type: "tool_cancelled" });
  });
});
