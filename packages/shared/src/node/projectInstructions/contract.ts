import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { atomicWritePrivateTextFile, withFileLock } from "../privateFilePersistence.js";
import { PROJECT_INSTRUCTIONS_LIMIT } from "../../userInstructions.js";

const MAX_BYTES = PROJECT_INSTRUCTIONS_LIMIT * 4;
const SENSITIVE =
  /密码|口令|密钥|令牌|凭证|private key|api[ _-]?key|secret|passw(?:or)?d|bearer|authorization|cookie|(?:access|refresh)[ _-]?token|token\s*[=:：]|sk-[a-z\d_-]{10,}/iu;

function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function projectFile(workspacePath: string, home: string): string {
  if (
    typeof workspacePath !== "string" ||
    !isAbsolute(workspacePath) ||
    workspacePath.includes("\0")
  ) {
    throw new Error("Expected a local project path");
  }
  const path = resolve(workspacePath);
  const key = process.platform === "win32" ? path.toLowerCase() : path;
  return join(home, ".aibuddy", "project-instructions", digest(key) + ".md");
}

function valid(content: string): boolean {
  return (
    typeof content === "string" &&
    content.length <= PROJECT_INSTRUCTIONS_LIMIT &&
    !content.includes("\0") &&
    !SENSITIVE.test(content)
  );
}

async function checkDirectory(dir: string) {
  const stat = await lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new Error("Invalid project instructions directory");
}

async function readContent(file: string): Promise<string> {
  try {
    await checkDirectory(dirname(file));
    const before = await lstat(file);
    if (!before.isFile() || before.nlink !== 1 || before.size > MAX_BYTES) {
      throw new Error("Invalid project instructions file");
    }
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const current = await handle.stat();
      if (
        !current.isFile() ||
        current.nlink !== 1 ||
        before.dev !== current.dev ||
        before.ino !== current.ino
      ) {
        throw new Error("Project instructions changed while reading");
      }
      const buffer = Buffer.alloc(MAX_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const read = await handle.read(buffer, length, buffer.length - length, length);
        if (!read.bytesRead) break;
        length += read.bytesRead;
      }
      const content = buffer.toString("utf8", 0, length);
      if (length !== current.size || !valid(content))
        throw new Error("Invalid project instructions");
      return content;
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return "";
    throw error;
  }
}

export async function readProjectInstructions(workspacePath: string, home = homedir()) {
  const filePath = projectFile(workspacePath, home);
  const content = await readContent(filePath);
  return { filePath, content, version: digest(content) };
}

/** 与其他用户指令使用相同的只读文件元数据，不把写入版本附加到模型上下文。 */
export async function readProjectInstructionSource(workspacePath: string, home: string) {
  const { filePath, content } = await readProjectInstructions(workspacePath, home);
  const size = Buffer.byteLength(content);
  return {
    filePath,
    fileName: basename(filePath),
    content,
    bytesRead: size,
    sizeBytes: size,
    truncated: false,
  };
}

export async function saveProjectInstructions(
  input: { workspacePath: string; version: string; content: string },
  home = homedir(),
): Promise<{ status: "saved"; version: string } | { status: "stale" | "invalid" }> {
  if (!valid(input.content)) return { status: "invalid" };
  const file = projectFile(input.workspacePath, home);
  const dir = dirname(file);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await checkDirectory(dir);
  return withFileLock(file, async () => {
    const previous = await readContent(file);
    if (digest(previous) !== input.version) return { status: "stale" };
    const content = input.content.trim();
    if (content) await atomicWritePrivateTextFile(file, content);
    else if (previous) await unlink(file);
    return { status: "saved", version: digest(content) };
  });
}
