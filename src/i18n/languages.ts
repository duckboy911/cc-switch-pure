/**
 * 界面语言的唯一来源：CC Switch Pure 支持简体中文 (zh) 与英文 (en)。
 */
export const LANGUAGES = [
  { id: "zh", labelKey: "settings.languageOptionChinese", locale: "zh-CN" },
  { id: "en", labelKey: "settings.languageOptionEnglish", locale: "en-US" },
] as const;

export type Language = (typeof LANGUAGES)[number]["id"];

export const DEFAULT_LANGUAGE: Language = "zh";

export const isLanguage = (value: unknown): value is Language =>
  LANGUAGES.some((language) => language.id === value);

/** 小写、下划线换成连字符后的语言标签。 */
export const normalizeLanguageTag = (tag: string): string =>
  tag.toLowerCase().replace(/_/g, "-");

/**
 * 系统区域对应的界面语言：中文区域用 zh，其余区域用 en。区域为空时用默认的 zh。
 */
export function languageFromLocale(locale: string): Language {
  const tag = normalizeLanguageTag(locale);
  if (!tag) return DEFAULT_LANGUAGE;
  const primary = tag.split("-")[0];
  const match = LANGUAGES.find((language) => language.id === primary);
  return match ? match.id : "en";
}

/**
 * 把页面 `<html lang>` 设为界面语言的 BCP 47 标签（简中 zh-CN，英文 en）。
 */
export function syncDocumentLanguage(language: unknown): void {
  if (typeof document === "undefined" || !isLanguage(language)) return;
  document.documentElement.lang = language === "zh" ? "zh-CN" : language;
}
