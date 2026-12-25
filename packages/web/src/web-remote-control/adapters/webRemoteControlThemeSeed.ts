import type { WebRemoteControlThemeSeed } from "@aibuddy/shared";

export const WEB_REMOTE_CONTROL_DEFAULT_THEME: WebRemoteControlThemeSeed = "zai-light";

// 保留旧版二维码参数接口，避免远端主题种子改写客户端的统一浅色背景。
export function resolveWebRemoteControlInitialTheme(_input: {
  storedTheme?: string | null;
  qrTheme?: string | null;
  defaultTheme?: WebRemoteControlThemeSeed;
}): WebRemoteControlThemeSeed {
  return WEB_REMOTE_CONTROL_DEFAULT_THEME;
}

export function seedWebRemoteControlThemePreference(_qrTheme?: string | null): void {
  // 单一主题无需持久化。
}
