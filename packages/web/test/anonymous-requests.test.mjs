import assert from "node:assert/strict";
import test from "node:test";
import { resolveWebCommunityUrl, resolveWebHelpConfig } from "../src/communityUrl.ts";
import { ConversationSharePreviewClient } from "../src/share/conversationSharePreviewClient.ts";

test("Web 帮助只读取随包配置，离线支持中英地址和旧会话", async (t) => {
  const reads = [];
  const requests = [];
  const localStorage = {
    getItem(key) {
      reads.push(key);
      return key === "zcodejwttoken" ? "old-jwt" : null;
    },
  };
  const previousWindow = globalThis.window;
  globalThis.window = { localStorage };
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });

  const english = "https://docs.example.internal/community";
  const localConfig = {
    community_urls: { "en-US": english, "zh-CN": "https://docs.example.internal/zh" },
    feedback_url: "https://docs.example.internal/feedback",
  };
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    requests.push(input);
    throw new Error("unexpected network");
  };
  t.after(() => {
    globalThis.fetch = previousFetch;
  });
  const options = { localConfig };
  assert.equal(await resolveWebCommunityUrl("es-ES", options), english);
  assert.equal(await resolveWebCommunityUrl("zh-CN", options), localConfig.community_urls["zh-CN"]);
  assert.equal((await resolveWebHelpConfig(options)).feedback_url, localConfig.feedback_url);
  assert.equal(
    await resolveWebCommunityUrl("zh-CN", {
      localConfig: { community_urls: { "en-US": english } },
    }),
    undefined,
  );
  assert.equal(await resolveWebCommunityUrl("en-US"), undefined);
  assert.equal((await resolveWebHelpConfig()).feedback_url, undefined);
  assert.deepEqual(reads, []);
  assert.deepEqual(requests, []);
});

test("旧调用者附带的产品令牌也不能进入匿名分享预览", async () => {
  const requests = [];
  const client = new ConversationSharePreviewClient({
    baseUrl: "https://example.org/api/v1",
    diagnostics: { info() {}, warn() {} },
    fetchImpl: async (_input, init) => {
      requests.push(init);
      return new Response(null, { status: 401 });
    },
  });
  await assert.rejects(client.getPreview("private-link", "stale-token"), { status: 401 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].credentials, "omit");
  assert.equal(new Headers(requests[0].headers).has("authorization"), false);
});
