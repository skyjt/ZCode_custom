import { readFile, writeFile } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import { getE2EAppDataPaths } from "#e2e/helpers/desktop-app";
import { importLiveBigModelCredentials } from "#e2e/helpers/live-bigmodel-profile";

vi.mock("node:fs/promises", () => ({ readFile: vi.fn(), writeFile: vi.fn() }));
vi.mock("#e2e/helpers/desktop-app", () => ({ getE2EAppDataPaths: vi.fn() }));

it("rejects legacy OAuth imports before accessing either the local or isolated profile", async () => {
  vi.stubEnv("R3_LIVE_SOURCE_HOME", "/fixture/source");
  try {
    await expect(importLiveBigModelCredentials("E2E_LIVE_PROFILE")).rejects.toThrow(
      /E2E_LIVE_PROFILE.*仅支持 API 接入/,
    );
    expect(readFile).not.toHaveBeenCalled();
    expect(getE2EAppDataPaths).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});
