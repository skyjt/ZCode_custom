import { SUPPORTED_LOCALES, type Locale, type LocalePreference } from "./protocol.js";

/**
 * 各语言的本名，用于语言选择 UI；不进 i18n 文案表，任何界面语言下都显示本名。
 * 写法与 Z.ai 手机 App 语言选择器一致。
 */
export const LOCALE_NATIVE_NAMES: Record<Locale, string> = {
  "zh-CN": "简体中文",
  "en-US": "English",
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

export function isLocalePreference(value: unknown): value is LocalePreference {
  return value === "system" || isLocale(value);
}

/** 中文标签包含繁体和脚本子标签，其他系统语言使用英语。 */
export function resolveLocaleFromLanguageTag(tag: string | null | undefined): Locale {
  return /^zh(?:[-_]|$)/i.test(tag?.trim() ?? "") ? "zh-CN" : "en-US";
}

/**
 * 只有中英两套内容的场景（官网/文档链接、服务端只回中英内容的契约、机器人消息等）使用：
 * 中文走中文，其它语言一律走英文。注意 X-Client-Language 不用这个，header 必须是真实界面语言。
 */
export function toZhOrEnLocale(locale: Locale | null | undefined): "zh-CN" | "en-US" {
  return locale === "zh-CN" ? "zh-CN" : "en-US";
}

// 保留旧客户端的双字段格式。曾经支持的界面语言在 schema 校验之前迁移，
// 避免只因一种旧语言就把用户的模型、项目等整份设置重置为默认值。
const retiredLocales = new Set([
  "ja-JP",
  "ko-KR",
  "es-ES",
  "pt-BR",
  "ru-RU",
  "id-ID",
  "hi-IN",
  "tr-TR",
]);

function migrateLocale(value: unknown): unknown {
  return typeof value === "string" && retiredLocales.has(value) ? "en-US" : value;
}

/** 旧版本（v3.17.x 及更早）设置 schema 能识别的 locale 值。 */
export type LegacyPersistedLocale = "zh-CN" | "en-US";
/** 旧版本设置 schema 能识别的 localePreference 值。 */
export type LegacyPersistedLocalePreference = "system" | LegacyPersistedLocale;

/** setting.json 中与界面语言相关的落盘字段。 */
export interface PersistedSettingsLocaleFields {
  /** 旧字段：只存中英，保证旧版本能解析。 */
  locale: LegacyPersistedLocale;
  /** 旧字段：只存 system/中/英。 */
  localePreference: LegacyPersistedLocalePreference;
  /** 新字段：真实界面语言。 */
  uiLocale: Locale;
  /** 新字段：真实界面语言偏好。 */
  uiLocalePreference: LocalePreference;
}

/**
 * localePreference 写入旧字段时的降级值：system/中/英照写，其它语言写 en-US。
 * 不降级成 system：旧版本跟随系统时会把解析出的中/英写回 locale，中文系统上会变成中文，
 * 离用户「选了非中文语言」的意图更远；en-US 与 locale 的降级值一致，也是新语言的文案回退语言。
 */
export function toLegacyPersistedLocalePreference(
  preference: LocalePreference,
): LegacyPersistedLocalePreference {
  return preference === "system" ? "system" : toZhOrEnLocale(preference);
}

/**
 * 内存设置 → setting.json 落盘字段。settingService 写盘的唯一入口。
 * localePreference 缺失（AppSettings 类型上可选）时不写偏好字段，保持原有「缺失即 system」语义。
 */
export function toPersistedSettingsLocaleFields(settings: {
  locale: Locale;
  localePreference?: LocalePreference;
}): Pick<PersistedSettingsLocaleFields, "locale" | "uiLocale"> &
  Partial<Pick<PersistedSettingsLocaleFields, "localePreference" | "uiLocalePreference">> {
  return {
    locale: toZhOrEnLocale(settings.locale),
    uiLocale: settings.locale,
    ...(settings.localePreference === undefined
      ? {}
      : {
          localePreference: toLegacyPersistedLocalePreference(settings.localePreference),
          uiLocalePreference: settings.localePreference,
        }),
  };
}

/** 旧字段与新字段冲突时仍尊重旧客户端最新写入的字段。 */
export function resolvePersistedUiLocale(raw: Record<string, unknown>): unknown {
  const uiLocale = migrateLocale(raw.uiLocale);
  const locale = migrateLocale(raw.locale);
  if (isLocale(uiLocale) && (locale === undefined || toZhOrEnLocale(uiLocale) === locale)) {
    return uiLocale;
  }
  return locale;
}

/** 同 resolvePersistedUiLocale，作用于 localePreference / uiLocalePreference。 */
export function resolvePersistedUiLocalePreference(raw: Record<string, unknown>): unknown {
  const uiLocalePreference = migrateLocale(raw.uiLocalePreference);
  const localePreference = migrateLocale(raw.localePreference);
  if (
    isLocalePreference(uiLocalePreference) &&
    (localePreference === undefined ||
      toLegacyPersistedLocalePreference(uiLocalePreference) === localePreference)
  ) {
    return uiLocalePreference;
  }
  return localePreference;
}

/** 旧字段里是否存着旧版本不认识的值（需要尽快迁移写盘，否则降级会重置全部设置）。 */
export function hasLegacyIncompatiblePersistedLocale(raw: Record<string, unknown>): boolean {
  const { locale, localePreference } = raw;
  return (
    migrateLocale(raw.uiLocale) !== raw.uiLocale ||
    migrateLocale(raw.uiLocalePreference) !== raw.uiLocalePreference ||
    (locale !== undefined && locale !== "zh-CN" && locale !== "en-US") ||
    (localePreference !== undefined &&
      localePreference !== "system" &&
      localePreference !== "zh-CN" &&
      localePreference !== "en-US")
  );
}
