import { afterEach, describe, expect, it } from "vitest";
import i18n, { i18nReady, syncLanguageFromSettings } from "@/i18n";

describe("syncLanguageFromSettings", () => {
  afterEach(async () => {
    await i18nReady;
    localStorage.removeItem("language");
    await i18n.changeLanguage("en");
  });

  it("switches to the saved language and refills the cache when localStorage is empty", async () => {
    await i18nReady;
    await i18n.changeLanguage("en");
    localStorage.removeItem("language");

    await syncLanguageFromSettings("zh");

    expect(i18n.language).toBe("zh");
    expect(localStorage.getItem("language")).toBe("zh");
  });

  it("overrides a stale cached language", async () => {
    await i18nReady;
    await i18n.changeLanguage("en");
    localStorage.setItem("language", "en");

    await syncLanguageFromSettings("zh");

    expect(i18n.language).toBe("zh");
    expect(localStorage.getItem("language")).toBe("zh");
  });

  it("leaves the current language alone when nothing or an unsupported locale is saved", async () => {
    await i18nReady;
    await i18n.changeLanguage("en");

    await syncLanguageFromSettings(undefined);
    await syncLanguageFromSettings("fr");

    expect(i18n.language).toBe("en");
    expect(localStorage.getItem("language")).toBeNull();
  });

  it("loads locales on demand and preserves translations across roundtrip switches", async () => {
    await i18nReady;

    await syncLanguageFromSettings("zh");
    const zhSave = i18n.t("common.save");
    expect(i18n.hasResourceBundle("zh", "translation")).toBe(true);

    await i18n.changeLanguage("en");
    expect(i18n.hasResourceBundle("en", "translation")).toBe(true);
    expect(i18n.t("common.save")).not.toBe(zhSave);

    await i18n.changeLanguage("zh");
    expect(i18n.t("common.save")).toBe(zhSave);
  });
});
