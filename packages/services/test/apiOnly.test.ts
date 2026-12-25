import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createOAuthService } from "../src/oauth/oauthService.js";
import { createCredentialService } from "../src/credential/credentialService.js";
import { getAppConfigDir, setDataBaseDir } from "../src/paths.js";

test("product login stays retired without reading old credentials", async () => {
  const credentials = {
    load: async () => {
      throw new Error("Product credentials must not be read");
    },
    save: async () => {
      throw new Error("Product credentials must not be written");
    },
    delete: async () => {
      throw new Error("Old credentials must not be deleted");
    },
  };
  const oauth = createOAuthService(credentials);
  assert.deepEqual(await oauth.getProviders(), []);
  assert.equal(await oauth.getActiveProvider(), null);
  const signedOut = { loginProvider: null, userId: null, sessionRevision: null, families: [] };
  assert.deepEqual(await oauth.getAccountAvailability(), signedOut);
  assert.deepEqual(await oauth.refreshAccountProfile(), signedOut);
  assert.equal(await oauth.getWebsiteSession(), null);
  const subscription = oauth.onDidChangeSession(() => assert.fail("Unexpected login event"));
  assert.deepEqual(await oauth.restoreCachedSessionState(), { status: "signed-out" });
  assert.equal(await oauth.restoreSession(), null);
  for (const provider of ["zai", "zai_cn", "bigmodel"]) {
    await assert.rejects(oauth.startOAuth(provider), /API/);
    await assert.rejects(oauth.startOAuthWithPolling(provider), /API/);
  }
  assert.equal(await oauth.handleCallback("aibuddy://auth/callback?code=obsolete"), null);
  assert.equal(await oauth.pollPendingOAuth(), null);
  await oauth.logoutAll();
  subscription.dispose();
});

test("retired product credentials cannot be restored while API and SSH credentials survive", async () => {
  const home = await mkdtemp(join(tmpdir(), "aibuddy-api-only-"));
  setDataBaseDir(home);
  try {
    const file = join(getAppConfigDir(), "credentials.json");
    await mkdir(getAppConfigDir(), { recursive: true });
    const old = {
      "oauth:active_provider": "zai_cn",
      "oauth:login_attribution": "obsolete",
      "oauth:zai_cn:user_info": JSON.stringify({ user_id: "obsolete-user" }),
      "oauth:zai:access_token": "obsolete",
      "oauth:zai_cn:access_token": "obsolete",
      "oauth:linked_bigmodel": "obsolete",
      "oauth:session_revision": "obsolete",
      zcodejwttoken: "obsolete",
    };
    await writeFile(file, JSON.stringify(old));
    const credentials = createCredentialService({
      cipherProvider: {
        encrypt: (value) => value,
        decrypt: (value) => {
          assert.notEqual(value, "obsolete", "legacy product credentials must remain opaque");
          return value;
        },
        needsMigration: (value) => value === "obsolete",
      },
    });
    for (const key of Object.keys(old)) {
      assert.equal(await credentials.load(key), null);
      await assert.rejects(credentials.save(key, "replacement"), /API/);
    }
    assert.deepEqual(
      await credentials.loadMany(Object.keys(old)),
      Object.fromEntries(Object.keys(old).map((key) => [key, null])),
    );
    const {
      createTelemetryUserIdLoader,
      createTelemetryAuthorizationLoader,
      createTelemetryMarketingParamsLoader,
    } = await import("../src/node.js");
    assert.equal(await createTelemetryUserIdLoader(credentials)(), "");
    assert.equal(await createTelemetryAuthorizationLoader(credentials)("obsolete-user"), null);
    assert.equal(await createTelemetryMarketingParamsLoader(credentials)(), null);
    const productKey = "oauth:zai_cn:access_token";
    await credentials.delete(productKey);
    await credentials.deleteIfEquals(productKey, "obsolete");
    assert.equal(await credentials.recoverUnreadable(productKey, () => {}), null);
    assert.equal(await credentials.deleteUnreadable([productKey]), false);
    await assert.rejects(credentials.saveIfAbsent(productKey, "replacement"), /API/);
    await assert.rejects(
      credentials.updateMany({
        "api:partial": "never-saved",
        [productKey]: null,
      }),
      /API/,
    );
    assert.equal(await credentials.load("api:partial"), null);
    for (const key of ["ssh:example", "mcp:oauth:example", "api:example"]) {
      await credentials.save(key, "test-only");
      assert.equal(await credentials.load(key), "test-only");
    }
    const stored = JSON.parse(await readFile(file, "utf8"));
    for (const [key, value] of Object.entries(old)) assert.equal(stored[key], value);
  } finally {
    setDataBaseDir(null);
    await rm(home, { recursive: true, force: true });
  }
});

test("CLI credential readers and writes cannot revive product login", async () => {
  const { createSharedAIbuddyCredentialStore, loadSharedAIbuddyCredential } =
    await import("../../../apps/aibuddy-cli/packages/adapters/src/auth/shared-credentials.js");
  const home = await mkdtemp(join(tmpdir(), "aibuddy-cli-api-only-"));
  const filePath = join(home, "credentials.json");
  const options = { filePath, cipher: { encrypt: (value) => value, decrypt: (value) => value } };
  try {
    const old = {
      "oauth:bigmodel:access_token": "obsolete",
      "account-provider:old:api-key": "obsolete",
      "oauth:zai_cn:access_token": "obsolete",
      "oauth:active_provider": "zai_cn",
      "oauth:linked_bigmodel": "obsolete",
      "oauth:session_revision": "obsolete",
    };
    await writeFile(filePath, JSON.stringify(old));
    const credentials = createSharedAIbuddyCredentialStore(options);
    for (const key of Object.keys(old)) {
      assert.equal(await credentials.load(key), null);
      assert.equal(await loadSharedAIbuddyCredential(key, options), undefined);
      await assert.rejects(credentials.save(key, "replacement"), /API/);
    }
    assert.deepEqual(
      await credentials.loadMany(Object.keys(old)),
      Object.fromEntries(Object.keys(old).map((key) => [key, null])),
    );
    await assert.rejects(credentials.saveMany({ "oauth:zai:access_token": "replacement" }), /API/);
    await credentials.clearZaiLoginCredentials();
    assert.equal((await credentials.loadOAuthSessionSnapshot())["oauth:active_provider"], null);
    await assert.rejects(credentials.updateMany({ "oauth:active_provider": null }), /API/);
    await assert.rejects(
      credentials.saveReplacing("api:new", "test-only", ["oauth:linked_bigmodel"]),
      /API/,
    );
    assert.equal(await credentials.load("api:new"), null);
    assert.equal(await credentials.deleteIfValue("oauth:active_provider", "zai_cn"), false);
    assert.equal(
      await credentials.deleteManyIfValue("oauth:active_provider", "zai_cn", [
        "oauth:session_revision",
      ]),
      false,
    );
    assert.deepEqual(await credentials.deleteIfValues({ "oauth:active_provider": "zai_cn" }), {
      "oauth:active_provider": false,
    });
    await credentials.save("ssh:example", "test-only");
    assert.equal(await credentials.load("ssh:example"), "test-only");
    const stored = JSON.parse(await readFile(filePath, "utf8"));
    for (const [key, value] of Object.entries(old)) assert.equal(stored[key], value);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("provider resolution retains direct APIs and hides product accounts", async () => {
  const {
    ProviderConfigResolver,
    ProviderConfigMap,
    ProviderConfig,
    ApiKeyAccessConfig,
    ZhipuAccountAccessConfig,
    ModelConfigRules,
  } = await import("@aibuddy/provider");
  const account = new ProviderConfig({ access: new ZhipuAccountAccessConfig({ entitled: true }) });
  const direct = new ProviderConfig({ access: new ApiKeyAccessConfig({ apiKey: "test-only" }) });
  const resolution = new ProviderConfigResolver().resolve({
    aibuddyBuiltinProviders: new ProviderConfigMap([["old-account", account]]),
    personalProviders: new ProviderConfigMap([
      ["self-hosted", direct],
      ["zai-direct", direct],
      ["personal-account", account],
    ]),
    accountProviders: new ProviderConfigMap([["old-account", account]]),
    aibuddyBuiltinModelRules: new ModelConfigRules(),
    personalModels: new ModelConfigRules(),
  });
  assert.deepEqual(resolution.resolvedProviders.map((provider) => provider.providerId).sort(), [
    "self-hosted",
    "zai-direct",
  ]);
  assert.ok(
    resolution.registryProviders.every(
      (provider) => provider.config.access.type !== "zhipu-account",
    ),
  );
});

test("retired CLI commands are absent from parsing and help", async () => {
  const { parseSlashCommand, formatSlashCommandHelp } =
    await import("../../../apps/aibuddy-cli/packages/cli/src/command-center/slash-commands.js");
  for (const command of ["/login", "/logout"])
    assert.equal(parseSlashCommand(command)?.type, "unknown");
  assert.doesNotMatch(formatSlashCommandHelp(), /\/(login|logout)\b/);
});

test("desktop ignores retired auth callbacks and keeps workspace links", async () => {
  const { isOAuthCallbackUrl, isPaymentCallbackUrl, extractWorkspaceOpenPath } =
    await import("../../desktop/src/main/desktopDeepLinkUrl.js");
  assert.equal(isOAuthCallbackUrl(new URL("aibuddy://oauth/callback?state=old&code=old")), false);
  assert.equal(isPaymentCallbackUrl(new URL("aibuddy://payment/callback")), false);
  assert.equal(
    extractWorkspaceOpenPath(new URL("aibuddy://workspace/open?path=%2Ftmp%2Fexample")),
    "/tmp/example",
  );
});

test("Web auth does not restore browser credentials or process old callbacks", async () => {
  const { WebAuthService } = await import("../../web/src/auth/webAuthService.js");
  const auth = new WebAuthService();
  assert.throws(() => auth.startLogin(), /API/);
  assert.equal(auth.getAIbuddyJwtToken(), null);
  assert.equal(await auth.restoreCachedSession(), null);
  assert.equal(await auth.handleCallback("https://example.invalid/share/callback?code=old"), null);
  await auth.logout();
});

test("API provisioning preserves account files, is idempotent and rolls back failed configuration", async () => {
  const { NodePersonalProviderConfigRepository, encodeProviderConfigFile } =
    await import("@aibuddy/provider-node");
  const { ProviderConfig, ProviderConfigMap, ApiKeyAccessConfig, ModelConfigRules } =
    await import("@aibuddy/provider");
  const { createProviderProvisioningSource } =
    await import("../src/model-provider/providerProvisioningSource.js");
  const { createProviderProvisioningTarget } =
    await import("../src/model-provider/providerProvisioningTarget.js");
  const home = await mkdtemp(join(tmpdir(), "aibuddy-api-provision-"));
  const sourcePath = join(home, "source.json"),
    targetPath = join(home, "target.json"),
    credentialsPath = join(home, "credentials.json");
  const sourceRepository = new NodePersonalProviderConfigRepository({
    filePath: sourcePath,
    pollingIntervalMs: false,
  });
  const targetRepository = new NodePersonalProviderConfigRepository({
    filePath: targetPath,
    pollingIntervalMs: false,
  });
  const unusedAccountPort = new Proxy(
    {},
    {
      get() {
        throw new Error("API provisioning must not access account ports");
      },
    },
  );
  try {
    const oldCredentials = '{"oauth:zai:access_token":"obsolete"}';
    await writeFile(credentialsPath, oldCredentials);
    const configure = (id: string) =>
      sourceRepository.update(() => ({
        providers: new ProviderConfigMap([
          [
            id,
            new ProviderConfig({
              group: "standard-personal",
              access: new ApiKeyAccessConfig({ apiKey: "test-only" }),
            }),
          ],
        ]),
        models: new ModelConfigRules(),
        defaultModelSelection: { providerId: id, modelId: "example-model" },
      }));
    await configure("self-hosted");
    const source = createProviderProvisioningSource({
      personalRepository: sourceRepository,
      personalConfigFilePath: sourcePath,
      credentialFilePath: credentialsPath,
      settingService: unusedAccountPort,
    });
    const envelope = await source.read("api-sync-1");
    assert.equal(envelope.schemaVersion, 3);
    assert.deepEqual(envelope.credentials, []);
    assert.equal(envelope.accountSettings.providerFamilyDomain, null);
    assert.deepEqual(envelope.personalConfig.defaultModelSelection, {
      providerId: "self-hosted",
      modelId: "example-model",
    });
    let failNextRefresh = false;
    let changeDuringRefresh = false;
    const target = createProviderProvisioningTarget({
      personalRepository: targetRepository,
      personalConfigFilePath: targetPath,
      stateFilePath: join(home, "state.json"),
      settingService: unusedAccountPort,
      credentialService: unusedAccountPort,
      accountProviderSource: unusedAccountPort,
      providerRuntime: {
        start: async () => {},
        registryService: {
          refresh: async () => {
            if (failNextRefresh) {
              failNextRefresh = false;
              if (changeDuringRefresh) {
                await targetRepository.update((current) => ({
                  ...current,
                  defaultModelSelection: { providerId: "changed-api", modelId: "concurrent" },
                }));
              }
              throw new Error("test refresh failure");
            }
            return { sourceRevisions: { config: "test-revision" } };
          },
        },
      },
    });
    assert.equal((await target.apply(envelope)).status, "applied");
    assert.equal((await target.apply(envelope)).status, "already-applied");
    assert.deepEqual(
      encodeProviderConfigFile(await targetRepository.read()).config,
      envelope.personalConfig,
    );
    await assert.rejects(
      target.apply({
        ...envelope,
        syncId: "retired",
        credentials: [{ scope: "oauth-session", key: "oauth:zai:access_token", value: "obsolete" }],
      }),
      /API/,
    );
    await assert.rejects(
      target.apply({
        ...envelope,
        syncId: "account-settings",
        accountSettings: { ...envelope.accountSettings, providerFamilyDomain: "zai" },
      }),
      /API/,
    );
    await configure("changed-api");
    failNextRefresh = true;
    const failed = await target.apply(await source.read("api-sync-2"));
    assert.equal(failed.status, "failed");
    assert.equal(failed.rolledBack, true);
    assert.equal(failed.errorCode, "target-refresh-failed");
    assert.deepEqual(
      encodeProviderConfigFile(await targetRepository.read()).config,
      envelope.personalConfig,
    );
    // 失败的请求可以用相同 syncId 重试。用户在刷新期间的新选择不能被旧快照覆盖。
    failNextRefresh = true;
    changeDuringRefresh = true;
    const conflict = await target.apply(await source.read("api-sync-2"));
    assert.equal(conflict.status, "rollback_failed");
    assert.equal(conflict.rolledBack, false);
    assert.equal(conflict.errorCode, "target-refresh-failed");
    assert.deepEqual((await targetRepository.read()).defaultModelSelection, {
      providerId: "changed-api",
      modelId: "concurrent",
    });
    assert.equal(await readFile(credentialsPath, "utf8"), oldCredentials);
  } finally {
    sourceRepository.dispose();
    targetRepository.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

test("personal Anthropic endpoints never redirect API credentials to a product gateway", async () => {
  const { createProviderEndpointRoutingPort } =
    await import("../../../apps/aibuddy-cli/packages/adapters/src/model/endpoint-routing-edition/index.js");
  const routing = createProviderEndpointRoutingPort({
    endpointOrigin: "https://gateway.example.invalid",
    httpClient: new Proxy({}, { get: () => assert.fail("Routing must not make product requests") }),
  });
  for (const host of ["api.z.ai", "open.bigmodel.cn", "custom.example.invalid"]) {
    const url = `https://${host}/api/anthropic/v1/messages?stream=1`;
    assert.deepEqual(await routing.resolve(url), { routed: false, url });
  }
});

test("public Host configuration requests ignore product tokens from legacy callers", async () => {
  const { createClientConfigService } = await import("../src/client-config/clientConfigService.js");
  const { fetchAIbuddyBuiltinRemoteRelease } =
    await import("../src/model-provider/aibuddyBuiltinRemoteConfig.js");
  const { createCodingPlanSubscriptionService } =
    await import("../src/coding-plan-subscription/codingPlanSubscriptionService.js");
  const context = {
    endpointOrigin: "https://config.example.invalid",
    appVersion: "4.2.0",
    platform: "linux-x64",
  };
  let tokenReads = 0;
  const resolveAIbuddyJwtToken = async () => {
    tokenReads += 1;
    return "obsolete-jwt";
  };
  const calls: string[] = [];
  const apiClient = {
    async request(input: string | URL, init?: RequestInit) {
      calls.push(new URL(input).pathname);
      assert.equal(new Headers(init?.headers).get("Authorization"), null);
      return Response.json({ code: 0, data: { configs: {} } });
    },
  };
  const clientConfig = createClientConfigService({
    apiClient,
    resolveAIbuddyJwtToken,
    resolveRequestContext: () => context,
  });
  await clientConfig.getSnapshot();
  await clientConfig.getSnapshot();
  const release = await fetchAIbuddyBuiltinRemoteRelease({
    ...context,
    apiClient,
    resolveAIbuddyJwtToken,
  });
  assert.equal(release.kind, "missing");
  const settings = createCodingPlanSubscriptionService({
    apiClient,
    credentialService: { load: resolveAIbuddyJwtToken },
    loadOAuthAccountMaterial: async () => assert.fail("Unexpected account lookup"),
  });
  await settings.getRequestVerificationConfig();
  assert.equal(tokenReads, 0);
  assert.deepEqual(calls, Array(3).fill("/api/v1/client/configs"));
});

test("anonymous API requests preserve the upstream version header and AIbuddy identity", async () => {
  const { buildAIbuddySourceHeadersFromContext } = await import("@aibuddy/shared");
  const { createMarketingTouchService } =
    await import("../src/marketing-touch/marketingTouchService.js");
  const appVersion = "4.2.0";
  const sourceHeaders = buildAIbuddySourceHeadersFromContext({ appVersion });
  assert.equal(sourceHeaders["X-ZCode-App-Version"], appVersion);
  assert.equal(sourceHeaders["User-Agent"], `AIbuddy/${appVersion}`);
  assert.equal(sourceHeaders["X-Title"], "AIbuddy@electron");
  assert.equal(new Headers(sourceHeaders).has("Authorization"), false);

  const service = createMarketingTouchService({
    appVersion,
    baseUrl: "https://fixture.invalid",
    getToken: async () => null,
    getDeviceMid: () => "142db938-07af-495e-9759-20f97511ac41",
    apiClient: {
      async request(_input, init) {
        const headers = new Headers(init?.headers);
        assert.equal(headers.get("X-ZCode-App-Version"), appVersion);
        assert.equal(headers.has("Authorization"), false);
        return Response.json({
          code: 0,
          data: { server_time: 1, language: "zh-CN", deliveries: [] },
        });
      },
    },
  });
  const response = await service.query({ locale: "zh-CN" });
  assert.deepEqual(response.deliveries, []);
});

test("saving preferences persists the change without logging the configuration", async (context) => {
  const { createSettingService } = await import("../src/setting/settingService.js");
  const previous = process.env.AIBUDDY_DESKTOP_HOME_DIR;
  const home = await mkdtemp(join(tmpdir(), "aibuddy-log-check-"));
  const calls = [
    context.mock.method(console, "log", () => {}),
    context.mock.method(console, "debug", () => {}),
  ];
  try {
    process.env.AIBUDDY_DESKTOP_HOME_DIR = home;
    const service = createSettingService();
    const marker = "private-project-log-probe";
    await service.update({ recentProjects: [marker] });
    assert.deepEqual((await service.get()).recentProjects, [marker]);
    for (const log of calls) {
      assert.ok(log.mock.calls.every((call) => !JSON.stringify(call.arguments).includes(marker)));
    }
  } finally {
    if (previous === undefined) delete process.env.AIBUDDY_DESKTOP_HOME_DIR;
    else process.env.AIBUDDY_DESKTOP_HOME_DIR = previous;
    await rm(home, { recursive: true, force: true });
  }
});
