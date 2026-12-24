import assert from "node:assert/strict";
import test from "node:test";
import { resolveWebCommunityUrl } from "../src/communityUrl.ts";
import { ConversationSharePreviewClient } from "../src/share/conversationSharePreviewClient.ts";

test("Web 帮助入口不读取旧产品会话，匿名获取多语言社区地址", async (t) => {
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

  const english = "https://example.org/community";
  const url = await resolveWebCommunityUrl("es-ES", {
    endpointOrigin: "https://example.org",
    fetchImpl: async (input, init) => {
      requests.push({ url: new URL(input), init });
      return Response.json({
        code: 0,
        data: { configs: { feedbackUrl: { community_urls: { "en-US": english } } } },
      });
    },
  });
  assert.equal(url, english);
  assert.deepEqual(reads, []);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url.pathname, "/api/v1/client/configs");
  assert.equal(requests[0].init.credentials, "omit");
  assert.equal(new Headers(requests[0].init.headers).has("authorization"), false);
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
