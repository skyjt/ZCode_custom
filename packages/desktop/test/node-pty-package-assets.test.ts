import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  resolvePackagedNodePtyPrebuildPath,
  stageLinuxNodePtyBinding,
  resolveSourceNodePtyPrebuildPath,
} from "../scripts/node-pty-package-assets.mjs";

describe("node-pty package assets", () => {
  it.each(["linux-x64", "linux-arm64"])(
    "stages the Unix adapter from the same %s package as the native binary",
    async (key) => {
      const root = await mkdtemp(resolve(tmpdir(), "aibuddy-pty-"));
      try {
        const lib = resolve(root, "node_modules/node-pty/lib");
        await mkdir(lib, { recursive: true });
        const entry = createRequire(import.meta.url).resolve(`@lydell/node-pty-${key}`);
        const source = await readFile(resolve(dirname(entry), "unixTerminal.js"), "utf8");
        expect(await stageLinuxNodePtyBinding(root, key)).toBe(true);
        expect(await readFile(resolve(lib, "unixTerminal.js"), "utf8")).toBe(source);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );
  it.each(["darwin-arm64", "darwin-x64", "win32-x64"])(
    "leaves the official %s adapter untouched",
    async (key) => {
      expect(await stageLinuxNodePtyBinding("/not-a-staging-tree", key)).toBe(false);
    },
  );

  it("resolves the unpacked node-pty prebuild path used by packaged Windows apps", () => {
    const resolvedPath = resolvePackagedNodePtyPrebuildPath({
      resourcesDir: "C:/Program Files/AIbuddy/resources",
      platformKey: "win32-x64",
    }).replaceAll("\\", "/");

    expect(resolvedPath).toContain("/resources/");
    expect(resolvedPath).toMatch(
      /app\.asar\.unpacked\/node_modules\/node-pty\/prebuilds\/win32-x64\/pty\.node$/,
    );
  });

  it("resolves linux source prebuilds through package exports compatible entrypoints", () => {
    for (const platformKey of ["linux-x64", "linux-arm64"]) {
      const resolvedPath = resolveSourceNodePtyPrebuildPath({
        sourcePackageName: `@lydell/node-pty-${platformKey}`,
        platformKey,
      }).replaceAll("\\", "/");

      expect(resolvedPath).toMatch(
        new RegExp(`@lydell/node-pty-${platformKey}/prebuilds/${platformKey}/pty\\.node$`),
      );
    }
  });

  it("resolves the unpacked node-pty prebuild path used by packaged Linux apps", () => {
    const resolvedPath = resolvePackagedNodePtyPrebuildPath({
      resourcesDir: "/opt/AIbuddy/resources",
      platformKey: "linux-x64",
    }).replaceAll("\\", "/");

    expect(resolvedPath).toContain("/opt/AIbuddy/resources/");
    expect(resolvedPath).toMatch(
      /app\.asar\.unpacked\/node_modules\/node-pty\/prebuilds\/linux-x64\/pty\.node$/,
    );
  });
});
