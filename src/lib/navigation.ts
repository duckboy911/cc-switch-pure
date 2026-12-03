import type { AppId } from "@/lib/api";

/**
 * CC Switch Pure 导航模型：
 * - 应用页：Claude Code / Codex / Pi / DeepSeek Harness / ZCode 供应商管理
 * - 全局页：用量统计（Usage Center）
 * - 设置：4 个精简分组（通用 / 代理与路由 / 配置目录 / 数据）
 */
export type AppPage = "providers";

export type View = AppPage | "usage" | "settings";

export type SettingsSection = "general" | "routing" | "appConfig" | "data";

export const SETTINGS_SECTIONS: SettingsSection[] = [
  "general",
  "routing",
  "appConfig",
  "data",
];

export const VIEW_STORAGE_KEY = "cc-switch-last-view";
export const APP_STORAGE_KEY = "cc-switch-last-app";

export function isAppPage(view: View): view is AppPage {
  return view === "providers";
}

export function parseView(value: string | null | undefined): View | null {
  if (!value) return null;
  if (value === "settings") return "settings";
  if (value === "usage") return "usage";
  if (value === "providers") return "providers";
  return null;
}

export function appPageBelongsTo(page: AppPage, _app: AppId): boolean {
  return page === "providers";
}

export function readStoredView(): View {
  try {
    return parseView(localStorage.getItem(VIEW_STORAGE_KEY)) ?? "providers";
  } catch {
    return "providers";
  }
}

export function storeView(view: View) {
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, view);
  } catch {
    // ignore storage failures
  }
}
