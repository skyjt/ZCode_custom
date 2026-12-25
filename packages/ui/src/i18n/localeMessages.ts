import type { Locale } from "@aibuddy/shared";
import zhCN from "./locales/zh-CN.js";
import enUS from "./locales/en-US.js";

type Messages = Readonly<Record<string, string>>;

export function getLocaleMessages(locale: Locale): Messages {
  return locale === "zh-CN" ? zhCN : enUS;
}

export function lookupMessage(messages: Messages, id: string): string {
  return messages[id] ?? enUS[id] ?? id;
}
