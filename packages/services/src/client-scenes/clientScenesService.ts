import type { ApiClient } from "@aibuddy/shared";
import { readApiJson } from "../providers/api/apiJson.js";
import { AIBUDDY_CLIENT_SCENES_URL } from "../providers/api/apiEndpoints.js";
import type { ClientScenesResponse, IClientScenesService } from "./clientScenes.js";

export function createClientScenesService(dependencies?: {
  apiClient: ApiClient;
}): IClientScenesService {
  // 空场景沿用前端内置模板，离线启动不等待公网超时。
  if (!dependencies) return { list: async () => ({ code: 0, msg: "", data: [] }) };
  return {
    list: () =>
      readApiJson<ClientScenesResponse>(dependencies.apiClient, AIBUDDY_CLIENT_SCENES_URL, {
        method: "GET",
      }),
  };
}
