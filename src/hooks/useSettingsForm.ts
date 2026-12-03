import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSettingsQuery } from "@/lib/query";
import {
  DEFAULT_LANGUAGE,
  isLanguage,
  normalizeLanguageTag,
  type Language,
} from "@/i18n/languages";
import type { Settings } from "@/types";
import { sanitizeDirectoryFields } from "@/config/directoryApps";

export type SettingsFormState = Omit<Settings, "language"> & {
  language: Language;
};

const isChineseTag = (normalized: string): boolean =>
  normalized === "zh" || normalized.startsWith("zh-");

const normalizeLanguage = (lang?: string | null): Language => {
  if (!lang) return DEFAULT_LANGUAGE;
  const normalized = normalizeLanguageTag(lang);
  if (isChineseTag(normalized)) return "zh";
  return isLanguage(normalized) ? normalized : DEFAULT_LANGUAGE;
};

const isSupportedLanguage = (lang?: string | null): boolean => {
  if (!lang) return false;
  const normalized = normalizeLanguageTag(lang);
  return isLanguage(normalized) || isChineseTag(normalized);
};

function normalizeSettings(
  data: Settings,
  readPersistedLanguage: () => Language,
): SettingsFormState {
  return {
    ...data,
    useAppWindowControls: data.useAppWindowControls ?? false,
    preserveCodexOfficialAuthOnSwitch:
      data.preserveCodexOfficialAuthOnSwitch ?? false,
    syncCodexDesktopModel: data.syncCodexDesktopModel ?? true,
    codexStackClassicTools: data.codexStackClassicTools ?? true,
    sessionAutoSyncEnabled: data.sessionAutoSyncEnabled ?? true,
    ...sanitizeDirectoryFields(data),
    language: normalizeLanguage(data.language ?? readPersistedLanguage()),
  };
}

export interface UseSettingsFormResult {
  settings: SettingsFormState | null;
  isLoading: boolean;
  initialLanguage: Language;
  updateSettings: (updates: Partial<SettingsFormState>) => void;
  resetSettings: (serverData: Settings | null) => void;
  readPersistedLanguage: () => Language;
  syncLanguage: (lang: Language) => void;
}

export function useSettingsForm(): UseSettingsFormResult {
  const { i18n } = useTranslation();
  const i18nRef = useRef(i18n);
  i18nRef.current = i18n;
  const { data, isLoading } = useSettingsQuery();

  const readPersistedLanguage = useCallback((): Language => {
    if (typeof window !== "undefined") {
      const stored = window.localStorage.getItem("language");
      if (isSupportedLanguage(stored)) {
        return normalizeLanguage(stored);
      }
    }
    return normalizeLanguage(i18nRef.current.language);
  }, []);

  const savedSettings = useMemo(
    () => (data ? normalizeSettings(data, readPersistedLanguage) : null),
    [data, readPersistedLanguage],
  );
  const [settingsState, setSettingsState] = useState(savedSettings);
  const initialLanguageRef = useRef(
    savedSettings?.language ?? DEFAULT_LANGUAGE,
  );

  const syncLanguage = useCallback((lang: Language) => {
    const current = normalizeLanguage(i18nRef.current.language);
    if (current !== lang) {
      void i18nRef.current.changeLanguage(lang);
    }
  }, []);

  useEffect(() => {
    if (!savedSettings) return;
    setSettingsState(savedSettings);
    initialLanguageRef.current = savedSettings.language;
    syncLanguage(savedSettings.language);
  }, [savedSettings, syncLanguage]);

  const updateSettings = useCallback(
    (updates: Partial<SettingsFormState>) => {
      setSettingsState((prev) => {
        const base =
          prev ??
          ({
            useAppWindowControls: false,
            preserveCodexOfficialAuthOnSwitch: false,
            syncCodexDesktopModel: true,
            codexStackClassicTools: true,
            sessionAutoSyncEnabled: true,
            language: readPersistedLanguage(),
          } as SettingsFormState);

        const next: SettingsFormState = {
          ...base,
          ...updates,
        };

        if (updates.language) {
          const normalized = normalizeLanguage(updates.language);
          next.language = normalized;
          syncLanguage(normalized);
        }

        return next;
      });
    },
    [readPersistedLanguage, syncLanguage],
  );

  const resetSettings = useCallback(
    (serverData: Settings | null) => {
      if (!serverData) return;

      setSettingsState(normalizeSettings(serverData, readPersistedLanguage));
      syncLanguage(initialLanguageRef.current);
    },
    [readPersistedLanguage, syncLanguage],
  );

  return {
    settings: settingsState,
    isLoading,
    initialLanguage: initialLanguageRef.current,
    updateSettings,
    resetSettings,
    readPersistedLanguage,
    syncLanguage,
  };
}
