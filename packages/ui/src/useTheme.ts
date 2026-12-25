export type Theme = "light" | "dark" | "zai-light" | "zai-dark" | "system";
export type ResolvedTheme = "light" | "dark";

const BROWSER_THEME_SURFACE_ATTRIBUTE = "data-aibuddy-browser-theme-surface";
export const APP_THEME: Theme = "zai-light";

// 外部接口保留旧主题参数，内网客户端不再按历史选择或系统外观订阅和切换主题。
export function resolveTheme(_theme: Theme): ResolvedTheme {
  return "light";
}

export function useResolvedTheme(theme: Theme): ResolvedTheme {
  return resolveTheme(theme);
}

export function normalizeThemePreference(_theme: Theme): Theme {
  return APP_THEME;
}

function setThemeMetaContent(name: "theme-color" | "color-scheme", content: string) {
  let meta = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = name;
    document.head.append(meta);
  }
  meta.content = content;
}

function syncBrowserThemeSurface(resolved: ResolvedTheme) {
  const root = document.documentElement;
  if (
    typeof root.hasAttribute !== "function" ||
    !root.hasAttribute(BROWSER_THEME_SURFACE_ATTRIBUTE)
  ) {
    return;
  }

  // Electron 为 vibrancy 保持透明根背景，但普通浏览器需要从文档根和标准 meta
  // 获得页面主题。只切换 React 的 dark class 会让浏览器工具栏、原生控件和 overscroll 留在旧主题。
  root.setAttribute(BROWSER_THEME_SURFACE_ATTRIBUTE, resolved);
  root.style.colorScheme = resolved;
  setThemeMetaContent("color-scheme", resolved);

  const background = getComputedStyle(root).getPropertyValue("--color-background").trim();
  if (background) {
    setThemeMetaContent("theme-color", background);
  }
}

export function applyTheme(_theme: Theme) {
  const root = document.documentElement;
  root.classList.remove("dark", "theme-zai-dark");
  root.classList.add("theme-zai-light");
  root.style.colorScheme = "light";
  syncBrowserThemeSurface("light");
}

export function useTheme() {
  return { theme: APP_THEME, setTheme: applyTheme } as const;
}
