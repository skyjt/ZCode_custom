export interface ApiRequestInit extends RequestInit {
  timeoutMs?: number;
  /** 补关联等非登录校验请求自行处理 401，不能触发全局退出。 */
  authFailurePolicy?: "caller-handled";
}

export interface ApiClient {
  request(input: string | URL, init?: ApiRequestInit): Promise<Response>;
}

/** 只校验请求头字符，不验证 Token 身份；空值或非法字符不生成 Authorization。 */
export function toBearerAuthorization(token: string | null | undefined): string | null {
  const value = token?.trim();
  return value && /^[\x21-\x7e]+$/.test(value) ? `Bearer ${value}` : null;
}

export type AIbuddyJwtTokenResolver = () =>
  | string
  | null
  | undefined
  | Promise<string | null | undefined>;

/** 保留旧参数签名。AIbuddy 仅匿名读取产品配置，不能触发旧账号凭据加载。 */
export async function resolveOptionalAIbuddyAuthorization(
  _resolveToken?: AIbuddyJwtTokenResolver,
): Promise<string | null> {
  return null;
}

export interface ApiErrorOptions {
  message: string;
  url: string;
  method?: string;
  status?: number;
  responseHeaders?: Record<string, string>;
  cause?: unknown;
}

export class ApiError extends Error {
  readonly url: string;
  readonly method: string;
  readonly status?: number;
  readonly responseHeaders?: Record<string, string>;

  constructor(options: ApiErrorOptions) {
    super(options.message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ApiError";
    this.url = options.url;
    this.method = (options.method ?? "GET").toUpperCase();
    this.status = options.status;
    this.responseHeaders = options.responseHeaders;
  }
}
