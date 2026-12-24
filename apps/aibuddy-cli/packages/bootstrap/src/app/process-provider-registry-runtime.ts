import {
  AccountProviderService,
  ProviderConfigMap,
  MutableAccountProviderConfigSource,
  parseAccountProviderConfigMap,
  type AccountProviderConfigSnapshot,
  type AccountProviderStates,
} from "@aibuddy/provider";
import {
  isBuiltinModelProviderId,
  resolveRuntimeAIbuddyEndpointOrigin,
  AIBUDDY_VERSION,
} from "@aibuddy/shared";
import { dirname, join } from "node:path";
import {
  NodeModelSelectionConfigRepository,
  NodeProviderRegistryRuntime,
  resolveNodeProviderRuntimePaths,
  downloadAIbuddyBuiltinRelease,
  resolveAIbuddyBuiltinClientPlatform,
  AIBUDDY_BUILTIN_PROVIDER_BUNDLED_CONFIG_FILE_ENV,
  type AIbuddyBuiltinRefreshEvent,
} from "@aibuddy/provider-node";
import type { SharedAIbuddyCredentialStore } from "@aibuddy/adapters/auth";
import { readLegacyCliPersonalProviderConfig } from "./legacy-cli-personal-provider-config-importer.js";

export interface ProcessProviderRegistryRuntimeOptions {
  /** Standalone Prompt CLI / TUI 可一次性导入旧的个人 API 配置。 */
  readonly standalone?: {
    /** 兼容旧入口的选项，不再读取或订阅产品账号凭据。 */
    readonly credentialStore?: SharedAIbuddyCredentialStore;
    readonly legacyCliUserConfigFilePath?: string;
    readonly onAccountInitializationError?: (error: unknown) => void;
    readonly request?: typeof fetch;
    readonly onBuiltinRefreshError?: (error: unknown) => void;
    readonly onBuiltinRefreshResult?: (event: AIbuddyBuiltinRefreshEvent) => void;
  };
}

export async function startProcessProviderRegistryRuntime(
  env: Readonly<Record<string, string | undefined>>,
  options: ProcessProviderRegistryRuntimeOptions = {},
) {
  const paths = resolveNodeProviderRuntimePaths(env);
  if (!paths) {
    throw new Error("缺少进程 Provider Registry 的 AIbuddy Built-in / Personal Config 路径");
  }

  const accountSource = new MutableAccountProviderConfigSource();
  let standaloneAccount: AccountProviderService | undefined;
  const bundledFile = options.standalone
    ? env[AIBUDDY_BUILTIN_PROVIDER_BUNDLED_CONFIG_FILE_ENV]?.trim()
    : undefined;
  const runtime = new NodeProviderRegistryRuntime({
    ...paths,
    ...(bundledFile
      ? {
          aibuddyBuiltinFilePath: bundledFile,
          aibuddyBuiltinActiveFilePath: paths.aibuddyBuiltinFilePath,
          aibuddyBuiltinRemote: {
            controlFilePath: join(
              dirname(paths.aibuddyBuiltinFilePath),
              "aibuddy-builtin-refresh.json",
            ),
            resolveEndpointKey: () => resolveRuntimeAIbuddyEndpointOrigin(env),
            fetchRelease: (endpointOrigin, signal, { reuseUrl }) =>
              downloadAIbuddyBuiltinRelease({
                endpointOrigin,
                signal,
                appVersion: AIBUDDY_VERSION,
                platform: resolveAIbuddyBuiltinClientPlatform(),
                request: options.standalone?.request ?? globalThis.fetch,
                ...(reuseUrl ? { reuseUrl } : {}),
              }),
            onRefreshResult: options.standalone?.onBuiltinRefreshResult,
          },
        }
      : {}),
    onAIbuddyBuiltinRefreshError: options.standalone?.onBuiltinRefreshError,
    accountSource,
    ...(options.standalone
      ? {
          createAccountSource(configService) {
            standaloneAccount = new AccountProviderService({
              configSource: configService,
              // Built-in 更新仍经同一 revision 屏障，API 模式始终发布空的账号层。
              async resolve() {
                return { providers: ProviderConfigMap.empty(), states: {} };
              },
            });
            standaloneAccount.onDidRefreshError(({ error }) => {
              try {
                options.standalone?.onAccountInitializationError?.(error);
              } catch {
                /* 观测回调不能改变账号事实。 */
              }
            });
            return standaloneAccount;
          },
        }
      : {}),
    ...(options.standalone
      ? {
          importLegacy: () =>
            readLegacyCliPersonalProviderConfig({
              ...(options.standalone?.legacyCliUserConfigFilePath
                ? { filePath: options.standalone.legacyCliUserConfigFilePath }
                : {}),
            }),
        }
      : {}),
  });
  const disposeRecovery = standaloneAccount
    ? runtime.onDidCheckAIbuddyBuiltin(async () => {
        const [config, account] = await Promise.all([
          runtime.configService.read(),
          standaloneAccount!.read(),
        ]);
        if (config.aibuddyBuiltinRevision !== account.basedOnAIbuddyBuiltinRevision)
          await standaloneAccount!.refresh("builtin-account-recovery");
      })
    : undefined;
  try {
    await runtime.start();
    const snapshot = runtime.registryService.getSnapshot()!;
    const modelSelectionConfigRepository = new NodeModelSelectionConfigRepository({
      personalRepository: runtime.personalRepository,
    });
    try {
      const configuredDefaultModelSelection = await modelSelectionConfigRepository.read();
      return Object.freeze({
        accountSource: standaloneAccount ?? accountSource,
        async syncAccountProviderConfig(next: AccountProviderConfigSnapshot): Promise<boolean> {
          if (standaloneAccount)
            throw new Error("Standalone Account 由本进程管理，不接收 Host 覆盖");
          const changed = accountSource.replace(next, "host-account-config");
          // Source 去重只证明收过，不证明上次刷新成功。重交时仍刷新；配套配置未到
          // 则由 Registry 保留完整旧快照，不能把接收确认冒充应用确认。
          await runtime.registryService.refresh("host-account-config");
          return changed;
        },
        dispose() {
          disposeRecovery?.();
          standaloneAccount?.dispose();
          modelSelectionConfigRepository.dispose();
          runtime.dispose();
        },
        providerRuntimeHeadersPort: undefined,
        runtime,
        snapshot,
        modelSelectionConfigRepository,
        configuredDefaultModelSelection,
      });
    } catch (error) {
      modelSelectionConfigRepository.dispose();
      throw error;
    }
  } catch (error) {
    disposeRecovery?.();
    standaloneAccount?.dispose();
    runtime.dispose();
    throw error;
  }
}

/** 把协议信封解析为进程 Registry 使用的第三层 Account Config Overlay。 */
export function parseProcessAccountProviderConfigSnapshot(input: {
  readonly revision: string;
  readonly basedOnAIbuddyBuiltinRevision: string;
  readonly providers: unknown;
  readonly states?: AccountProviderStates;
}): AccountProviderConfigSnapshot {
  const revision = input.revision.trim();
  if (!revision) throw new Error("Account Config revision 不能为空");
  const basedOnAIbuddyBuiltinRevision = input.basedOnAIbuddyBuiltinRevision.trim();
  if (!basedOnAIbuddyBuiltinRevision) {
    throw new Error("Account Config Built-in revision 不能为空");
  }
  const providers = parseAccountProviderConfigMap(input.providers);
  for (const [providerId, provider] of providers.entries()) {
    // 仅约束托管 Worker 的普通账号信封；独立 CLI、API 和闲时不需要 current。
    if (
      isBuiltinModelProviderId(providerId) &&
      provider.access?.type === "zhipu-account" &&
      provider.access.entitled &&
      typeof input.states?.[providerId]?.current !== "boolean"
    ) {
      throw new Error(`Account State 缺少 current: ${providerId}`);
    }
  }
  return Object.freeze({
    revision,
    basedOnAIbuddyBuiltinRevision,
    providers,
    // 与 Overlay 属于同一快照；不能只更新 revision 却丢掉当前连接事实。
    ...(input.states ? { states: input.states } : {}),
  });
}
