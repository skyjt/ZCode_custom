import { downloadAIbuddyBuiltinRelease, type AIbuddyBuiltinDownloadResult } from "@aibuddy/provider-node";
import type { ApiClient, AIbuddyJwtTokenResolver } from "@aibuddy/shared";

export interface FetchAIbuddyBuiltinRemoteReleaseOptions {
  readonly apiClient: ApiClient;
  readonly endpointOrigin: string;
  readonly appVersion: string;
  readonly platform: string;
  readonly signal?: AbortSignal;
  readonly resolveAIbuddyJwtToken?: AIbuddyJwtTokenResolver;
  readonly reuseUrl?: string;
}

/** Services 仅注入既有网络装配；URL、预算与 Release 校验由 provider-node 唯一实现。 */
export async function fetchAIbuddyBuiltinRemoteRelease(
  options: FetchAIbuddyBuiltinRemoteReleaseOptions,
): Promise<AIbuddyBuiltinDownloadResult> {
  return downloadAIbuddyBuiltinRelease({
    endpointOrigin: options.endpointOrigin,
    appVersion: options.appVersion,
    platform: options.platform,
    signal: options.signal,
    resolveAIbuddyJwtToken: options.resolveAIbuddyJwtToken,
    request: (url, init) => options.apiClient.request(url, init),
    ...(options.reuseUrl ? { reuseUrl: options.reuseUrl } : {}),
  });
}
