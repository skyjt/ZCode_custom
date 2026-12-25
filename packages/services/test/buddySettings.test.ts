import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import {
  appSettingsPatchSchema,
  aibuddySessionRuntimePreferencesResultSchema,
  buildBuddyRetrievalRequest,
} from "@aibuddy/shared";
import { createProviderSettingsService } from "../src/model-provider/providerFacadeServices.js";

const embedding = { providerId: "lan", modelId: "vectors" };
const buddyRetrieval = {
  embedding,
  rerank: { ...embedding, modelId: "rank" },
  hindsight: { providerId: "lan", bankId: "work" },
};
test("Buddy settings accept references only and support clearing the chat override", () => {
  const patch = { buddyRetrieval, buddyPermissionMode: "edit", buddyModel: null };
  assert.deepEqual(appSettingsPatchSchema.parse(patch), patch);
  assert.equal(appSettingsPatchSchema.safeParse({ buddyPermissionMode: "auto" }).success, false);
  for (const invalid of [
    { embedding: { ...embedding, apiKey: "bad" } },
    { hindsight: { providerId: "lan", bankId: ".." } },
    { rerank: { ...embedding, modelId: " " } },
  ]) {
    assert.equal(appSettingsPatchSchema.safeParse({ buddyRetrieval: invalid }).success, false);
  }
  const prefs = { nativeSearchEnhancementsEnabled: true, memoryEnabled: true, buddyRetrieval };
  assert.deepEqual(
    aibuddySessionRuntimePreferencesResultSchema.parse(prefs).buddyRetrieval,
    buddyRetrieval,
  );
});
test("retrieval paths keep the configured base and Hindsight version, reject unsafe paths", () => {
  const endpoint = { baseUrl: "http://localhost/api/v1/" };
  for (const [kind, path] of [
    ["embedding", "embeddings"],
    ["rerank", "rerank"],
    ["hindsight", "default/banks/work/memories/recall"],
  ] as const) {
    const { url, init } = buildBuddyRetrievalRequest(kind, endpoint, "work", "test", ["sample"]);
    assert.equal(url, "http://localhost/api/v1/" + path);
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).has("authorization"), false);
  }
  for (const baseUrl of ["file:///tmp", "https://user@localhost", "http://localhost/?x=1"]) {
    assert.throws(() => buildBuddyRetrievalRequest("embedding", { baseUrl }, "work", "test", []));
  }
});
test("provider probe verifies response shape with fixed samples, no chat model or API key required", async (t) => {
  const seen: string[] = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const payload = JSON.parse(text);
    seen.push(req.url!);
    if (payload.model === "invalid") return res.end("{}");
    if (payload.model === "redirect") {
      res.writeHead(302, { Location: "/unexpected" });
      return res.end();
    }
    res.end(
      JSON.stringify(
        payload.input
          ? {
              data: payload.input.map((_: unknown, index: number) => ({
                index,
                embedding: [1, 2],
              })),
            }
          : payload.documents
            ? { results: [{ index: 0, relevance_score: 1 }] }
            : { results: [] },
      ),
    );
  });
  server.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  const provider = {
    providerId: "lan",
    enabled: true,
    effectiveConfig: {
      access: { type: "api-key" },
      api: { baseUrl: "http://127.0.0.1:" + addr.port },
    },
  };
  const service = createProviderSettingsService({
    waitForProviderOperations: async () => {},
    getView: () => ({ providers: [provider] }),
  } as unknown as Parameters<typeof createProviderSettingsService>[0]);
  for (const kind of ["embedding", "rerank", "hindsight"] as const) {
    assert.equal(
      await service.testBuddyRetrieval({ kind, providerId: "lan", targetId: "work" }),
      "ok",
    );
  }
  for (const targetId of ["invalid", "redirect"]) {
    assert.notEqual(
      await service.testBuddyRetrieval({ kind: "embedding", providerId: "lan", targetId }),
      "ok",
    );
  }
  provider.enabled = false;
  assert.equal(
    await service.testBuddyRetrieval({ kind: "embedding", providerId: "lan", targetId: "work" }),
    "unavailable",
  );
  assert.deepEqual(seen, [
    "/embeddings",
    "/rerank",
    "/v1/default/banks/work/memories/recall",
    "/embeddings",
    "/embeddings",
  ]);
});
test("only the local Buddy directory and its exact session may read the dedicated settings", async () => {
  const { buddyMainId, isLocalBuddyMain } =
    await import("../src/aibuddy-agent/aibuddyTaskServiceAdapter.js");
  const root = "/sample/buddy";
  const id = buddyMainId(root);
  assert(isLocalBuddyMain(root, { workspacePath: root }, id));
  assert(!isLocalBuddyMain(undefined, { workspacePath: root }, id));
  assert(!isLocalBuddyMain(root, { workspacePath: root }, buddyMainId("/another")));
  assert(!isLocalBuddyMain(root, { workspacePath: "/another" }, id));
  assert(!isLocalBuddyMain(root, { workspacePath: root, remoteSessionId: "remote" }, id));
  assert(!isLocalBuddyMain(root, { workspacePath: root, workspaceIdentity: "other" }, id));
});
