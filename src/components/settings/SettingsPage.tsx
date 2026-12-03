import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from "react";
import {
  Database,
  Folder,
  FolderOpen,
  Loader2,
  Route,
  SlidersHorizontal,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { settingsApi, type AppId } from "@/lib/api";
import { useSettingsQuery } from "@/lib/query";
import type { SettingsSection } from "@/lib/navigation";
import { AppPageHeader } from "@/components/shell/AppPageHeader";
import { ImportExportSection } from "@/components/settings/ImportExportSection";
import { BackupListSection } from "@/components/settings/BackupListSection";
import { RoutingSection } from "@/components/settings/sections/RoutingSection";
import { LogConfigPanel } from "@/components/settings/LogConfigPanel";
import { GeneralSection } from "@/components/settings/sections/GeneralSection";
import { AppConfigSection } from "@/components/settings/sections/AppConfigSection";
import { SettingsBlock, SettingsBody } from "@/components/settings/SettingsLayout";
import { useSettings } from "@/hooks/useSettings";
import { useImportExport } from "@/hooks/useImportExport";
import type { SettingsFormState } from "@/hooks/useSettings";
import { isTextEditableTarget } from "@/utils/domUtils";

const SECTION_ICON: Record<
  SettingsSection,
  ComponentType<{ className?: string; strokeWidth?: number | string }>
> = {
  general: SlidersHorizontal,
  routing: Route,
  appConfig: Folder,
  data: Database,
};

interface SettingsPageProps {
  section: SettingsSection;
  appConfigScrollTarget?: AppId;
  onImportSuccess?: () => void | Promise<void>;
  onOpenApp: (app: AppId) => void;
}

/**
 * CC Switch Pure 设置页：4 个精简分组（通用 / 代理与路由 / 配置目录 / 数据）。
 */
export function SettingsPage({
  section,
  appConfigScrollTarget,
  onImportSuccess,
  onOpenApp,
}: SettingsPageProps) {
  const { t } = useTranslation();
  const {
    settings,
    isLoading,
    isSaving,
    appConfigDir,
    initialAppConfigDir,
    resolvedDirs,
    updateSettings,
    updateDirectory,
    updateAppConfigDir,
    browseDirectory,
    browseAppConfigDir,
    resetDirectory,
    resetAppConfigDir,
    saveSettings,
    autoSaveSettings,
    requiresRestart,
    acknowledgeRestart,
  } = useSettings({
    loadDirectories: section === "appConfig",
    loadMetadata: false,
  });
  const { data: savedSettings } = useSettingsQuery();

  const {
    selectedFile,
    status: importStatus,
    errorMessage,
    backupId,
    isImporting,
    selectImportFile,
    importConfig,
    exportConfig,
    clearSelection,
    resetStatus,
  } = useImportExport({ onImportSuccess });

  const [showRestartPrompt, setShowRestartPrompt] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    resetStatus();
  }, [resetStatus]);

  useEffect(() => {
    if (requiresRestart) {
      setShowRestartPrompt(true);
    }
  }, [requiresRestart]);

  useLayoutEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [section]);

  const hasSettings = !!settings;
  useEffect(() => {
    if (section !== "appConfig" || !appConfigScrollTarget || !hasSettings)
      return;

    const container = scrollRef.current;
    if (!container) return;

    let highlight: Animation | undefined;
    let frame = 0;
    const inputListeners = new AbortController();
    const cancelNavigation = () => {
      cancelAnimationFrame(frame);
      highlight?.cancel();
      inputListeners.abort();
    };
    const handleScrollKey = (event: KeyboardEvent) => {
      if (
        !isTextEditableTarget(event.target) &&
        [
          "ArrowUp",
          "ArrowDown",
          "PageUp",
          "PageDown",
          "Home",
          "End",
          " ",
        ].includes(event.key)
      ) {
        cancelNavigation();
      }
    };
    const inputOptions = {
      capture: true,
      passive: true,
      signal: inputListeners.signal,
    };
    for (const event of ["wheel", "touchstart", "pointerdown"]) {
      container.addEventListener(event, cancelNavigation, inputOptions);
    }
    window.addEventListener("keydown", handleScrollKey, inputOptions);

    frame = requestAnimationFrame(() => {
      const target = container.querySelector<HTMLElement>(
        `#app-config-${appConfigScrollTarget}`,
      );
      if (!target) {
        inputListeners.abort();
        return;
      }

      const viewportTop =
        container.getBoundingClientRect().top + container.clientTop;
      const viewportBottom = viewportTop + container.clientHeight;
      const targetRect = target.getBoundingClientRect();
      const topDelta = targetRect.top - viewportTop - 8;
      const bottomDelta = targetRect.bottom - viewportBottom + 8;
      const delta =
        topDelta < 0 && bottomDelta < 0
          ? Math.max(topDelta, bottomDelta)
          : topDelta > 0 && bottomDelta > 0
            ? Math.min(topDelta, bottomDelta)
            : 0;
      const startTop = container.scrollTop;
      const endTop = Math.max(
        0,
        Math.min(
          startTop + delta,
          container.scrollHeight - container.clientHeight,
        ),
      );

      const flashTarget = () => {
        highlight = target.animate?.(
          [
            { boxShadow: "0 0 0 2px transparent" },
            { boxShadow: "0 0 0 2px hsl(var(--ring))" },
            { boxShadow: "0 0 0 2px transparent" },
          ],
          { duration: 650, iterations: 2, easing: "ease-in-out" },
        );
        if (highlight) {
          highlight.onfinish = () => inputListeners.abort();
        } else {
          inputListeners.abort();
        }
      };
      const prefersReducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      if (startTop === endTop || prefersReducedMotion) {
        container.scrollTop = endTop;
        flashTarget();
        return;
      }

      const startedAt = performance.now();
      let expectedTop = startTop;
      const scrollToTarget = (now: number) => {
        if (container.scrollTop !== expectedTop) {
          cancelNavigation();
          return;
        }
        const progress = Math.min((now - startedAt) / 350, 1);
        const eased = 1 - (1 - progress) ** 3;
        container.scrollTop = startTop + (endTop - startTop) * eased;
        expectedTop = container.scrollTop;
        if (progress < 1) {
          frame = requestAnimationFrame(scrollToTarget);
        } else {
          flashTarget();
        }
      };
      frame = requestAnimationFrame(scrollToTarget);
    });

    return cancelNavigation;
  }, [section, appConfigScrollTarget, hasSettings]);

  const afterSave = useCallback(() => {
    acknowledgeRestart();
  }, [acknowledgeRestart]);

  const handleSave = useCallback(async () => {
    try {
      const result = await saveSettings(undefined, { silent: false });
      if (!result) return;
      if (result.requiresRestart) {
        setShowRestartPrompt(true);
        return;
      }
      afterSave();
    } catch (error) {
      console.error("[SettingsPage] Failed to save settings", error);
    }
  }, [afterSave, saveSettings]);

  const handleRestartLater = useCallback(() => {
    setShowRestartPrompt(false);
    afterSave();
  }, [afterSave]);

  const handleRestartNow = useCallback(async () => {
    setShowRestartPrompt(false);
    if (import.meta.env.DEV) {
      toast.success(t("settings.devModeRestartHint"), { closeButton: true });
      afterSave();
      return;
    }

    try {
      await settingsApi.restart();
    } catch (error) {
      console.error("[SettingsPage] Failed to restart app", error);
      toast.error(t("settings.restartFailed"));
    } finally {
      afterSave();
    }
  }, [afterSave, t]);

  const handleRevealLogFile = useCallback(async () => {
    try {
      await settingsApi.revealAppLogFile();
    } catch (error) {
      console.error("[SettingsPage] Failed to reveal log file", error);
      toast.error(
        t("settings.advanced.logConfig.openLogFailed", {
          error: String(error),
        }),
      );
    }
  }, [t]);

  const handleAutoSave = useCallback(
    async (updates: Partial<SettingsFormState>): Promise<boolean> => {
      if (!settings) return false;
      const previousValues = Object.fromEntries(
        Object.keys(updates).map((key) => [
          key,
          settings[key as keyof SettingsFormState],
        ]),
      ) as Partial<SettingsFormState>;
      updateSettings(updates);
      try {
        await autoSaveSettings(updates);
        return true;
      } catch (error) {
        console.error("[SettingsPage] Failed to autosave settings", error);
        updateSettings(previousValues);
        toast.error(
          t("settings.saveFailedGeneric", {
            defaultValue: "保存失败，请重试",
          }),
        );
        return false;
      }
    },
    [autoSaveSettings, settings, t, updateSettings],
  );

  const isBusy = useMemo(() => isLoading && !settings, [isLoading, settings]);
  const SectionIcon = SECTION_ICON[section];

  const renderSection = () => {
    if (!settings) return null;
    switch (section) {
      case "general":
        return (
          <GeneralSection settings={settings} onAutoSave={handleAutoSave} />
        );
      case "routing":
        return <RoutingSection onOpenApp={onOpenApp} />;
      case "appConfig":
        return (
          <AppConfigSection
            settings={settings}
            savedSettings={savedSettings}
            appConfigDir={appConfigDir}
            initialAppConfigDir={initialAppConfigDir}
            resolvedDirs={resolvedDirs}
            isSaving={isSaving}
            onAutoSave={handleAutoSave}
            onDirectoryChange={updateDirectory}
            onAppConfigDirChange={updateAppConfigDir}
            onBrowseDirectory={browseDirectory}
            onBrowseAppConfigDir={browseAppConfigDir}
            onResetDirectory={resetDirectory}
            onResetAppConfigDir={resetAppConfigDir}
            onSaveDirectories={handleSave}
          />
        );
      case "data":
        return (
          <>
            <SettingsBlock
              title={t("settings.advanced.data.title")}
              help={{
                title: t("settings.advanced.data.title"),
                body: t("settings.advanced.data.description"),
              }}
            >
              <div className="rounded-panel border border-border bg-surface p-5">
                <ImportExportSection
                  status={importStatus}
                  selectedFile={selectedFile}
                  errorMessage={errorMessage}
                  backupId={backupId}
                  isImporting={isImporting}
                  onSelectFile={selectImportFile}
                  onImport={importConfig}
                  onExport={exportConfig}
                  onClear={clearSelection}
                />
              </div>
            </SettingsBlock>
            <SettingsBlock
              title={t("settings.advanced.backup.title")}
              help={{
                title: t("settings.advanced.backup.title"),
                body: t("settings.advanced.backup.description"),
              }}
            >
              <div className="rounded-panel border border-border bg-surface p-5">
                <BackupListSection
                  backupIntervalHours={settings.backupIntervalHours}
                  backupRetainCount={settings.backupRetainCount}
                  backupMaxTotalMb={settings.backupMaxTotalMb}
                  onSettingsChange={(updates) => handleAutoSave(updates)}
                />
              </div>
            </SettingsBlock>
            <SettingsBlock
              title={t("settings.advanced.logConfig.title")}
              help={{
                title: t("settings.advanced.logConfig.title"),
                body: t("settings.advanced.logConfig.description"),
              }}
              actions={
                <Button
                  variant="neutral"
                  size="compact"
                  onClick={() => void handleRevealLogFile()}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  {t("settings.advanced.logConfig.openLog")}
                </Button>
              }
            >
              <div className="rounded-panel border border-border bg-surface p-5">
                <LogConfigPanel />
              </div>
            </SettingsBlock>
          </>
        );
    }
  };

  return (
    <>
      <AppPageHeader
        icon={<SectionIcon className="h-5 w-5" strokeWidth={1.5} />}
        title={t(`settings.sections.${section}`)}
      />
      <div
        ref={scrollRef}
        id="main-content"
        className="min-h-0 flex-1 overflow-y-auto scroll-stable"
      >
        {isBusy ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-fg-3" />
          </div>
        ) : (
          <SettingsBody>{renderSection()}</SettingsBody>
        )}
      </div>

      <Dialog
        open={showRestartPrompt}
        onOpenChange={(open) => !open && handleRestartLater()}
      >
        <DialogContent zIndex="alert" className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("settings.restartRequired")}</DialogTitle>
          </DialogHeader>
          <div className="px-6">
            <p className="text-body text-fg-2">
              {t("settings.restartRequiredMessage")}
            </p>
          </div>
          <DialogFooter>
            <Button
              variant="neutral"
              size="regular"
              onClick={handleRestartLater}
            >
              {t("settings.restartLater")}
            </Button>
            <Button
              variant="solid"
              size="regular"
              onClick={() => void handleRestartNow()}
            >
              {t("settings.restartNow")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
