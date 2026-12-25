import assert from "node:assert/strict";
import test from "node:test";
import {
  SUPPORTED_LOCALES,
  appSettingsSchema,
  resolveLocaleFromLanguageTag,
  resolvePersistedUiLocale,
  resolvePersistedUiLocalePreference,
  hasLegacyIncompatiblePersistedLocale,
} from "@aibuddy/shared";

test("only local Chinese and English dictionaries are selectable", () => {
  assert.deepEqual(SUPPORTED_LOCALES, ["zh-CN", "en-US"]);
  assert.equal(resolveLocaleFromLanguageTag("zh_Hant_TW"), "zh-CN");
  assert.equal(resolveLocaleFromLanguageTag("ja-JP"), "en-US");
});

test("legacy preferences migrate without invalidating other settings", () => {
  for (const raw of [
    { locale: "ja-JP", localePreference: "ja-JP" },
    { locale: "en-US", localePreference: "en-US", uiLocale: "ko-KR", uiLocalePreference: "ko-KR" },
    { uiLocale: "ru-RU", uiLocalePreference: "ru-RU" },
  ]) {
    assert.equal(resolvePersistedUiLocale(raw), "en-US");
    assert.equal(resolvePersistedUiLocalePreference(raw), "en-US");
    assert.equal(hasLegacyIncompatiblePersistedLocale(raw), true);
    const settings = appSettingsSchema.parse({ ...raw, recentProjects: ["/local/example"] });
    assert.equal(settings.locale, "en-US");
    assert.equal(settings.localePreference, "en-US");
    assert.deepEqual(settings.recentProjects, ["/local/example"]);
  }
  assert.equal(
    resolvePersistedUiLocalePreference({ localePreference: "system", uiLocalePreference: "es-ES" }),
    "system",
  );
  assert.equal(resolvePersistedUiLocale({ locale: "zh-CN", uiLocale: "es-ES" }), "zh-CN");
});
