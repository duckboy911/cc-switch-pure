import { useRef, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { getVersion } from "@tauri-apps/api/app";
import {
  ArrowLeft,
  ChartColumn,
  ChevronsLeft,
  ChevronsRight,
  Database,
  Folder,
  Layers,
  Route,
  Settings,
  SlidersHorizontal,
} from "lucide-react";
import type { AppId } from "@/lib/api";
import { APP_IDS } from "@/config/appSpecs";
import type { SettingsSection, View } from "@/lib/navigation";
import { isAppPage } from "@/lib/navigation";
import { useSidebarCollapsed } from "@/hooks/useSidebarCollapsed";
import { useSidebarStatus, type AppNavStatus } from "@/hooks/useSidebarStatus";
import { useMoneyFormat } from "@/hooks/useMoneyFormat";
import { useSettingsQuery } from "@/lib/query/settings";
import {
  fmtInt,
  formatHitRatePercent,
  formatTokensCompact,
  getLocaleFromLanguage,
  getResolvedLang,
  resolveSidebarToday,
  type SidebarTodayItem,
} from "@/components/usage/format";
import { HoverTip } from "@/components/ui/hover-tip";
import { DRAG_REGION_ATTR, DRAG_REGION_STYLE, isMac } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { APP_DISPLAY_NAME, AppGlyph } from "./AppGlyph";

const NO_DRAG = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

type IconComponent = ComponentType<{ className?: string }>;

interface SidebarProps {
  activeApp: AppId;
  view: View;
  settingsSection: SettingsSection;
  onSelectApp: (app: AppId) => void;
  onOpenUsage: () => void;
  onOpenSettings: (section?: SettingsSection) => void;
  onSelectSettingsSection: (section: SettingsSection) => void;
  onExitSettings: () => void;
}

type DirectoryProps = SidebarProps & { collapsed: boolean };

/**
 * CC Switch Pure 侧栏：
 * - 品牌头：Precision Toggle 标志 (/logo.svg) + CC Switch Pure
 * - 应用列表：Claude Code / Codex / Pi / DeepSeek Harness / ZCode
 * - 全局页：用量统计（含今日用量摘要）
 * - 底部：本地代理状态指示器（点击直达代理设置）+ 设置按钮
 */
export function Sidebar(props: SidebarProps) {
  const { t } = useTranslation();
  const navRef = useRef<HTMLElement>(null);
  const { collapsed, toggle, width } = useSidebarCollapsed(navRef);
  const inSettings = props.view === "settings";

  return (
    <nav
      ref={navRef}
      aria-label={t("nav.mainLabel")}
      className={cn(
        "relative flex h-full shrink-0 flex-col overflow-hidden whitespace-nowrap border-e border-border bg-sidebar text-body text-fg-1",
      )}
      style={{ width }}
    >
      <a
        href="#main-content"
        className="absolute -start-[999px] top-2 z-10 rounded-control bg-surface px-2 py-1 text-caption shadow-v7-sm focus:start-2"
      >
        {t("nav.skipToContent")}
      </a>
      <SidebarTopBar collapsed={collapsed} onToggle={toggle} />
      {inSettings ? (
        <SettingsDirectory {...props} collapsed={collapsed} />
      ) : (
        <MainDirectory {...props} collapsed={collapsed} />
      )}
    </nav>
  );
}

function SidebarTopBar({
  collapsed,
  onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const tipSide = collapsed ? "right" : "left";
  const label = collapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar");
  const Icon = collapsed ? ChevronsRight : ChevronsLeft;
  const toggleButton = (
    <HoverTip content={label} side={tipSide} disableHoverableContent>
      <button
        type="button"
        onClick={onToggle}
        aria-label={label}
        style={NO_DRAG}
        className="flex h-7 w-7 items-center justify-center rounded-control text-fg-2 transition-[background-color,color,scale] hover:bg-subtle hover:text-fg-1 active:scale-[0.96]"
      >
        <Icon className="h-4 w-4" strokeWidth={1.5} />
      </button>
    </HoverTip>
  );

  if (!collapsed && isMac()) {
    return (
      <>
        <div
          className="h-11 shrink-0"
          {...DRAG_REGION_ATTR}
          style={DRAG_REGION_STYLE as React.CSSProperties}
        />
        <div
          className="-mt-[18px] mb-2 flex h-9 shrink-0 items-center gap-2 pe-2 ps-4"
          {...DRAG_REGION_ATTR}
          style={DRAG_REGION_STYLE as React.CSSProperties}
        >
          <img
            src="/logo.svg"
            alt=""
            draggable={false}
            className="pointer-events-none h-5 w-5 shrink-0"
          />
          <span className="pointer-events-none me-auto min-w-0 truncate text-strong font-semibold text-fg-1">
            CC Switch Pure
          </span>
          {toggleButton}
        </div>
      </>
    );
  }

  if (collapsed && isMac()) {
    return (
      <>
        <div
          className="h-11 shrink-0"
          {...DRAG_REGION_ATTR}
          style={DRAG_REGION_STYLE as React.CSSProperties}
        />
        <div className="-mt-4 flex h-8 shrink-0 items-center justify-center">
          {toggleButton}
        </div>
      </>
    );
  }

  return (
    <div
      className={cn(
        "flex h-11 shrink-0 items-center gap-0.5 px-2",
        collapsed ? "justify-center" : "justify-end",
      )}
      {...DRAG_REGION_ATTR}
      style={DRAG_REGION_STYLE as React.CSSProperties}
    >
      {!collapsed && !isMac() && (
        <span className="pointer-events-none me-auto flex min-w-0 items-center gap-2 ps-1.5">
          <img
            src="/logo.svg"
            alt=""
            draggable={false}
            className="h-[22px] w-[22px] shrink-0"
          />
          <span className="truncate text-strong font-semibold text-fg-1">
            CC Switch Pure
          </span>
        </span>
      )}
      {toggleButton}
    </div>
  );
}

function MainDirectory({
  collapsed,
  activeApp,
  view,
  onSelectApp,
  onOpenUsage,
  onOpenSettings,
}: DirectoryProps) {
  const { t, i18n } = useTranslation();
  const { moneyShort } = useMoneyFormat();
  const { data: settings } = useSettingsQuery();
  const {
    appStatus,
    proxyRunning,
    proxyStatus,
    todayCost,
    todayTokens,
    todayRequests,
    todayHitRate,
  } = useSidebarStatus();
  const onAppPage = isAppPage(view);
  const proxyLabel = proxyRunning
    ? t("routingSettings.running", { defaultValue: "代理运行中" })
    : t("routingSettings.proxyStopped", { defaultValue: "代理已停止" });
  const proxyDetail =
    proxyRunning && proxyStatus?.port
      ? `${proxyStatus.address}:${proxyStatus.port}`
      : undefined;

  const locale = getLocaleFromLanguage(getResolvedLang(i18n));
  const todayValue = (item: SidebarTodayItem): string | null => {
    switch (item) {
      case "cost":
        return todayCost > 0 ? moneyShort(todayCost) : null;
      case "tokens":
        return todayTokens > 0
          ? formatTokensCompact(todayTokens, locale)
          : null;
      case "requests":
        return todayRequests > 0
          ? t("nav.todayRequests", { value: fmtInt(todayRequests, locale) })
          : null;
      case "hitRate":
        return todayRequests > 0
          ? t("nav.todayHitRate", { value: formatHitRatePercent(todayHitRate) })
          : null;
    }
  };
  const todayValues = resolveSidebarToday(settings?.usageDisplay)
    .map(todayValue)
    .filter((part): part is string => part != null);
  const todayText =
    todayValues.length > 0
      ? t("nav.today", { value: todayValues.join(" · ") })
      : undefined;
  const todayTrailing = todayValues.length > 1 ? todayValues : todayText;

  return (
    <>
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden pb-2 pt-0.5",
          collapsed && "no-scrollbar",
        )}
      >
        <div
          role="group"
          aria-label={t("nav.appsGroup")}
          className="flex shrink-0 flex-col gap-0.5"
        >
          {APP_IDS.map((app) => (
            <AppNavItem
              key={app}
              app={app}
              collapsed={collapsed}
              selected={onAppPage && activeApp === app}
              status={appStatus(app)}
              onSelect={() => onSelectApp(app)}
            />
          ))}
        </div>

        <div
          className={cn(
            "my-2 h-px shrink-0 bg-border",
            collapsed ? "mx-auto w-rail-item" : "mx-4",
          )}
        />

        <div className="flex shrink-0 flex-col gap-0.5">
          <NavItem
            collapsed={collapsed}
            selected={view === "usage"}
            icon={ChartColumn}
            label={t("nav.usage")}
            trailing={todayTrailing}
            trailingLabel={todayText}
            onClick={onOpenUsage}
          />
        </div>
      </div>

      <div
        className={cn(
          "my-1.5 h-px shrink-0 bg-border",
          collapsed ? "mx-auto w-rail-item" : "mx-4",
        )}
      />

      <div className="flex shrink-0 flex-col gap-0.5 pb-2">
        <ProxyStatusItem
          collapsed={collapsed}
          running={proxyRunning}
          label={proxyLabel}
          detail={proxyDetail}
          onClick={() => onOpenSettings("routing")}
        />
        <NavItem
          collapsed={collapsed}
          selected={false}
          icon={Settings}
          label={t("nav.settings")}
          onClick={() => onOpenSettings("general")}
        />
      </div>
    </>
  );
}

function ProxyStatusItem({
  collapsed,
  running,
  label,
  detail,
  onClick,
}: {
  collapsed: boolean;
  running: boolean;
  label: string;
  detail?: string;
  onClick: () => void;
}) {
  const tip = detail ? `${label} · ${detail}` : label;

  if (collapsed) {
    return (
      <HoverTip content={tip} side="right" disableHoverableContent>
        <button
          type="button"
          onClick={onClick}
          aria-label={tip}
          className="mx-auto flex h-8 w-rail-item shrink-0 items-center justify-center rounded-control transition-colors hover:bg-subtle"
        >
          <span className="relative flex text-fg-2">
            <Route className="h-5 w-5" />
            <span
              aria-hidden="true"
              className={cn(
                "absolute -end-1 -top-[3px] h-2.5 w-2.5 rounded-full border-2 border-sidebar",
                running ? "bg-route" : "bg-fg-3",
              )}
            />
          </span>
        </button>
      </HoverTip>
    );
  }

  return (
    <HoverTip content={detail ? tip : undefined} side="right" disableHoverableContent>
      <button
        type="button"
        onClick={onClick}
        className="mx-2 flex h-nav-row w-[184px] shrink-0 items-center gap-2 rounded-control px-2 text-start transition-colors hover:bg-subtle"
      >
        <span
          aria-hidden="true"
          className={cn(
            "h-2 w-2 shrink-0 rounded-full",
            running ? "bg-route" : "bg-fg-3",
          )}
        />
        <span className="min-w-0 flex-1 truncate text-caption font-medium text-fg-2">
          {label}
        </span>
        {detail && (
          <span className="shrink-0 font-mono text-badge tabular-nums text-fg-3">
            :{detail.split(":").pop()}
          </span>
        )}
      </button>
    </HoverTip>
  );
}

function modeTag(
  status: AppNavStatus,
  t: (key: string) => string,
): { label: string; className: string } | null {
  if (status.mode === "route") {
    return {
      label: t("nav.mode.route"),
      className: "bg-route-soft text-route-text",
    };
  }
  if (status.mode === "stack") {
    return {
      label: t("nav.mode.stack"),
      className: "bg-stack-soft text-stack-text",
    };
  }
  return null;
}

function AppNavItem({
  app,
  collapsed,
  selected,
  status,
  onSelect,
}: {
  app: AppId;
  collapsed: boolean;
  selected: boolean;
  status: AppNavStatus;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const name = APP_DISPLAY_NAME[app];
  const tag = modeTag(status, t);
  const modeName =
    status.mode === "route"
      ? t("nav.mode.route")
      : status.mode === "stack"
        ? t("nav.mode.stack")
        : null;
  const tip = status.alert
    ? `${name} · ${t("nav.needsAttention")}`
    : modeName
      ? `${name} · ${modeName}`
      : name;
  const badgeBg = selected ? "bg-selected" : "bg-sidebar";

  if (collapsed) {
    const marker = status.alert
      ? { className: "bg-danger text-action-fg", icon: AlertGlyph }
      : status.mode === "stack"
        ? { className: "bg-stack-solid text-stack-on", icon: Layers }
        : status.mode === "route"
          ? { className: "bg-route-solid text-route-on", icon: Route }
          : null;
    return (
      <HoverTip content={tip} side="right" disableHoverableContent>
        <button
          type="button"
          onClick={onSelect}
          aria-label={tip}
          aria-current={selected ? "page" : undefined}
          className={cn(
            "mx-auto flex h-8 w-rail-item shrink-0 items-center justify-center rounded-control transition-colors hover:bg-subtle",
            selected && "bg-selected hover:bg-selected",
          )}
        >
          <span className="relative flex">
            <AppGlyph app={app} size={20} badgeClassName={badgeBg} />
            {marker && (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute -end-[7px] -top-1.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border-2",
                  selected ? "border-selected" : "border-sidebar",
                  marker.className,
                )}
              >
                <marker.icon className="h-2 w-2" strokeWidth={3} />
              </span>
            )}
          </span>
        </button>
      </HoverTip>
    );
  }

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "page" : undefined}
      className={cn(
        "mx-2 flex h-nav-row w-[184px] shrink-0 items-center gap-2 rounded-control px-2 text-start transition-colors hover:bg-subtle",
        selected && "bg-selected font-medium hover:bg-selected",
      )}
    >
      <AppGlyph app={app} size={16} badgeClassName={badgeBg} />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {status.alert ? (
        <span
          role="img"
          aria-label={t("nav.needsAttention")}
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-danger"
        />
      ) : (
        tag &&
        !selected && (
          <span
            className={cn(
              "h-[18px] whitespace-nowrap rounded-full px-1.5 text-badge leading-[18px]",
              tag.className,
            )}
          >
            {tag.label}
          </span>
        )
      )}
    </button>
  );
}

function AlertGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={3.5}
      strokeLinecap="round"
      className={className}
    >
      <path d="M12 4v10" />
      <path d="M12 20h.01" />
    </svg>
  );
}

function NavItem({
  collapsed,
  selected,
  icon: Icon,
  label,
  trailing,
  trailingLabel,
  onClick,
}: {
  collapsed: boolean;
  selected: boolean;
  icon: IconComponent;
  label: string;
  trailing?: string | string[];
  trailingLabel?: string;
  onClick: () => void;
}) {
  const glyph = (size: number) => (
    <span aria-hidden="true" className="relative flex shrink-0 text-fg-2">
      <Icon className={size === 20 ? "h-5 w-5" : "h-[18px] w-[18px]"} />
    </span>
  );
  const tip = trailingLabel ? `${label} · ${trailingLabel}` : label;

  if (collapsed) {
    return (
      <HoverTip content={tip} side="right" disableHoverableContent>
        <button
          type="button"
          onClick={onClick}
          aria-label={tip}
          aria-current={selected ? "page" : undefined}
          className={cn(
            "mx-auto flex h-8 w-rail-item shrink-0 items-center justify-center rounded-control transition-colors hover:bg-subtle",
            selected && "bg-selected hover:bg-selected",
          )}
        >
          {glyph(20)}
        </button>
      </HoverTip>
    );
  }

  return (
    <HoverTip
      content={trailingLabel && Array.isArray(trailing) ? tip : undefined}
      side="right"
      disableHoverableContent
    >
      <button
        type="button"
        onClick={onClick}
        aria-label={trailingLabel ? tip : undefined}
        aria-current={selected ? "page" : undefined}
        className={cn(
          "mx-2 flex h-nav-row w-[184px] shrink-0 items-center gap-2 rounded-control px-2 text-start transition-colors hover:bg-subtle",
          selected && "bg-selected font-medium hover:bg-selected",
        )}
      >
        {glyph(18)}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {trailing &&
          (Array.isArray(trailing) ? (
            <span className="flex shrink-0 flex-col items-end font-mono text-[10px] leading-[12px] tabular-nums text-fg-3">
              {trailing.map((line, i) => (
                <span key={i}>{line}</span>
              ))}
            </span>
          ) : (
            <span className="shrink-0 font-mono text-badge tabular-nums text-fg-3">
              {trailing}
            </span>
          ))}
      </button>
    </HoverTip>
  );
}

const SETTINGS_ITEMS: { section: SettingsSection; icon: IconComponent }[] = [
  { section: "general", icon: SlidersHorizontal },
  { section: "routing", icon: Route },
  { section: "appConfig", icon: Folder },
  { section: "data", icon: Database },
];

function SettingsDirectory({
  collapsed,
  settingsSection,
  onSelectSettingsSection,
  onExitSettings,
}: DirectoryProps) {
  const { t } = useTranslation();
  const { data: version } = useQuery({
    queryKey: ["app-version"],
    queryFn: () => getVersion(),
    staleTime: Infinity,
  });

  return (
    <>
      {collapsed ? (
        <NavItem
          collapsed
          selected={false}
          icon={ArrowLeft}
          label={t("nav.back")}
          onClick={onExitSettings}
        />
      ) : (
        <button
          type="button"
          onClick={onExitSettings}
          className="mx-2 flex h-nav-row w-[184px] shrink-0 items-center gap-2 rounded-control px-2 text-start text-fg-2 transition-colors hover:bg-subtle hover:text-fg-1"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          {t("nav.back")}
        </button>
      )}
      {!collapsed && (
        <div className="mt-3 px-4 pb-1 text-badge text-fg-3">
          {t("nav.settings")}
        </div>
      )}
      <div
        role="group"
        aria-label={t("nav.settings")}
        className={cn("flex min-h-0 flex-1 flex-col", collapsed && "mt-2")}
      >
        {SETTINGS_ITEMS.map(({ section, icon }) => (
          <NavItem
            key={section}
            collapsed={collapsed}
            selected={settingsSection === section}
            icon={icon}
            label={t(`settings.sections.${section}`)}
            onClick={() => onSelectSettingsSection(section)}
          />
        ))}
      </div>
      {!collapsed && version && (
        <div className="shrink-0 px-4 pb-4 text-caption text-fg-3">
          CC Switch Pure v{version}
        </div>
      )}
    </>
  );
}

export type { SidebarProps };
