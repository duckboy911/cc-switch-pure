import { describe, expect, it } from "vitest";
import {
  DEFAULT_LANGUAGE,
  LANGUAGES,
  isLanguage,
  languageFromLocale,
} from "@/i18n/languages";

describe("languages", () => {
  it("supports only zh and en", () => {
    expect(LANGUAGES.map((l) => l.id)).toEqual(["zh", "en"]);
    expect(DEFAULT_LANGUAGE).toBe("zh");
    expect(isLanguage("zh")).toBe(true);
    expect(isLanguage("en")).toBe(true);
    expect(isLanguage("ja")).toBe(false);
    expect(isLanguage("zh-TW")).toBe(false);
  });

  it("maps system locales cleanly to zh or en", () => {
    expect(languageFromLocale("")).toBe("zh");
    expect(languageFromLocale("zh")).toBe("zh");
    expect(languageFromLocale("zh-CN")).toBe("zh");
    expect(languageFromLocale("zh_TW")).toBe("zh");
    expect(languageFromLocale("en")).toBe("en");
    expect(languageFromLocale("en-US")).toBe("en");
    expect(languageFromLocale("fr-FR")).toBe("en");
    expect(languageFromLocale("zha")).toBe("en");
  });
});
