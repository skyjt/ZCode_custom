import { describe, expect, it, vi } from "vitest";
import type { SharedAIbuddyCredentialStore } from "@aibuddy/adapters/auth";
import {
  configureCodingPlanApiKey,
  hasConfiguredStandaloneCodingPlan,
  loginAIbuddyCli,
  loginBigmodelCodingPlan,
  logoutAIbuddyCli,
} from "../src/auth-login.js";

describe("AIbuddy CLI API-only credentials", () => {
  for (const providerId of ["zai", "bigmodel"] as const) {
    it(`rejects ${providerId} login without opening a browser, polling or accessing credentials`, async () => {
      const unexpected = vi.fn(async (): Promise<never> => {
        throw new Error("unexpected product access");
      });
      const filePath = "unused-fixture.json";
      const credentialStore = new Proxy(
        { filePath },
        {
          get(target, key) {
            return key === "filePath" ? target.filePath : unexpected;
          },
        },
      ) as SharedAIbuddyCredentialStore;
      const options = {
        providerId,
        credentialStore,
        httpClient: { request: unexpected },
        onAuthorizeUrl: unexpected,
        openBrowser: unexpected,
        onPollStatus: unexpected,
      };
      await expect(hasConfiguredStandaloneCodingPlan(options)).resolves.toBe(false);
      await expect(loginAIbuddyCli(options)).rejects.toMatchObject({ code: "auth_failed" });
      if (providerId === "bigmodel")
        await expect(loginBigmodelCodingPlan(options)).rejects.toThrow(/API/);
      await expect(
        configureCodingPlanApiKey({ ...options, apiKey: "fixture-only" }),
      ).rejects.toThrow(/API/);
      await expect(logoutAIbuddyCli(options)).resolves.toEqual({ credentialsPath: filePath });
      expect(unexpected).not.toHaveBeenCalled();
    });
  }
});
