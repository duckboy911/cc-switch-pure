import { useTranslation } from "react-i18next";
import { Monitor, Moon, Sun } from "lucide-react";
import type { SettingsFormState } from "@/hooks/useSettings";
import { LANGUAGES, type Language } from "@/i18n/languages";
import { useTheme } from "@/components/theme-provider";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isLinux, isMac } from "@/lib/platform";
import {
  setDensity,
  setZoom,
  useInterfacePrefs,
  ZOOM_LEVELS,
  type Density,
  type ZoomLevel,
} from "@/lib/interfacePrefs";
import {
  SettingsBlock,
  SettingsCard,
  SettingsRow,
  SettingsSwitchRow,
} from "@/components/settings/SettingsLayout";

interface GeneralSectionProps {
  settings: SettingsFormState;
  onAutoSave: (updates: Partial<SettingsFormState>) => Promise<boolean>;
}

export function GeneralSection({ settings, onAutoSave }: GeneralSectionProps) {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const { density, zoom } = useInterfacePrefs();

  return (
    <>
      <SettingsBlock title={t("settings.general.appearance")}>
        <SettingsCard>
          <SettingsRow
            label={t("settings.language")}
            control={
              <Select
                value={settings.language}
                onValueChange={(value) =>
                  void onAutoSave({ language: value as Language })
                }
              >
                <SelectTrigger
                  className="w-[160px]"
                  aria-label={t("settings.language")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LANGUAGES.map((language) => (
                    <SelectItem key={language.id} value={language.id}>
                      {t(language.labelKey)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          />
          <SettingsRow
            label={t("settings.theme")}
            control={
              <SegmentedControl
                size="sm"
                aria-label={t("settings.theme")}
                value={theme}
                onValueChange={setTheme}
                items={[
                  {
                    value: "system",
                    label: t("settings.themeSystem"),
                    icon: Monitor,
                  },
                  {
                    value: "light",
                    label: t("settings.themeLight"),
                    icon: Sun,
                  },
                  {
                    value: "dark",
                    label: t("settings.themeDark"),
                    icon: Moon,
                  },
                ]}
              />
            }
          />
          <SettingsRow
            label={t("settings.general.density")}
            help={{
              title: t("settings.general.density"),
              body: t("settings.general.densityHelp"),
            }}
            control={
              <SegmentedControl<Density>
                size="sm"
                aria-label={t("settings.general.density")}
                value={density}
                onValueChange={setDensity}
                items={[
                  {
                    value: "compact",
                    label: t("settings.general.densityCompact"),
                  },
                  {
                    value: "comfortable",
                    label: t("settings.general.densityComfortable"),
                  },
                ]}
              />
            }
          />
          <SettingsRow
            label={t("settings.general.zoom")}
            help={{
              title: t("settings.general.zoom"),
              body: t("settings.general.zoomHelp", {
                shortcut: isMac() ? "⌘" : "Ctrl",
              }),
            }}
            control={
              <SegmentedControl<`${ZoomLevel}`>
                size="sm"
                aria-label={t("settings.general.zoom")}
                value={`${zoom}`}
                onValueChange={(value) => setZoom(Number(value) as ZoomLevel)}
                items={ZOOM_LEVELS.map((level) => ({
                  value: `${level}` as const,
                  label: `${Math.round(level * 100)}%`,
                }))}
              />
            }
          />
        </SettingsCard>
      </SettingsBlock>

      <SettingsBlock title={t("settings.general.sidebarAndHeader")}>
        <SettingsCard>
          <SettingsSwitchRow
            label={t("settings.appVisibility.showProviderSearch")}
            help={{
              title: t("settings.appVisibility.showProviderSearch"),
              body: t("settings.appVisibility.showProviderSearchDescription"),
            }}
            checked={settings.showProviderSearch ?? true}
            onCheckedChange={(value) =>
              void onAutoSave({ showProviderSearch: value })
            }
          />
          {isLinux() && (
            <SettingsSwitchRow
              label={t("settings.useAppWindowControls")}
              help={{
                title: t("settings.useAppWindowControls"),
                body: t("settings.useAppWindowControlsDescription"),
              }}
              checked={!!settings.useAppWindowControls}
              onCheckedChange={(value) =>
                void onAutoSave({ useAppWindowControls: value })
              }
            />
          )}
        </SettingsCard>
      </SettingsBlock>
    </>
  );
}
