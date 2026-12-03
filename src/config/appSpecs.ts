import type { AppId } from "@/lib/api/types";

/**
 * 每个应用支持哪些功能，全部写在这一张表里。
 * CC Switch Pure 仅保留 Claude Code 与 Codex 两个核心应用。
 */
export interface AppCaps {
  /** 有完整的本地路由和故障转移（后端 `AppSpec::local_proxy`） */
  localProxy: boolean;
  /** 有直连 / 路由模式（后端 `AppSpec::route_mode`） */
  routeMode: boolean;
  /** 支持 Stack 模式（后端 `AppSpec::stack`） */
  stack: boolean;
  /** 切换只替换关键字段，由后端 `ProviderService::editor_view` 投影 */
  editorView: boolean;
}

/** 键的顺序就是应用的默认顺序。 */
export const APP_SPECS = {
  claude: {
    localProxy: true,
    routeMode: true,
    stack: true,
    editorView: true,
  },
  codex: {
    localProxy: true,
    routeMode: true,
    stack: true,
    editorView: true,
  },
} as const satisfies Record<AppId, AppCaps>;

/** `APP_SPECS` 里 `cap` 为 true 的应用 ID */
export type AppIdWith<Cap extends keyof AppCaps> = {
  [A in AppId]: (typeof APP_SPECS)[A][Cap] extends true ? A : never;
}[AppId];

/** 所有应用，按默认顺序 */
export const APP_IDS = Object.keys(APP_SPECS) as AppId[];

/** 每项功能为 true 的应用，按默认顺序 */
export const APP_IDS_WITH = Object.fromEntries(
  (Object.keys(APP_SPECS.claude) as (keyof AppCaps)[]).map((cap) => [
    cap,
    APP_IDS.filter((app) => APP_SPECS[app][cap]),
  ]),
) as { [Cap in keyof AppCaps]: AppIdWith<Cap>[] };

/** 有路由模式的应用 */
export const ROUTE_MODE_APP_IDS: AppIdWith<"routeMode">[] = [
  ...APP_IDS_WITH.localProxy,
];

/** 是否为已知受支持的应用 ID（claude / codex） */
export function isAppId(app: string): app is AppId {
  return Object.prototype.hasOwnProperty.call(APP_SPECS, app);
}

/** `app` 支持 `cap`；不认识的应用 ID 为 false */
export function appHas<Cap extends keyof AppCaps>(
  app: string,
  cap: Cap,
): app is AppIdWith<Cap> {
  return (
    Object.prototype.hasOwnProperty.call(APP_SPECS, app) &&
    APP_SPECS[app as AppId][cap]
  );
}
