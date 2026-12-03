import i18n, { type BackendModule, type ResourceKey } from "i18next";
import { initReactI18next } from "react-i18next";
import {
  isLanguage,
  languageFromLocale,
  syncDocumentLanguage,
  type Language,
} from "./languages";

const LOCALE_LOADERS: Record<
  Language,
  () => Promise<{ default: ResourceKey }>
> = {
  en: () => import("./locales/en.json"),
  zh: () => import("./locales/zh.json"),
};

const inFlightLoads = new Map<Language, Promise<ResourceKey>>();

const loadLocaleResource = (language: Language): Promise<ResourceKey> => {
  const existing = inFlightLoads.get(language);
  if (existing) return existing;
  const promise = LOCALE_LOADERS[language]()
    .then((module) => module.default)
    .finally(() => {
      inFlightLoads.delete(language);
    });
  inFlightLoads.set(language, promise);
  return promise;
};

const hasPopulatedBundle = (language: Language): boolean => {
  if (!i18n.hasResourceBundle(language, "translation")) return false;
  const bundle = i18n.getResourceBundle(language, "translation") as
    | Record<string, unknown>
    | undefined;
  return Boolean(bundle && Object.keys(bundle).length > 0);
};

export const ensureLocaleLoaded = async (language: Language): Promise<void> => {
  if (hasPopulatedBundle(language)) return;
  const resource = await loadLocaleResource(language);
  i18n.addResourceBundle(language, "translation", resource, true, true);
};

const localeBackend: BackendModule = {
  type: "backend",
  init() {},
  read(language, _namespace, callback) {
    if (!isLanguage(language)) {
      callback(null, {});
      return;
    }
    loadLocaleResource(language)
      .then((resource) => callback(null, resource))
      .catch((error) => callback(error as Error, null));
  },
};

const getInitialLanguage = (): Language => {
  if (typeof window !== "undefined") {
    try {
      const stored = window.localStorage.getItem("language");
      if (isLanguage(stored)) {
        return stored;
      }
    } catch (error) {
      console.warn("[i18n] Failed to read stored language preference", error);
    }
  }

  const navigatorLang =
    typeof navigator !== "undefined"
      ? (navigator.language?.toLowerCase() ??
        navigator.languages?.[0]?.toLowerCase())
      : undefined;

  return languageFromLocale(navigatorLang ?? "");
};

const initialLanguage = getInitialLanguage();

syncDocumentLanguage(initialLanguage);
i18n.on("languageChanged", syncDocumentLanguage);

export const i18nReady: Promise<void> = i18n
  .use(localeBackend)
  .use(initReactI18next)
  .init({
    lng: initialLanguage,
    fallbackLng: "en",
    load: "currentOnly",
    partialBundledLanguages: true,

    interpolation: {
      escapeValue: false,
    },

    react: {
      useSuspense: false,
    },

    debug: false,
  })
  .then(async () => {
    await ensureLocaleLoaded(initialLanguage);
    if (initialLanguage !== "en") {
      await ensureLocaleLoaded("en");
    }
  });

export const syncLanguageFromSettings = async (
  language?: string | null,
): Promise<void> => {
  if (!isLanguage(language)) return;

  await i18nReady;
  await ensureLocaleLoaded(language);
  if (i18n.language !== language) {
    await i18n.changeLanguage(language);
  }

  try {
    if (window.localStorage.getItem("language") !== language) {
      window.localStorage.setItem("language", language);
    }
  } catch (error) {
    console.warn("[i18n] Failed to persist language preference", error);
  }
};

export default i18n;
