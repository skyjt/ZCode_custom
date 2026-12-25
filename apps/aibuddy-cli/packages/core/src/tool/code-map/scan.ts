import { isAbsolute, join, relative, sep } from "node:path";
import {
  CoreErrorType,
  createCoreError,
  isFileSystemPortError,
  type FileSystemListDirectoryEntry,
  type TraceContext,
} from "@aibuddy/contracts";
import { resolveWorkspacePath } from "../path-policy.js";
import type { ToolExecutionContext } from "../types.js";
import type { Query, Result } from "./schema.js";
import { collectSymbols } from "./symbols.js";

const MAX_FILES = 512;
const MAX_DIRECTORIES = 256;
const MAX_SOURCE_BYTES = 384 * 1024;
const MAX_SCAN_BYTES = 12 * 1024 * 1024;
const SOURCE = /\.(?:[cm]?[jt]sx?|vue|svelte|pyi?|java|[ch](?:pp|xx)?|cc|cs|go|rs|kt|kts)$/iu;
const EXCLUDED =
  /^(?:node_modules|vendor|build|dist|target|out|coverage|__pycache__|venv|bower_components)$/iu;
const OMIT_FILE = /\.(?:min|bundle|generated)\.[^.]+$/iu;
const skippable = new Set([
  "permission_denied",
  "not_found",
  "not_file",
  "too_large",
  "unsupported",
]);

function included(entry: FileSystemListDirectoryEntry): boolean {
  const { name, kind } = entry;
  if (name.startsWith(".") || name.includes(sep) || /[\r\n]/u.test(name)) return false;
  if (kind === "directory") return !EXCLUDED.test(name);
  return kind === "file" && SOURCE.test(name) && !OMIT_FILE.test(name);
}

function invalidPath(): never {
  throw createCoreError(
    CoreErrorType.ToolExecutionFailed,
    "Choose an existing project source file or directory. Hidden entries, links, build and dependency folders are excluded.",
    { recoverable: true },
  );
}

function cancelled(): never {
  throw createCoreError(CoreErrorType.ToolCancelled, "CodeMap search cancelled.", {
    recoverable: true,
  });
}

export async function scanCode(query: Query, context: ToolExecutionContext): Promise<Result> {
  const { fileSystemPort: fs, workspaceRoot, workingDirectory, abortSignal: signal } = context;
  if (!fs)
    throw createCoreError(
      CoreErrorType.ConfigurationError,
      "FileSystemPort unavailable for CodeMap",
      { recoverable: false },
    );
  const target = resolveWorkspacePath({
    inputPath: query.path ?? ".",
    workingDirectory,
    workspaceRoot,
    operation: "read",
  });
  const scope = relative(workspaceRoot, target);
  if (isAbsolute(scope) || scope === ".." || scope.startsWith(".." + sep)) invalidPath();
  const result: Result = {
    scope: scope.split(sep).join("/") || ".",
    partial: false,
    scannedFiles: 0,
    skippedFiles: 0,
    matches: [],
  };
  const trace =
    context.traceContext ??
    ({
      traceId: context.traceId,
      spanId: context.spanId,
      parentSpanId: context.parentSpanId,
      sessionId: context.sessionId,
      turnId: context.turnId,
    } as TraceContext);
  const rows = collectSymbols(query, result);
  let directories = 0;
  let visitedFiles = 0;
  let bytes = 0;
  const list = async (path: string) => {
    if (signal.aborted) cancelled();
    const { entries } = await fs.listDirectory({ path, trace }, { signal });
    if (signal.aborted) cancelled();
    return entries;
  };
  const scan = async (path: string) => {
    if (signal.aborted) cancelled();
    visitedFiles++;
    const maxBytes = Math.min(MAX_SOURCE_BYTES, MAX_SCAN_BYTES - bytes);
    const file = await fs.readTextFile({ path, maxBytes, trace }, { signal });
    if (signal.aborted) cancelled();
    bytes += file.bytesRead;
    if (file.truncated || file.content.includes("\0")) {
      result.skippedFiles++;
      result.partial = true;
      return;
    }
    result.scannedFiles++;
    return rows.add(relative(workspaceRoot, path).split(sep).join("/"), file.content);
  };

  // stat 会跟随路径里的链接。显式路径也逐级检查目录项，和递归查询使用同一准入规则。
  try {
    let current = workspaceRoot;
    let kind: FileSystemListDirectoryEntry["kind"] = "directory";
    for (const segment of scope ? scope.split(sep) : []) {
      if (kind !== "directory" || ++directories > MAX_DIRECTORIES) invalidPath();
      const entry = (await list(current)).find((e) => e.name === segment);
      if (!entry || !included(entry)) invalidPath();
      current = join(current, entry.name);
      kind = entry.kind;
    }
    if (kind === "file") {
      await scan(current);
    } else {
      const queue = [current];
      search: while (queue.length) {
        if (++directories > MAX_DIRECTORIES) {
          result.partial = true;
          break;
        }
        const dir = queue.shift()!;
        let entries;
        try {
          entries = await list(dir);
        } catch (error) {
          if (dir === current || !isFileSystemPortError(error) || !skippable.has(error.code))
            throw error;
          result.partial = true;
          continue;
        }
        for (const entry of entries) {
          if (!included(entry)) continue;
          const child = join(dir, entry.name);
          if (entry.kind === "directory") {
            if (queue.length + directories >= MAX_DIRECTORIES) result.partial = true;
            else queue.push(child);
            continue;
          }
          if (visitedFiles >= MAX_FILES || bytes >= MAX_SCAN_BYTES) {
            result.partial = true;
            break search;
          }
          try {
            if (await scan(child)) break search;
          } catch (error) {
            if (!isFileSystemPortError(error) || !skippable.has(error.code)) throw error;
            result.skippedFiles++;
            result.partial = true;
          }
        }
      }
    }
  } catch (error) {
    if (signal.aborted || (isFileSystemPortError(error) && error.code === "cancelled")) cancelled();
    throw error;
  }
  if (signal.aborted) cancelled();
  rows.finish();
  return result;
}
