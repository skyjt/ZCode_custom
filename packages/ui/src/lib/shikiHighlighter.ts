import type { BundledLanguage, BundledTheme, HighlighterGeneric, ThemedToken } from "shiki";
import { bundledLanguages, bundledLanguagesInfo, createHighlighter } from "shiki";
import { logger } from "@/logger.js";
import { uiMemoryDiagnosticsRegistry } from "@/lib/memoryDiagnostics.js";

export interface TokenizedCode {
  tokens: ThemedToken[][];
  fg: string;
  bg: string;
}

const bundledLanguageIds = new Set(Object.keys(bundledLanguages));
const bundledLanguageAliases = new Map(
  bundledLanguagesInfo.flatMap((info) =>
    (info.aliases ?? []).map((alias) => [alias, info.id] as const),
  ),
);
const FALLBACK_CODE_LANGUAGE: BundledLanguage = "log";
const PLAIN_TEXT_CODE_LANGUAGES = new Set([
  "",
  "text",
  "txt",
  "plain",
  "plaintext",
  "log",
  "output",
]);

export function shouldUseSyntaxHighlighting(language: string): boolean {
  const candidate = language.trim().toLowerCase();
  if (PLAIN_TEXT_CODE_LANGUAGES.has(candidate)) {
    return false;
  }

  return bundledLanguageIds.has(candidate) || bundledLanguageAliases.has(candidate);
}

function normalizeCodeLanguage(language: string): BundledLanguage {
  const candidate = language.trim().toLowerCase();
  if (!candidate) {
    return FALLBACK_CODE_LANGUAGE;
  }

  const alias = bundledLanguageAliases.get(candidate);
  if (alias && bundledLanguageIds.has(alias)) {
    return alias as BundledLanguage;
  }

  if (bundledLanguageIds.has(candidate)) {
    return candidate as BundledLanguage;
  }

  return FALLBACK_CODE_LANGUAGE;
}

const highlighterCache = new Map<
  string,
  Promise<HighlighterGeneric<BundledLanguage, BundledTheme>>
>();
// 长会话中的流式 diff 会不断产生新的源码版本。仅数条目不足以限制大文件和碎片化 token。
const MAX_CACHED_SNIPPETS = 64;
const MAX_CACHED_CHARACTERS = 512 * 1024;
const MAX_CACHED_TOKEN_UNITS = 32 * 1024;
const tokensCache = new Map<string, { value: TokenizedCode; units: number; chars: number }>();
let cachedUnits = 0;
let cachedCharacters = 0;

function cacheTokens(key: string, chars: number, value: TokenizedCode): void {
  const units = value.tokens.reduce((sum, line) => sum + 1 + line.length, 0);
  if (chars > MAX_CACHED_CHARACTERS || units > MAX_CACHED_TOKEN_UNITS) return;
  tokensCache.set(key, { value, units, chars });
  cachedCharacters += chars;
  cachedUnits += units;
  while (
    tokensCache.size > MAX_CACHED_SNIPPETS ||
    cachedCharacters > MAX_CACHED_CHARACTERS ||
    cachedUnits > MAX_CACHED_TOKEN_UNITS
  ) {
    const oldest = tokensCache.entries().next().value;
    if (!oldest) break;
    tokensCache.delete(oldest[0]);
    cachedCharacters -= oldest[1].chars;
    cachedUnits -= oldest[1].units;
  }
}

const subscribers = new Map<string, Set<(result: TokenizedCode) => void>>();
uiMemoryDiagnosticsRegistry.register("shiki", () => ({
  tokensCache: tokensCache.size,
  cachedUnits,
  cachedCharacters,
  highlighters: highlighterCache.size,
}));

const getResolvedCodeTheme = (theme?: BundledTheme): BundledTheme => {
  if (theme) {
    return theme;
  }

  if (typeof document !== "undefined" && document.documentElement.classList.contains("dark")) {
    return "github-dark";
  }

  return "github-light";
};

const getHighlighter = (
  language: BundledLanguage,
  theme: BundledTheme,
): Promise<HighlighterGeneric<BundledLanguage, BundledTheme>> => {
  const cacheKey = `${theme}:${language}`;
  const cached = highlighterCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const highlighterPromise = createHighlighter({
    langs: [language],
    themes: [theme],
  });

  highlighterCache.set(cacheKey, highlighterPromise);
  return highlighterPromise;
};

export const createRawCodeTokens = (code: string): TokenizedCode => ({
  bg: "transparent",
  fg: "inherit",
  tokens: code.split("\n").map((line) =>
    line === ""
      ? []
      : [
          {
            color: "inherit",
            content: line,
          } as ThemedToken,
        ],
  ),
});

// 带缓存的异步高亮入口；React 组件只应在 effect 中调用。
export const highlightCode = (
  code: string,
  language: string,
  theme?: BundledTheme,
  // oxlint-disable-next-line eslint-plugin-promise(prefer-await-to-callbacks)
  callback?: (result: TokenizedCode) => void,
): TokenizedCode | null => {
  if (!shouldUseSyntaxHighlighting(language)) {
    // 文本/日志代码块没有语法高亮收益，却会在聊天流式渲染和历史恢复时进入
    // Shiki 的异步状态机。之前修掉了 render 阶段 setState，但这条纯文本路径仍可能把
    // CodeViewer 拖进 React #185；这里直接返回 raw tokens，避免启动高亮副作用。
    return createRawCodeTokens(code);
  }

  const resolvedTheme = getResolvedCodeTheme(theme);
  const resolvedLanguage = normalizeCodeLanguage(language);
  // 仅取首尾片段会把等长、只修改中间内容的 diff 误认成同一份源码。
  const tokensCacheKey = `${resolvedTheme}:${resolvedLanguage}:${code}`;

  const cached = tokensCache.get(tokensCacheKey);
  if (cached) {
    // 缓存命中时也需要通知 effect，但不能同步触发 setState。
    // 历史消息恢复时大量代码块会在同一次提交后挂载；同步 callback 会把 cache-hit 变成嵌套更新，
    // 和 Streamdown 的重渲染叠在一起时容易触发 React #185。推迟到微任务后再交给幂等 setter。
    tokensCache.delete(tokensCacheKey);
    tokensCache.set(tokensCacheKey, cached);
    if (callback) {
      queueMicrotask(() => callback(cached.value));
    }
    return cached.value;
  }

  // 同帧的多个组件只运行一次分词，避免重复计算和重复计入缓存预算。
  const pending = subscribers.get(tokensCacheKey);
  if (pending) {
    if (callback) pending.add(callback);
    return null;
  }
  const callbacks = new Set<(result: TokenizedCode) => void>();
  if (callback) callbacks.add(callback);
  subscribers.set(tokensCacheKey, callbacks);

  getHighlighter(resolvedLanguage, resolvedTheme)
    // oxlint-disable-next-line eslint-plugin-promise(prefer-await-to-then)
    .then((highlighter) => {
      const availableLangs = highlighter.getLoadedLanguages();
      const langToUse = availableLangs.includes(resolvedLanguage)
        ? resolvedLanguage
        : FALLBACK_CODE_LANGUAGE;

      const result = highlighter.codeToTokens(code, {
        lang: langToUse,
        theme: resolvedTheme,
      });

      const tokenized: TokenizedCode = {
        bg: "transparent",
        fg: result.fg ?? "inherit",
        tokens: result.tokens,
      };

      cacheTokens(tokensCacheKey, code.length, tokenized);
      subscribers.delete(tokensCacheKey);
      for (const sub of callbacks) sub(tokenized);
    })
    // oxlint-disable-next-line eslint-plugin-promise(prefer-await-to-then), eslint-plugin-promise(prefer-await-to-callbacks)
    .catch((error) => {
      // Shiki 加载或 tokenize 失败，组件会停留在无高亮的 rawTokens 状态。
      logger.error(
        `[ShikiHighlighter] 代码高亮失败: language=${resolvedLanguage}, theme=${resolvedTheme}`,
        error,
      );
      if (subscribers.get(tokensCacheKey) === callbacks) subscribers.delete(tokensCacheKey);
    });

  return null;
};
