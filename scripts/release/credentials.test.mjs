import assert from "node:assert/strict";
import test from "node:test";
import { isRetiredProductCredentialKey } from "@aibuddy/shared";
import { migrateCredentialRecord } from "@aibuddy/shared/credential-security";

test("upgrading an API profile leaves retired product credentials untouched", async () => {
  const old = {
    "oauth:zai_cn:access_token": "legacy",
    "oauth:linked_bigmodel": "current",
    "oauth:session_revision": "legacy",
    "oauth:zai:refresh_token": "current",
    "oauth:bigmodel:access_token": "legacy",
    zcodejwttoken: "current",
    aibuddyjwttoken: "legacy",
  };
  for (const key of Object.keys(old)) assert.equal(isRetiredProductCredentialKey(key), true, key);
  const cipher = {
    needsMigration: (value) => value !== "current",
    decrypt: async (value) => {
      assert.equal(value, "api-key");
      return "api";
    },
    encrypt: async (value) => `updated-${value}`,
  };
  assert.equal(await migrateCredentialRecord(old, cipher), null);
  const mixed = { ...old, "api:example": "api-key" };
  assert.deepEqual(await migrateCredentialRecord(mixed, cipher), {
    ...old,
    "api:example": "updated-api",
  });
  assert.equal(mixed["api:example"], "api-key");
});
