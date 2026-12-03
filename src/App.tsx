import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { invoke } from "@tauri-apps/api/core";
import { useQueryClient } from "@tanstack/react-query";
import { Folder, Plus, Search } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Provider } from "@/types";
import { providersQueryOptions, useProvidersQuery } from "@/lib/query/queries";
import { useSettingsQuery } from "@/lib/query/settings";
import { providersApi } from "@/lib/api/providers";
import { piApi } from "@/lib/api/pi";
import { settingsApi } from "@/lib/api/settings";
import type { AppId, ProviderSwitchEvent } from "@/lib/api";
import type { ProviderEditorSave } from "@/lib/api/providers";
import { useProviderActions } from "@/hooks/useProviderActions";
import { useProxyStatus } from "@/hooks/useProxyStatus";
import { useTauriEvent } from "@/hooks/useTauriEvent";
import { useUsageEventBridge } from "@/hooks/useUsageEventBridge";
import { syncModelsDevPricingOnStartup } from "@/lib/modelsDevAutoSync";
import { piKeys } from "@/lib/query/pi";
import { zcodeKeys } from "@/hooks/useZcode";
import type { AppTypeFilter } from "@/types/usage";
import { ProviderList } from "@/components/providers/ProviderList";
import { extractErrorMessage } from "@/utils/errorUtils";
import { isTextEditableTarget } from "@/utils/domUtils";
import { setZoom, stepZoom } from "@/lib/interfacePrefs";
import { deepClone } from "@/utils/deepClone";
import { isLinux, isMac, isWindows } from "@/lib/platform";
import {
  APP_STORAGE_KEY,
  readStoredView,
  storeView,
  type SettingsSection,
  type View,
} from "@/lib/navigation";
import { Sidebar } from "@/components/shell/Sidebar";
import {
  AppPageHeader,
  WindowControlsContext,
} from "@/components/shell/AppPageHeader";
import { WindowControls } from "@/components/shell/WindowControls";
import { APP_DISPLAY_NAME, AppGlyph } from "@/components/shell/AppGlyph";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { discardUnsavedChanges, hasUnsavedChanges } from "@/lib/unsavedChanges";
import { SwitchModePanel } from "@/components/providers/mode/SwitchModePanel";
import { proxyApi } from "@/lib/api/proxy";
import type { AppMode, StartupAttachFailure } from "@/types/proxy";
import { FirstRunNoticeDialog } from "@/components/FirstRunNoticeDialog";
import { Button } from "@/components/ui/button";
import { HoverTip } from "@/components/ui/hover-tip";
import { EditProviderHost } from "@/components/providers/EditProviderHost";
import { preloadOnIdle } from "@/lib/preloadOnIdle";
import { useCreateEditProviderStore } from "@/components/providers/editProviderStore";
import { APP_IDS, appHas } from "@/config/appSpecs";

const loadAddProviderDialog = () =>
  import("@/components/providers/AddProviderDialog");
const AddProviderDialog = lazy(() =>
  loadAddProviderDialog().then((m) => ({
    default: m.AddProviderDialog,
  })),
);
const SettingsPage = lazy(() =>
  import("@/components/settings/SettingsPage").then((m) => ({
    default: m.SettingsPage,
  })),
);
const UsagePage = lazy(() =>
  import("@/components/usage/UsagePage").then((m) => ({
    default: m.UsagePage,
  })),
);

function PageLoading() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="flex flex-1 items-center justify-center text-sm text-fg-2"
    >
      {t("common.loading")}
    </div>
  );
}

const getInitialApp = (): AppId => {
  const saved = localStorage.getItem(APP_STORAGE_KEY) as AppId | null;
  if (saved && APP_IDS.includes(saved)) {
    return saved;
  }
  return "claude";
};

function App() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const [activeApp, setActiveApp] = useState<AppId>(getInitialApp);
  const [currentView, setCurrentView] = useState<View>(readStoredView);
  const [usageAppFilter, setUsageAppFilter] = useState<AppTypeFilter>("all");
  const [settingsSection, setSettingsSection] =
    useState<SettingsSection>("general");
  const [appConfigScrollTarget, setAppConfigScrollTarget] = useState<AppId>();
  const settingsReturnViewRef = useRef<View>("providers");
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [hasOpenedAdd, setHasOpenedAdd] = useState(false);
  useEffect(() => {
    if (isAddOpen) setHasOpenedAdd(true);
  }, [isAddOpen]);

  const [providerSearchOpen, setProviderSearchOpen] = useState(false);
  const [connectionStatusSlot, setConnectionStatusSlot] =
    useState<HTMLDivElement | null>(null);
  useEffect(() => {
    setProviderSearchOpen(false);
  }, [activeApp, currentView]);

  const [providerModeView, setProviderModeView] = useState<{
    app: AppId;
    view: AppMode;
  } | null>(null);
  const [formModeView, setFormModeView] = useState<AppMode>();
  const handleProviderModeViewChange = useCallback(
    (app: AppId, view: AppMode) => setProviderModeView({ app, view }),
    [],
  );

  useEffect(() => {
    storeView(currentView);
  }, [currentView]);

  const { data: settingsData } = useSettingsQuery();
  const useAppWindowControls =
    isWindows() || (isLinux() && (settingsData?.useAppWindowControls ?? false));

  // Prefetch the sibling app's provider list on startup
  const providersPrefetchedRef = useRef(false);
  useEffect(() => {
    if (!settingsData || providersPrefetchedRef.current) return;
    providersPrefetchedRef.current = true;
    for (const app of APP_IDS) {
      if (app !== activeApp) {
        void queryClient.prefetchQuery(providersQueryOptions(app));
      }
    }
  }, [settingsData, activeApp, queryClient]);

  // Surface startup proxy attach failures once
  const [startupFailures, setStartupFailures] = useState<
    StartupAttachFailure[]
  >([]);
  useEffect(() => {
    proxyApi
      .takeStartupAttachFailures()
      .then((failures) => {
        if (failures?.length) setStartupFailures(failures);
      })
      .catch(() => undefined);
  }, []);

  const editProviderStore = useCreateEditProviderStore();
  useEffect(() => preloadOnIdle(loadAddProviderDialog), []);
  useEffect(() => {
    return preloadOnIdle(() => {
      void syncModelsDevPricingOnStartup().catch((error) => {
        console.warn("[models.dev] Startup pricing sync failed", error);
      });
    });
  }, []);
  useUsageEventBridge();
  const [deleteTarget, setDeleteTarget] = useState<Provider | null>(null);
  const [removeTarget, setRemoveTarget] = useState<Provider | null>(null);

  const mainScrollRef = useRef<HTMLElement>(null);
  const providerScrollContainerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (currentView !== "providers") return;
    for (const container of [
      mainScrollRef.current,
      providerScrollContainerRef.current,
    ]) {
      if (container) {
        container.scrollTop = 0;
        container.scrollLeft = 0;
      }
    }
  }, [activeApp, currentView]);

  const { isRunning: isProxyRunning, takeoverStatus } = useProxyStatus();
  const modeAppId = appHas(activeApp, "routeMode") ? activeApp : null;
  const currentModeView =
    modeAppId !== null && providerModeView?.app === activeApp
      ? providerModeView.view
      : undefined;
  const openAddProvider = (modeView: AppMode | undefined) => {
    setFormModeView(modeView);
    setIsAddOpen(true);
  };
  const isCurrentAppTakeoverActive = modeAppId
    ? takeoverStatus?.[modeAppId] || false
    : false;

  const { data, isLoading, refetch } = useProvidersQuery(activeApp, {
    isProxyRunning: modeAppId !== null && isProxyRunning,
  });
  const providers = useMemo(() => data?.providers ?? {}, [data]);
  const currentProviderId = data?.currentProviderId ?? "";
  const {
    addProvider,
    updateProvider,
    switchProvider,
    deleteProvider,
    removeFromLiveConfig,
  } = useProviderActions(
    activeApp,
    isProxyRunning && isCurrentAppTakeoverActive,
  );

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let active = true;

    const setupListener = async () => {
      try {
        const off = await providersApi.onSwitched(
          async (event: ProviderSwitchEvent) => {
            await queryClient.invalidateQueries({
              queryKey: ["providers", event.appType],
            });
          },
        );
        if (!active) {
          off();
          return;
        }
        unsubscribe = off;
      } catch (error) {
        console.error("[App] Failed to subscribe provider switch event", error);
      }
    };

    void setupListener();
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [queryClient]);

  useTauriEvent<{ appType: string; providerName: string }>(
    "proxy-official-warning",
    (payload) => {
      toast.warning(
        t("notifications.proxyOfficialWarning", {
          name: payload.providerName,
          defaultValue: `当前供应商 ${payload.providerName} 是官方供应商，建议切换到第三方供应商后再使用代理接管`,
        }),
        { duration: 8000 },
      );
    },
  );

  useTauriEvent<{ appType: AppId; origin: string }>(
    "proxy-loopback-hijacked",
    (payload) => {
      const app = APP_DISPLAY_NAME[payload.appType] ?? payload.appType;
      toast.warning(
        t("notifications.proxyLoopbackHijacked", {
          app,
          origin: payload.origin,
        }),
        { duration: 15000 },
      );
    },
  );

  useEffect(() => {
    if (!settingsData) return;
    const syncWindowDecorations = async () => {
      try {
        await getCurrentWindow().setDecorations(!useAppWindowControls);
      } catch (error) {
        console.error("[App] Failed to update window decorations", error);
      }
    };
    void syncWindowDecorations();
  }, [useAppWindowControls, settingsData]);

  useEffect(() => {
    if (!isLinux() || !useAppWindowControls) return;

    const win = getCurrentWindow();
    let active = true;
    let revision = 0;
    let canResize = false;
    let nativeScale = 1;
    const unlisteners: (() => void)[] = [];
    let cursor:
      | {
          target: HTMLElement | SVGElement;
          value: string;
          priority: string;
          applied: string;
        }
      | undefined;
    const restoreCursor = () => {
      if (
        cursor &&
        cursor.target.style.cursor === cursor.applied &&
        cursor.target.style.getPropertyPriority("cursor") === "important"
      ) {
        cursor.target.style.setProperty(
          "cursor",
          cursor.value,
          cursor.priority,
        );
      }
      cursor = undefined;
    };
    const refresh = async () => {
      const current = ++revision;
      canResize = false;
      restoreCursor();
      try {
        const [maximized, fullscreen, resizable, scale] = await Promise.all([
          win.isMaximized(),
          win.isFullscreen(),
          win.isResizable(),
          win.scaleFactor(),
        ]);
        if (active && current === revision) {
          canResize = resizable && !maximized && !fullscreen;
          nativeScale = scale;
        }
      } catch (error) {
        console.error("[App] Failed to read window resize state", error);
      }
    };
    const edgeCursor = ({ clientX: x, clientY: y }: MouseEvent) => {
      if (
        !canResize ||
        x < 0 ||
        y < 0 ||
        x >= window.innerWidth ||
        y >= window.innerHeight
      ) {
        return "";
      }
      const inset = (5 * nativeScale * nativeScale) / window.devicePixelRatio;
      const horizontal =
        x < inset ? -1 : x >= window.innerWidth - inset ? 1 : 0;
      const vertical = y < inset ? -1 : y >= window.innerHeight - inset ? 1 : 0;
      if (horizontal && vertical) {
        return horizontal === vertical ? "nwse-resize" : "nesw-resize";
      }
      return horizontal ? "ew-resize" : vertical ? "ns-resize" : "";
    };
    const onMouseMove = (event: MouseEvent) => {
      const value = edgeCursor(event);
      const target = event.target;
      if (
        !value ||
        !(target instanceof HTMLElement || target instanceof SVGElement)
      ) {
        restoreCursor();
        return;
      }
      if (cursor?.target !== target) {
        restoreCursor();
        cursor = {
          target,
          value: target.style.cursor,
          priority: target.style.getPropertyPriority("cursor"),
          applied: "",
        };
      }
      if (cursor.applied !== value) {
        cursor.applied = value;
        target.style.setProperty("cursor", value, "important");
      }
    };
    const onMouseDown = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const drag = event.target.getAttribute("data-tauri-drag-region");
      if (
        event.button === 0 &&
        drag !== null &&
        drag !== "false" &&
        edgeCursor(event)
      ) {
        event.stopPropagation();
      }
    };

    document.addEventListener("mousemove", onMouseMove, true);
    document.addEventListener("mousedown", onMouseDown, true);
    document.documentElement.addEventListener("mouseleave", restoreCursor);
    window.addEventListener("blur", restoreCursor);
    for (const listener of [
      win.onResized(refresh),
      win.onScaleChanged(refresh),
    ]) {
      void listener
        .then((unlisten) => {
          if (active) unlisteners.push(unlisten);
          else unlisten();
        })
        .catch((error) =>
          console.error("[App] Failed to listen for window resize", error),
        );
    }
    void refresh();
    return () => {
      active = false;
      unlisteners.forEach((unlisten) => unlisten());
      document.removeEventListener("mousemove", onMouseMove, true);
      document.removeEventListener("mousedown", onMouseDown, true);
      document.documentElement.removeEventListener("mouseleave", restoreCursor);
      window.removeEventListener("blur", restoreCursor);
      restoreCursor();
    };
  }, [useAppWindowControls]);

  useEffect(() => {
    const checkMigration = async () => {
      try {
        const migrated = await invoke<boolean>("get_migration_result");
        if (migrated) {
          toast.success(
            t("migration.success", { defaultValue: "配置迁移成功" }),
            { closeButton: true },
          );
        }
      } catch (error) {
        console.error("[App] Failed to check migration result:", error);
      }
    };
    void checkMigration();
  }, [t]);

  const currentViewRef = useRef(currentView);
  useEffect(() => {
    currentViewRef.current = currentView;
  }, [currentView]);

  const closeProviderPanels = () => {
    setIsAddOpen(false);
    editProviderStore.close();
  };

  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const confirmLeave = (proceed: () => void) => {
    if (!hasUnsavedChanges()) return false;
    setPendingLeave(() => proceed);
    return true;
  };

  const openSettings = (
    section: SettingsSection = "general",
    appConfigTarget?: AppId,
  ) => {
    if (confirmLeave(() => openSettings(section, appConfigTarget))) return;
    closeProviderPanels();
    if (currentViewRef.current !== "settings") {
      settingsReturnViewRef.current = currentViewRef.current;
    }
    setSettingsSection(section);
    setAppConfigScrollTarget(appConfigTarget);
    setCurrentView("settings");
  };

  const exitSettings = () => {
    setCurrentView(settingsReturnViewRef.current);
  };

  const selectApp = (app: AppId) => {
    if (confirmLeave(() => selectApp(app))) return;
    closeProviderPanels();
    setActiveApp(app);
    localStorage.setItem(APP_STORAGE_KEY, app);
    setCurrentView("providers");
  };

  const openUsage = (appFilter: AppTypeFilter = "all") => {
    if (confirmLeave(() => openUsage(appFilter))) return;
    closeProviderPanels();
    setUsageAppFilter(appFilter);
    setCurrentView("usage");
  };

  const openSettingsRef = useRef(openSettings);
  openSettingsRef.current = openSettings;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key === ",") {
        event.preventDefault();
        openSettingsRef.current("general");
        return;
      }
      if (mod && !event.altKey) {
        if (event.key === "=" || event.key === "+") {
          event.preventDefault();
          stepZoom(1);
          return;
        }
        if (event.key === "-") {
          event.preventDefault();
          stepZoom(-1);
          return;
        }
        if (event.key === "0") {
          event.preventDefault();
          setZoom(1);
          return;
        }
      }

      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.body.style.overflow === "hidden") return;
      if (isTextEditableTarget(event.target)) return;

      if (currentViewRef.current === "settings") {
        event.preventDefault();
        setCurrentView(settingsReturnViewRef.current);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const handleOpenWebsite = async (url: string) => {
    try {
      await settingsApi.openExternal(url);
    } catch (error) {
      const detail =
        extractErrorMessage(error) ||
        t("notifications.openLinkFailed", {
          defaultValue: "链接打开失败",
        });
      toast.error(detail);
    }
  };

  const handleEditProvider = async ({
    provider,
    originalId,
    editorSave,
  }: {
    provider: Provider;
    originalId?: string;
    editorSave?: ProviderEditorSave;
  }) => {
    await updateProvider(provider, originalId, editorSave);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteProvider(deleteTarget.id);
    } catch {
      // handled by mutation
    }
    setDeleteTarget(null);
  };

  const handleConfirmRemoveFromConfig = async () => {
    if (!removeTarget) return;
    try {
      await removeFromLiveConfig(removeTarget);
    } catch {
      // handled by mutation
    }
    setRemoveTarget(null);
  };

  const handleDuplicateProvider = async (provider: Provider) => {
    const newSortIndex =
      provider.sortIndex !== undefined ? provider.sortIndex + 1 : undefined;

    const duplicatedProvider: Omit<Provider, "id" | "createdAt"> & {
      providerKey?: string;
    } = {
      name: `${provider.name} copy`,
      settingsConfig: deepClone(provider.settingsConfig),
      websiteUrl: provider.websiteUrl,
      category: provider.category,
      sortIndex: newSortIndex,
      meta: provider.meta ? deepClone(provider.meta) : undefined,
      icon: provider.icon,
      iconColor: provider.iconColor,
    };

    let addToLive = true;
    if (appHas(activeApp, "additive")) {
      const taken = new Set(Object.keys(providers));
      if (activeApp === "zcode") {
        const liveIds = await queryClient
          .fetchQuery({
            queryKey: zcodeKeys.liveProviderIds,
            queryFn: () => providersApi.getZCodeLiveProviderIds(),
          })
          .catch(() => [] as string[]);
        liveIds.forEach((id) => taken.add(id));
        addToLive = false;
      } else if (activeApp === "pi") {
        const state = await queryClient
          .fetchQuery({
            queryKey: piKeys.currentState("pi"),
            queryFn: () => piApi.getCurrentState(),
          })
          .catch(() => null);
        state?.liveProviderIds?.forEach((id) => taken.add(id));
        addToLive = false;
      }
      const baseKey = `${provider.id}-copy`;
      let candidate = baseKey;
      let suffix = 2;
      while (taken.has(candidate)) {
        candidate = `${baseKey}-${suffix}`;
        suffix += 1;
      }
      duplicatedProvider.providerKey = candidate;
    }

    if (provider.sortIndex !== undefined) {
      const updates = Object.values(providers)
        .filter(
          (p) =>
            p.sortIndex !== undefined &&
            p.sortIndex >= newSortIndex! &&
            p.id !== provider.id,
        )
        .map((p) => ({
          id: p.id,
          sortIndex: p.sortIndex! + 1,
        }));

      if (updates.length > 0) {
        try {
          await providersApi.updateSortOrder(updates, activeApp);
        } catch (error) {
          console.error("[App] Failed to update sort order", error);
          toast.error(
            t("provider.sortUpdateFailed", {
              defaultValue: "排序更新失败",
            }),
          );
          return;
        }
      }
    }

    await addProvider(duplicatedProvider, { addToLive });
  };

  const handleImportSuccess = async () => {
    try {
      await queryClient.invalidateQueries({
        queryKey: ["providers"],
        refetchType: "all",
      });
      await queryClient.refetchQueries({
        queryKey: ["providers"],
        type: "all",
      });
    } catch (error) {
      console.error("[App] Failed to refresh providers after import", error);
      await refetch();
    }
  };

  const listCallbacks = {
    onEdit: (provider: Provider) =>
      editProviderStore.open(provider, currentModeView),
    onDelete: (provider: Provider) => setDeleteTarget(provider),
    onDuplicate: handleDuplicateProvider,
    onOpenWebsite: handleOpenWebsite,
    onCreate: () => openAddProvider(currentModeView),
    searchOpen: providerSearchOpen,
    onSearchOpenChange: setProviderSearchOpen,
  };

  const startupFailure = startupFailures.find(
    (failure) => failure.appType === activeApp,
  );

  const renderContent = () => {
    if (currentView === "settings") {
      return (
        <SettingsPage
          section={settingsSection}
          appConfigScrollTarget={appConfigScrollTarget}
          onImportSuccess={handleImportSuccess}
          onOpenApp={selectApp}
        />
      );
    }

    if (currentView === "usage") {
      return (
        <UsagePage
          initialAppType={usageAppFilter}
          onOpenRoutingSettings={() => openSettings("routing")}
        />
      );
    }

    return (
      <>
        <AppPageHeader
          variant="app"
          icon={<AppGlyph app={activeApp} size={20} badgeClassName="bg-app" />}
          title={APP_DISPLAY_NAME[activeApp]}
          truncateTitle
          titleExtra={
            modeAppId !== null ? (
              <div
                ref={setConnectionStatusSlot}
                className="ms-2 flex min-w-0 max-w-[280px] items-center"
              />
            ) : undefined
          }
          actions={
            <>
              {(settingsData?.showProviderSearch ?? true) && (
                <HoverTip
                  content={t("provider.searchButtonTip", {
                    shortcut: isMac() ? "⌘F" : "Ctrl+F",
                  })}
                >
                  <Button
                    variant="quiet"
                    size="icon-compact"
                    className="h-8 w-8"
                    aria-label={t("provider.searchAriaLabel")}
                    aria-pressed={providerSearchOpen}
                    onClick={() => setProviderSearchOpen((open) => !open)}
                  >
                    <Search className="h-4 w-4" />
                  </Button>
                </HoverTip>
              )}
              <HoverTip content={t("appPage.configDirectory")}>
                <Button
                  variant="quiet"
                  size="icon-compact"
                  className="h-8 w-8"
                  aria-label={t("appPage.configDirectory")}
                  onClick={() => openSettings("appConfig", activeApp)}
                >
                  <Folder className="h-4 w-4" />
                </Button>
              </HoverTip>
              <Button
                variant="solid"
                size="regular"
                onClick={() => openAddProvider(currentModeView)}
              >
                <Plus className="h-4 w-4" />
                {t("provider.addProvider")}
              </Button>
            </>
          }
        />
        {modeAppId !== null ? (
          <SwitchModePanel
            key={modeAppId}
            app={modeAppId}
            statusSlot={connectionStatusSlot}
            providers={providers}
            currentProviderId={currentProviderId}
            isLoading={isLoading}
            scrollRef={providerScrollContainerRef}
            onSwitch={switchProvider}
            onOpenRoutingSettings={() => openSettings("routing")}
            onViewChange={handleProviderModeViewChange}
            startupFailure={startupFailure}
            onDismissStartupFailure={() =>
              setStartupFailures((list) =>
                list.filter((failure) => failure.appType !== activeApp),
              )
            }
            {...listCallbacks}
          />
        ) : (
          <div
            ref={providerScrollContainerRef}
            id="main-content"
            className="min-h-0 flex-1 overflow-y-auto px-6 pb-8 pt-2"
          >
            <div className="mx-auto max-w-[960px]">
              <ProviderList
                providers={providers}
                currentProviderId={currentProviderId}
                appId={activeApp}
                isLoading={isLoading}
                onSwitch={switchProvider}
                onRemoveFromConfig={
                  appHas(activeApp, "additive")
                    ? (provider) => setRemoveTarget(provider)
                    : undefined
                }
                {...listCallbacks}
              />
            </div>
          </div>
        )}
      </>
    );
  };

  return (
    <WindowControlsContext.Provider
      value={useAppWindowControls ? <WindowControls /> : null}
    >
      <div className="flex h-screen overflow-hidden bg-app text-fg-1 selection:bg-action/25">
        <Sidebar
          activeApp={activeApp}
          view={currentView}
          settingsSection={settingsSection}
          onSelectApp={selectApp}
          onOpenUsage={() => openUsage("all")}
          onOpenSettings={(section) => openSettings(section ?? "general")}
          onSelectSettingsSection={(section) => {
            setAppConfigScrollTarget(undefined);
            setSettingsSection(section);
          }}
          onExitSettings={exitSettings}
        />
        <main
          ref={mainScrollRef}
          id="content-area"
          className="relative isolate flex min-w-0 flex-1 flex-col overflow-hidden bg-app"
        >
          <div
            key={
              currentView === "settings"
                ? "settings"
                : currentView === "usage"
                  ? "usage"
                  : "app"
            }
            className="flex min-h-0 flex-1 flex-col"
          >
            <Suspense fallback={<PageLoading />}>{renderContent()}</Suspense>
          </div>
        </main>
      </div>

      <Suspense fallback={null}>
        {(isAddOpen || hasOpenedAdd) && (
          <AddProviderDialog
            open={isAddOpen}
            onOpenChange={setIsAddOpen}
            appId={activeApp}
            onSubmit={addProvider}
            modeView={formModeView}
          />
        )}

        <EditProviderHost
          store={editProviderStore}
          appId={activeApp}
          onSubmit={handleEditProvider}
          isProxyTakeover={isCurrentAppTakeoverActive}
          currentProviderId={currentProviderId}
        />
      </Suspense>

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        title={t("confirm.deleteProvider")}
        message={
          deleteTarget
            ? t("confirm.deleteProviderMessage", { name: deleteTarget.name })
            : ""
        }
        variant="destructive"
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        isOpen={Boolean(removeTarget)}
        title={t("confirm.removeProvider")}
        message={
          removeTarget
            ? t("confirm.removeProviderMessage", { name: removeTarget.name })
            : ""
        }
        onConfirm={() => void handleConfirmRemoveFromConfig()}
        onCancel={() => setRemoveTarget(null)}
      />

      <ConfirmDialog
        isOpen={pendingLeave !== null}
        title={t("common.unsavedLeaveTitle")}
        message={t("common.unsavedLeaveMessage")}
        confirmText={t("common.unsavedLeaveConfirm")}
        cancelText={t("common.unsavedLeaveCancel")}
        zIndex="top"
        onConfirm={() => {
          const proceed = pendingLeave;
          setPendingLeave(null);
          discardUnsavedChanges();
          proceed?.();
        }}
        onCancel={() => setPendingLeave(null)}
      />

      <FirstRunNoticeDialog />
    </WindowControlsContext.Provider>
  );
}

export default App;
