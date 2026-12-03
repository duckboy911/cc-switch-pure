import { CSS } from "@dnd-kit/utilities";
import { DndContext, closestCenter, type Modifier } from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Download, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import type { Provider } from "@/types";
import type { AppId } from "@/lib/api";
import { providersApi } from "@/lib/api/providers";
import {
  extractErrorMessage,
  translatePiProviderMutationError,
} from "@/utils/errorUtils";
import { useDragSort } from "@/hooks/useDragSort";
import { ProviderCard } from "@/components/providers/ProviderCard";
import { ProviderEmptyState } from "@/components/providers/ProviderEmptyState";
import {
  DshAccountBanner,
  DshAccountCard,
  accountName as dshAccountName,
  useDshAccountStatus,
} from "@/components/providers/DshAccount";
import { UnreadableEntriesNotice } from "@/components/common/UnreadableEntriesNotice";
import { Notice } from "@/components/ui/notice";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/help-tip";
import { cn } from "@/lib/utils";
import { isTextEditableTarget } from "@/utils/domUtils";
import { extractProviderBaseUrl } from "@/utils/codexConfigUtils";
import { appHas } from "@/config/appSpecs";
import { APP_DISPLAY_NAME } from "@/components/shell/AppGlyph";
import {
  invalidatePiProviderCaches,
  usePiCurrentState,
} from "@/lib/query/pi";
import {
  invalidateZcodeProviderCaches,
  useZcodeLiveProviderIds,
} from "@/hooks/useZcode";
import {
  buildAdditiveSections,
  buildSwitchSections,
  type CardPresentation,
  type ProviderSection,
  type SwitchModeInput,
} from "@/components/providers/presentation";

/** 切换式应用（Claude Code / Codex）的模式状态和动作，由供应商页传入。 */
export type SwitchModeProps = Omit<SwitchModeInput, "app" | "t" | "providers">;

const verticalDragModifiers: Modifier[] = [
  ({ transform }) => ({ ...transform, x: 0 }),
];

interface ProviderListProps {
  providers: Record<string, Provider>;
  currentProviderId: string;
  appId: AppId;
  onSwitch: (provider: Provider) => void;
  onEdit: (provider: Provider) => void;
  onDelete: (provider: Provider) => void;
  /** 累加式应用（Pi / DeepSeek Harness / ZCode）从 live 配置移除（不删库记录） */
  onRemoveFromConfig?: (provider: Provider) => void;
  onDuplicate: (provider: Provider) => void;
  onOpenWebsite: (url: string) => void;
  onCreate?: () => void;
  /** 切换式应用必传：按模式 tab 算卡片 */
  switchMode?: SwitchModeProps;
  isLoading?: boolean;
  /** 搜索面板开关由页头按钮控制时传入；不传则列表自己管（只能 ⌘F 打开） */
  searchOpen?: boolean;
  onSearchOpenChange?: (open: boolean) => void;
  /** 模式行右端给搜索框留的位置（null＝位置还没挂上，先不画） */
  searchSlot?: HTMLElement | null;
}

export function ProviderList({
  providers,
  currentProviderId,
  appId,
  onSwitch,
  onEdit,
  onDelete,
  onRemoveFromConfig,
  onDuplicate,
  onOpenWebsite,
  onCreate,
  switchMode,
  isLoading = false,
  searchOpen,
  onSearchOpenChange,
  searchSlot,
}: ProviderListProps) {
  const { t } = useTranslation();
  const { sortedProviders, sensors, handleDragEnd } = useDragSort(
    providers,
    appId,
  );

  const queryClient = useQueryClient();

  const {
    data: zcodeLiveIds,
    isPending: isZcodeLiveIdsPending,
    error: zcodeLiveIdsError,
  } = useZcodeLiveProviderIds(appId === "zcode");

  const {
    data: piCurrentState,
    isSuccess: isPiCurrentStateSuccess,
    isPending: isPiCurrentStatePending,
    isError: isPiCurrentStateError,
    error: piCurrentStateError,
  } = usePiCurrentState(appHas(appId, "piFamily"), "pi");

  const isPiStateReady = !appHas(appId, "piFamily") || isPiCurrentStateSuccess;

  const isLiveMembershipPending =
    (appId === "zcode" && isZcodeLiveIdsPending) ||
    (appHas(appId, "piFamily") && isPiCurrentStatePending);

  const isInConfig = useCallback(
    (provider: Provider): boolean => {
      switch (appId) {
        case "dsh":
          return provider.meta?.liveConfigManaged === true;
        case "zcode":
          return zcodeLiveIds?.includes(provider.id) ?? false;
        case "pi":
          return isPiStateReady
            ? (piCurrentState?.enabledProviderIds.includes(provider.id) ??
                false)
            : false;
        default:
          return true;
      }
    },
    [appId, zcodeLiveIds, isPiStateReady, piCurrentState],
  );

  const removeFromLiveMutation = useMutation({
    mutationFn: async (provider: Provider) => {
      await providersApi.removeFromLiveConfig(provider.id, appId);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["providers", appId] });
      if (appId === "zcode") {
        await invalidateZcodeProviderCaches(queryClient);
      }
      toast.success(
        t("notifications.removeFromConfigSuccess", {
          defaultValue: "已从配置移除",
        }),
        { closeButton: true },
      );
    },
    onError: (error: unknown) => {
      const rawDetail = extractErrorMessage(error);
      const detail =
        (appHas(appId, "piFamily")
          ? translatePiProviderMutationError(rawDetail, t)
          : "") ||
        rawDetail ||
        t("common.unknown");
      toast.error(
        t("notifications.removeFromConfigFailed", {
          defaultValue: "从配置移除失败: {{error}}",
          error: detail,
        }),
      );
    },
    onSettled: async () => {
      if (appHas(appId, "piFamily")) {
        await invalidatePiProviderCaches(queryClient, appId);
      }
    },
  });

  const handleRemoveFromConfig = useCallback(
    (provider: Provider) => {
      if (onRemoveFromConfig) {
        onRemoveFromConfig(provider);
      } else {
        removeFromLiveMutation.mutate(provider);
      }
    },
    [onRemoveFromConfig, removeFromLiveMutation],
  );

  const importMutation = useMutation({
    mutationFn: async (): Promise<boolean> => {
      if (appId === "zcode") {
        return (await providersApi.importZCodeFromLive()) > 0;
      }
      return providersApi.importDefault(appId);
    },
    onSuccess: (imported) => {
      if (imported) {
        queryClient.invalidateQueries({ queryKey: ["providers", appId] });
        if (appId === "zcode") {
          void invalidateZcodeProviderCaches(queryClient);
        }
        toast.success(t("provider.importCurrentDescription"));
      } else {
        toast.info(t("provider.noProviders"));
      }
    },
    onError: (error: unknown) => {
      toast.error(extractErrorMessage(error) || t("settings.importFailed"));
      queryClient.invalidateQueries({ queryKey: ["providers", appId] });
    },
  });

  const [searchTerm, setSearchTerm] = useState("");
  const [innerSearchOpen, setInnerSearchOpen] = useState(false);
  const isSearchOpen = searchOpen ?? innerSearchOpen;
  const setIsSearchOpen = onSearchOpenChange ?? setInnerSearchOpen;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const focusSearch = useCallback(() => {
    const input = searchInputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.select();
    input.scrollIntoView?.({ block: "nearest" });
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;

      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === "f") {
        if (isTextEditableTarget(document.activeElement)) return;
        event.preventDefault();
        if (isSearchOpen) {
          focusSearch();
        } else {
          setIsSearchOpen(true);
        }
        return;
      }

      if (key === "escape") {
        setIsSearchOpen(false);
      }
    };

    globalThis.addEventListener("keydown", handleKeyDown);
    return () => globalThis.removeEventListener("keydown", handleKeyDown);
  }, [setIsSearchOpen, isSearchOpen, focusSearch]);

  useEffect(() => {
    if (isSearchOpen) {
      const frame = requestAnimationFrame(focusSearch);
      return () => cancelAnimationFrame(frame);
    }
  }, [isSearchOpen, focusSearch]);

  const searchIndex = useMemo(
    () =>
      sortedProviders.map((provider) => ({
        provider,
        text: [
          provider.name,
          provider.notes,
          provider.websiteUrl,
          extractProviderBaseUrl(provider.settingsConfig),
        ]
          .filter(Boolean)
          .join("\n")
          .toLowerCase(),
      })),
    [sortedProviders],
  );

  const searchKeyword = isSearchOpen ? searchTerm.trim().toLowerCase() : "";

  const dshAccountQuery = useDshAccountStatus(appId === "dsh");
  const dshAccount = dshAccountQuery.data;
  const dshAccountCard =
    appId === "dsh" && dshAccount?.signedIn ? dshAccount : null;
  const showDshAccountCard = Boolean(
    dshAccountCard &&
      (!searchKeyword ||
        ["deepseek", dshAccountName(dshAccountCard, "")]
          .join("\n")
          .toLowerCase()
          .includes(searchKeyword)),
  );
  const showDshSignInBanner =
    appId === "dsh" && !dshAccountCard && !dshAccountQuery.isPending;

  const filteredProviders = useMemo(() => {
    const keyword = searchKeyword;
    if (!keyword) return sortedProviders;
    return searchIndex
      .filter((entry) => entry.text.includes(keyword))
      .map((entry) => entry.provider);
  }, [searchKeyword, searchIndex, sortedProviders]);

  const sections = useMemo<ProviderSection[]>(() => {
    if (switchMode) {
      const known = new Set(sortedProviders.map((p) => p.id));
      return buildSwitchSections({
        ...switchMode,
        app: appId,
        t,
        providers: filteredProviders,
        routeProvider: sortedProviders.find((p) => p.id === switchMode.routeId),
        queue: switchMode.queue.filter((id) => known.has(id)),
      });
    }
    if (appHas(appId, "additive")) {
      return buildAdditiveSections({
        app: appId,
        t,
        providers: filteredProviders,
        isInConfig,
        piStateUnavailable: appHas(appId, "piFamily") && !isPiStateReady,
        extraAdded: showDshAccountCard ? 1 : 0,
        actions: {
          add: onSwitch,
          remove: handleRemoveFromConfig,
        },
      });
    }
    const none = () => undefined;
    return buildSwitchSections({
      app: appId,
      t,
      providers: filteredProviders,
      active: "direct",
      view: "direct",
      directId: currentProviderId || null,
      routeId: null,
      failoverOn: false,
      queue: [],
      stackMembers: new Map(),
      routingReason: () => "",
      serviceRunning: false,
      actions: {
        switchDirect: onSwitch,
        needsRouteDialog: onSwitch,
        exitAndUse: onSwitch,
        routeTo: none,
        queueAdd: none,
        queueRemove: none,
        queueMove: none,
        stackAdd: none,
        stackRemove: none,
        stackSetDefault: none,
      },
    });
  }, [
    switchMode,
    appId,
    t,
    sortedProviders,
    filteredProviders,
    currentProviderId,
    onSwitch,
    isInConfig,
    isPiStateReady,
    showDshAccountCard,
    handleRemoveFromConfig,
  ]);

  const piStateRawError =
    appHas(appId, "piFamily") && isPiCurrentStateError
      ? extractErrorMessage(piCurrentStateError)
      : "";
  const piStateError =
    translatePiProviderMutationError(piStateRawError, t) || piStateRawError;
  const piStateErrorNotice =
    appHas(appId, "piFamily") && isPiCurrentStateError ? (
      <Notice
        tone="warning"
        title={t(`${appId}.current.readFailed`, {
          defaultValue: "无法读取 Pi 当前配置",
        })}
      >
        {t(`${appId}.current.stateUnavailableHint`)}
        {piStateError ? ` ${piStateError}` : ""}
      </Notice>
    ) : null;

  const liveIdsError = appId === "zcode" ? zcodeLiveIdsError : null;
  const liveIdsErrorMessage = liveIdsError
    ? extractErrorMessage(liveIdsError)
    : "";
  const liveConfigErrorNotice = liveIdsError ? (
    <Notice
      tone="warning"
      title={t("provider.liveConfigReadFailed", {
        app: t(`apps.${appId}`, { defaultValue: APP_DISPLAY_NAME[appId] }),
        defaultValue: "无法读取 {{app}} 配置文件",
      })}
    >
      {t("provider.liveConfigReadFailedHint", {
        defaultValue: "修好配置文件之前，添加、移除供应商都会失败。",
      })}
      {liveIdsErrorMessage ? ` ${liveIdsErrorMessage}` : ""}
    </Notice>
  ) : null;

  const unreadableNotice = (
    <UnreadableEntriesNotice
      queryKey={["providers", appId, "unreadable"]}
      load={() => providersApi.getUnreadable(appId)}
      remove={(id) => providersApi.delete(id, appId)}
      invalidate={[["providers", appId]]}
    />
  );

  if (isLoading || (isLiveMembershipPending && sortedProviders.length > 0)) {
    return (
      <div className="space-y-2">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className="h-[60px] w-full rounded-panel border border-dashed border-border bg-subtle"
          />
        ))}
      </div>
    );
  }

  if (sortedProviders.length === 0 && !dshAccountCard) {
    return (
      <div className="space-y-4">
        {piStateErrorNotice}
        {liveConfigErrorNotice}
        {showDshSignInBanner && <DshAccountBanner />}
        {unreadableNotice}
        <ProviderEmptyState
          appId={appId}
          onCreate={appHas(appId, "piFamily") ? undefined : onCreate}
          onImport={
            appHas(appId, "piFamily") || appId === "dsh"
              ? undefined
              : () => importMutation.mutate()
          }
        />
      </div>
    );
  }

  const renderCard = (provider: Provider, presentation: CardPresentation) => (
    <SortableProviderCard
      key={`${appId}:${provider.id}`}
      provider={provider}
      appId={appId}
      presentation={presentation}
      onEdit={onEdit}
      onDelete={onDelete}
      onDuplicate={onDuplicate}
      onOpenWebsite={onOpenWebsite}
    />
  );

  const searchField = (
    <AnimatePresence>
      {isSearchOpen && (
        <motion.div
          key="provider-search"
          initial={{ opacity: 0, x: 8 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 8 }}
          transition={{ duration: 0.15, ease: "easeOut" }}
          className="relative flex w-64 min-w-[10rem] shrink items-center"
        >
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-3" />
          <Input
            ref={searchInputRef}
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder={t("provider.searchPlaceholder", {
              defaultValue: "Search name, notes, or URL...",
            })}
            aria-label={t("provider.searchAriaLabel", {
              defaultValue: "Search providers",
            })}
            title={`${t("provider.searchScopeHint", {
              defaultValue:
                "Matches provider name, notes, website, and API address.",
            })} ${t("provider.searchCloseHint", {
              defaultValue: "Press Esc to close",
            })}`}
            className={searchTerm ? "pe-[5.5rem] ps-8" : "pe-9 ps-8"}
          />
          {searchTerm && (
            <Button
              variant="quiet"
              size="compact"
              className="absolute end-8 top-1/2 h-6 -translate-y-1/2 px-1.5"
              onClick={() => setSearchTerm("")}
            >
              {t("common.clear", { defaultValue: "Clear" })}
            </Button>
          )}
          <Button
            variant="quiet"
            size="icon-compact"
            className="absolute end-1 top-1/2 h-6 w-6 -translate-y-1/2"
            onClick={() => setIsSearchOpen(false)}
            aria-label={t("provider.searchCloseAriaLabel", {
              defaultValue: "Close provider search",
            })}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </motion.div>
      )}
    </AnimatePresence>
  );

  const renderSectionTitle = (section: ProviderSection) => (
    <div className="flex items-center gap-1 text-caption font-semibold text-fg-2">
      <h2 className="m-0 text-caption font-semibold">{section.title}</h2>
      {section.help && (
        <HelpTip title={section.help.title}>{section.help.body}</HelpTip>
      )}
      {section.note && (
        <span className="ms-1 font-normal text-fg-3">{section.note}</span>
      )}
    </div>
  );

  const hostedSearch = searchSlot !== undefined;
  const leadSection = sections[0];
  const liftLeadTitle =
    !hostedSearch &&
    Boolean(leadSection?.title) &&
    (filteredProviders.length > 0 || showDshAccountCard);
  const showZcodeImportButton = appId === "zcode";
  const showListHeader =
    !hostedSearch &&
    (Boolean(leadSection?.title) || isSearchOpen || showZcodeImportButton);

  return (
    <div className="space-y-4">
      {piStateErrorNotice}
      {liveConfigErrorNotice}
      {showDshSignInBanner && <DshAccountBanner />}
      {unreadableNotice}
      {searchSlot && createPortal(searchField, searchSlot)}
      {showListHeader && (
        <div
          className={cn(
            "flex min-h-8 items-center gap-3",
            liftLeadTitle && "-mb-2",
          )}
        >
          <div className="min-w-0 flex-1">
            {liftLeadTitle && renderSectionTitle(leadSection)}
          </div>
          {showZcodeImportButton && (
            <Button
              type="button"
              variant="outline"
              size="compact"
              disabled={importMutation.isPending}
              onClick={() => importMutation.mutate()}
              className="gap-1.5"
            >
              <Download className="h-3.5 w-3.5" />
              {t("provider.importCurrent")}
            </Button>
          )}
          {searchField}
        </div>
      )}

      {filteredProviders.length === 0 && !showDshAccountCard ? (
        <div className="rounded-panel border border-dashed border-border px-6 py-8 text-center text-body text-fg-2">
          {t("provider.noSearchResults", {
            defaultValue: "No providers match your search.",
          })}
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          modifiers={verticalDragModifiers}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          {sections.map((section, index) => (
            <section key={section.key} className="space-y-2">
              {section.title && !(index === 0 && liftLeadTitle) && (
                <div className="pt-1">{renderSectionTitle(section)}</div>
              )}
              {section.key === "added" &&
                showDshAccountCard &&
                dshAccountCard && (
                  <DshAccountCard
                    status={dshAccountCard}
                    isFetching={dshAccountQuery.isFetching}
                    onRefresh={() => void dshAccountQuery.refetch()}
                  />
                )}
              {section.items.length === 0 &&
              section.emptyText &&
              !(section.key === "added" && showDshAccountCard) ? (
                <div className="rounded-panel border border-dashed border-border px-4 py-3 text-caption text-fg-3">
                  {section.emptyText}
                </div>
              ) : (
                <SortableContext
                  items={section.items.map((item) => item.provider.id)}
                  strategy={verticalListSortingStrategy}
                >
                  <div className="space-y-2">
                    {section.items.map((item) =>
                      renderCard(item.provider, item.presentation),
                    )}
                  </div>
                </SortableContext>
              )}
            </section>
          ))}
        </DndContext>
      )}
    </div>
  );
}

interface SortableProviderCardProps {
  provider: Provider;
  appId: AppId;
  presentation: CardPresentation;
  onEdit: (provider: Provider) => void;
  onDelete: (provider: Provider) => void;
  /** 累加式应用（Pi / DeepSeek Harness / ZCode）从 live 配置移除（不删库记录） */
  onRemoveFromConfig?: (provider: Provider) => void;
  onDuplicate: (provider: Provider) => void;
  onOpenWebsite: (url: string) => void;
}

function SortableProviderCard(props: SortableProviderCardProps) {
  const {
    setNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: props.provider.id });

  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    position: "relative",
    zIndex: isDragging ? 10 : undefined,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <ProviderCard
        {...props}
        dragHandleProps={{ attributes, listeners, isDragging }}
      />
    </div>
  );
}
