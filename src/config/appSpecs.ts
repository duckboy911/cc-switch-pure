import type { AppId } from "@/lib/api/types";

/**
 * 每个应用支持哪些功能，全部写在这一张表里。
 * CC Switch Pure 支持 Claude Code、Codex 以及累加模式目标应用（Pi / DeepSeek Harness / ZCode）。
 */
export interface AppCaps {
  /** 有完整的本地路由和故障转移（后端 `AppSpec::local_proxy`） */
  localProxy: boolean;
  /** 有直连 / 路由模式（后端 `AppSpec::route_mode`） */
  routeMode: boolean;
  /** 支持 Stack 模式（后端 `AppSpec::stack`） */
  stack: boolean;
  /** 累加模式：多供应商同时写入配置，而不是单选切换（后端 `AppSpec::additive`） */
  additive: boolean;
  /** 切换只替换关键字段，由后端 `ProviderService::editor_view` 投影 */
  editorView: boolean;
  /** Pi 家族：以 models.json 累加写入多供应商（后端 `AppSpec::pi_family`） */
  piFamily: boolean;
}

/** 键的顺序就是应用的默认顺序。 */
export const APP_SPECS = {
  claude: {
    localProxy: true,
    routeMode: true,
    stack: true,
    additive: false,
    editorView: true,
    piFamily: false,
  },
  codex: {
    localProxy: true,
    routeMode: true,
    stack: true,
    additive: false,
    editorView: true,
    piFamily: false,
  },
  pi: {
    localProxy: false,
    routeMode: false,
    stack: false,
    additive: true,
    editorView: false,
    piFamily: true,
  },
  dsh: {
    localProxy: false,
    routeMode: false,
    stack: false,
    additive: true,
    editorView: false,
    piFamily: false,
  },
  zcode: {
    localProxy: false,
    routeMode: false,
    stack: false,
    additive: true,
    editorView: false,
    piFamily: false,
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
