import type {
  ProviderEndpointRoutingDecision,
  ProviderEndpointRoutingPort,
} from "@aibuddy/contracts";

/** 个人 API 的地址和认证均归供应商所有，不能因域名重合就转发到产品网关。 */
export function createStaticProviderEndpointRoutingPort(
  _endpointOrigin: string,
): ProviderEndpointRoutingPort {
  return {
    async resolve(requestUrl): Promise<ProviderEndpointRoutingDecision> {
      return { routed: false, url: requestUrl };
    },
  };
}
