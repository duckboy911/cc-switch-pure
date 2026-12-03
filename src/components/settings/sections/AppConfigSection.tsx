import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, RefreshCw } from "lucide-react";
import type {
  ResolvedDirectories,
  SettingsFormState,
} from "@/hooks/useSettings";
import type { Settings } from "@/types";
import { settingsApi } from "@/lib/api";
import { toast } from "@/lib/toast";
import { extractErrorMessage } from "@/utils/errorUtils";
import { Button } from "@/components/ui/button";
import { DirectoryInput } from "@/components/settings/DirectorySettings";
import {
  DIRECTORY_APP,
  DIRECTORY_APPS,
  type DirectoryAppId,
  sanitizeDir,
} from "@/config/directoryApps";
import { APP_DISPLAY_NAME, AppGlyph } from "@/components/shell/AppGlyph";
import {
  SettingsBlock,
  SettingsCard,
  SettingsRow,
  SettingsSwitchRow,
} from "@/components/settings/SettingsLayout";

interface AppConfigSectionProps {
  settings: SettingsFormState;
  savedSettings?: Settings;
  appConfigDir?: string;
  initialAppConfigDir?: string;
  resolvedDirs: ResolvedDirectories;
  isSaving: boolean;
  onAutoSave: (updates: Partial<SettingsFormState>) => Promise<boolean>;
  onDirectoryChange: (app: DirectoryAppId, value?: string) => void;
  onAppConfigDirChange: (value?: string) => void;
  onBrowseDirectory: (app: DirectoryAppId) => Promise<void>;
  onBrowseAppConfigDir: () => Promise<void>;
  onResetDirectory: (app: DirectoryAppId) => Promise<void>;
  onResetAppConfigDir: () => Promise<void>;
  onSaveDirectories: () => Promise<void>;
}

/**
 * 设置 → 配置目录：Claude Code、Codex 以及 CC Switch Pure 自身的数据目录覆盖。
 */
export function AppConfigSection({
  settings,
  savedSettings,
  appConfigDir,
  initialAppConfigDir,
  resolvedDirs,
  isSaving,
  onAutoSave,
  onDirectoryChange,
  onAppConfigDirChange,
  onBrowseDirectory,
  onBrowseAppConfigDir,
  onResetDirectory,
  onResetAppConfigDir,
  onSaveDirectories,
}: AppConfigSectionProps) {
  const { t } = useTranslation();
  const [syncingCodexDesktop, setSyncingCodexDesktop] = useState(false);

  const handleSyncCodexDesktop = async () => {
    setSyncingCodexDesktop(true);
    try {
      const report = await settingsApi.syncCodexDesktopModelState();
      if (!report.desktopDetected) {
        toast.info(
          t("settings.syncCodexDesktopModelNotDetected", {
            model: report.model,
          }),
        );
      } else if (report.warnings.length > 0) {
        toast.warning(
          t("settings.syncCodexDesktopModelPartialWarning", {
            model: report.model,
            warning: report.warnings.join("; "),
          }),
        );
      } else {
        toast.success(
          t("settings.syncCodexDesktopModelSuccess", {
            model: report.model,
          }),
        );
      }
    } catch (error) {
      toast.error(
        t("settings.syncCodexDesktopModelFailed", {
          error: extractErrorMessage(error),
        }),
      );
    } finally {
      setSyncingCodexDesktop(false);
    }
  };

  const isDirty = (app: DirectoryAppId) => {
    const { field } = DIRECTORY_APP[app];
    return sanitizeDir(settings[field]) !== sanitizeDir(savedSettings?.[field]);
  };

  const appConfigDirty =
    sanitizeDir(appConfigDir) !== sanitizeDir(initialAppConfigDir);

  const saveButton = (dirty: boolean) =>
    dirty ? (
      <Button
        variant="solid"
        size="compact"
        disabled={isSaving}
        onClick={() => void onSaveDirectories()}
      >
        {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {t("common.save")}
      </Button>
    ) : null;

  const blockTitle = (app: DirectoryAppId) => (
    <span className="flex items-center gap-2">
      <AppGlyph app={app} size={16} badgeClassName="bg-app" />
      {APP_DISPLAY_NAME[app]}
    </span>
  );

  return (
    <>
      {DIRECTORY_APPS.map(({ app }) => (
        <SettingsBlock
          key={app}
          id={`app-config-${app}`}
          className="rounded-panel"
          title={blockTitle(app)}
          actions={saveButton(isDirty(app))}
        >
          <SettingsCard>
            {app === "codex" && (
              <>
                <SettingsSwitchRow
                  label={t("settings.preserveCodexOfficialAuthOnSwitch")}
                  help={{
                    title: t("settings.preserveCodexOfficialAuthOnSwitch"),
                    body: t(
                      "settings.preserveCodexOfficialAuthOnSwitchDescription",
                    ),
                  }}
                  checked={settings.preserveCodexOfficialAuthOnSwitch ?? false}
                  onCheckedChange={(value) =>
                    void onAutoSave({
                      preserveCodexOfficialAuthOnSwitch: value,
                    })
                  }
                />
                <SettingsSwitchRow
                  label={t("settings.syncCodexDesktopModel")}
                  help={{
                    title: t("settings.syncCodexDesktopModel"),
                    body: t("settings.syncCodexDesktopModelDescription"),
                  }}
                  checked={settings.syncCodexDesktopModel ?? true}
                  onCheckedChange={(value) =>
                    void onAutoSave({ syncCodexDesktopModel: value })
                  }
                />
                <SettingsRow
                  label={t("settings.syncCodexDesktopModelNow")}
                  help={{
                    title: t("settings.syncCodexDesktopModelNow"),
                    body: t("settings.syncCodexDesktopModelNowDescription"),
                  }}
                  control={
                    <Button
                      variant="neutral"
                      size="compact"
                      disabled={syncingCodexDesktop}
                      onClick={() => void handleSyncCodexDesktop()}
                    >
                      {syncingCodexDesktop ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      {t("settings.syncCodexDesktopModelAction")}
                    </Button>
                  }
                />
              </>
            )}
            <SettingsRow
              label={t("settings.appConfig.configDir")}
              help={{
                title: t("settings.appConfig.configDir"),
                body: t("settings.configDirectoryDescription"),
              }}
            >
              <DirectoryInput
                label=""
                value={settings[DIRECTORY_APP[app].field]}
                resolvedValue={resolvedDirs[app]}
                placeholder={t(DIRECTORY_APP[app].placeholderKey)}
                onChange={(value) => onDirectoryChange(app, value)}
                onBrowse={() => onBrowseDirectory(app)}
                onReset={() => onResetDirectory(app)}
              />
            </SettingsRow>
          </SettingsCard>
        </SettingsBlock>
      ))}

      <SettingsBlock
        title={t("settings.data.location")}
        actions={saveButton(appConfigDirty)}
      >
        <SettingsCard>
          <SettingsRow
            label={t("settings.appConfigDir")}
            help={{
              title: t("settings.appConfigDir"),
              body: t("settings.appConfigDirDescription"),
            }}
          >
            <DirectoryInput
              label=""
              value={appConfigDir}
              resolvedValue={resolvedDirs.appConfig}
              placeholder={t("settings.browsePlaceholderApp")}
              onChange={onAppConfigDirChange}
              onBrowse={onBrowseAppConfigDir}
              onReset={onResetAppConfigDir}
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsBlock>
    </>
  );
}
