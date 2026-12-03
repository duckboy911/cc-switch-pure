import type { AppId } from "./lib/api/types";
import type { Language } from "./i18n/languages";

export type ProviderCategory =
  | "official"
  | "cn_official"
  | "cloud_provider"
  | "aggregator"
  | "third_party"
  | "custom"
  | "local";

/** 库里有、但存的数据读不出来的一条记录：只能删除，原始数据保持不动。 */
export interface UnreadableEntry {
  id: string;
  name: string;
  error: string;
}

export interface Provider {
  id: string;
  name: string;
  settingsConfig: Record<string, any>;
  websiteUrl?: string;
  category?: ProviderCategory;
  createdAt?: number;
  sortIndex?: number;
  notes?: string;
  meta?: ProviderMeta;
  icon?: string;
  iconColor?: string;
  inFailoverQueue?: boolean;
}

export interface CustomEndpoint {
  url: string;
  addedAt: number;
  lastUsed?: number;
}

export interface EndpointCandidate {
  id?: string;
  url: string;
  isCustom?: boolean;
}

export type CodexChatThinkingParam =
  | "none"
  | "thinking"
  | "enable_thinking"
  | "reasoning_split";

export type CodexChatEffortParam =
  | "none"
  | "reasoning_effort"
  | "reasoning.effort";

export type CodexChatEffortValueMode =
  | "passthrough"
  | "low_high"
  | "deepseek"
  | "openrouter"
  | "zen";

export type CodexChatReasoningOutputFormat =
  | "auto"
  | "reasoning_content"
  | "reasoning"
  | "reasoning_details"
  | "think_tags";

export interface CodexChatReasoning {
  supportsThinking?: boolean;
  supportsEffort?: boolean;
  thinkingParam?: CodexChatThinkingParam;
  effortParam?: CodexChatEffortParam;
  effortValueMode?: CodexChatEffortValueMode;
  outputFormat?: CodexChatReasoningOutputFormat;
}

export type PromptCacheRoutingMode = "auto" | "enabled" | "disabled";

export interface LocalProxyRequestOverrides {
  headers?: Record<string, string>;
  body?: Record<string, unknown>;
}

export interface ProviderMeta {
  custom_endpoints?: Record<string, CustomEndpoint>;
  commonConfigEnabled?: boolean;
  endpointAutoSelect?: boolean;
  apiFormat?:
    | "anthropic"
    | "openai_chat"
    | "openai_responses"
    | "gemini_native";
  apiKeyField?: ClaudeApiKeyField;
  isFullUrl?: boolean;
  promptCacheKey?: string;
  promptCacheRouting?: PromptCacheRoutingMode;
  codexChatReasoning?: CodexChatReasoning;
  claudeReasoningEffort?: ClaudeReasoningEffortMode;
  impersonateClaudeCode?: boolean;
  maxOutputTokens?: number;
  customUserAgent?: string;
  localProxyRequestOverrides?: LocalProxyRequestOverrides;
  stackModels?: ClaudeStackModel[];
  /** Additive target apps (DSH): true when this provider is enabled in the live config */
  liveConfigManaged?: boolean;
}

export interface ClaudeStackModel {
  model: string;
  displayName?: string;
  oneM?: boolean;
}

export type ClaudeApiFormat =
  | "anthropic"
  | "openai_chat"
  | "openai_responses"
  | "gemini_native";

export type ClaudeReasoningEffortMode = "off" | "passthrough";

export type CodexApiFormat = "openai_responses" | "openai_chat" | "anthropic";

export interface CodexCatalogModel {
  model: string;
  displayName?: string;
  contextWindow?: string | number;
  fast?: boolean;
  lite?: boolean;
  supportsParallelToolCalls?: boolean;
  inputModalities?: string[];
  baseInstructions?: string;
  reasoningLevels?: string[];
  defaultReasoningLevel?: string;
}

export type ClaudeApiKeyField = "ANTHROPIC_AUTH_TOKEN" | "ANTHROPIC_API_KEY";

export type VisibleApps = Record<AppId, boolean>;

/** 用量金额的显示方式；对应 Rust `UsageDisplaySettings`。值由前端校验兜底。 */
export interface UsageDisplaySettings {
  /** 显示币种（见 `DISPLAY_CURRENCIES`），缺省为 USD */
  currency?: string;
  /** 1 美元折多少目标币种，按币种存 */
  exchangeRates?: Record<string, number>;
  /** 侧栏「今日」显示哪几项（见 `SIDEBAR_TODAY_ITEMS`），缺省只显示金额；空列表＝不显示 */
  sidebarTodayItems?: string[];
  /** 请求日志列显隐：只存用户改过的列（列 id → 是否显示） */
  requestLogColumns?: Record<string, boolean>;
  /** 用量趋势图的样式（见 `TREND_CHART_TYPES`），缺省为柱形图 */
  trendChartType?: string;
  /** 汇率来源（"auto" 自动获取 / "manual" 手动填写），缺省为 manual */
  rateSource?: string;
  /** 自动获取到的汇率，按币种存 */
  autoExchangeRates?: Record<string, number>;
  /** 上次成功取到汇率的时间（毫秒时间戳） */
  rateFetchedAt?: number;
  /** 上次取到汇率的实际数据源（后端返回的 source），用于界面署名 */
  rateProvider?: string;
}

/** 后端 `fetch_exchange_rates` 的返回：1 美元折多少目标币种 */
export interface FetchedExchangeRates {
  rates: Record<string, number>;
  fetchedAt: number;
  /** 实际取到数据的源，界面标注用 */
  source: string;
}

export interface Settings {
  // ===== 设备级 UI 设置 =====
  useAppWindowControls?: boolean;
  enableLocalProxy?: boolean;
  enableStackMode?: boolean;
  proxyConfirmed?: boolean;
  usageDashboardRefreshIntervalMs?: number;
  usageDisplay?: UsageDisplaySettings;
  sessionAutoSyncEnabled?: boolean;
  enableFailoverToggle?: boolean;
  showProviderSearch?: boolean;
  preserveCodexOfficialAuthOnSwitch?: boolean;
  syncCodexDesktopModel?: boolean;
  codexProxyWithoutOfficialLogin?: boolean;
  codexStackClassicTools?: boolean;
  codexStackSubagentModel?: string;
  codexStackSubagentReasoningEffort?: string;
  codexStackAutoReviewModel?: string;
  failoverConfirmed?: boolean;
  firstRunNoticeConfirmed?: boolean;
  commonConfigConfirmed?: boolean;
  language?: Language;
  visibleApps?: VisibleApps;
  appOrder?: string[];

  // ===== 设备级目录覆盖 =====
  claudeConfigDir?: string;
  codexConfigDir?: string;
  piConfigDir?: string;
  dshConfigDir?: string;
  zcodeConfigDir?: string;

  // ===== 当前供应商 ID（设备级）=====
  currentProviderClaude?: string;
  currentProviderCodex?: string;

  // ===== 备份策略设置 =====
  backupIntervalHours?: number;
  backupRetainCount?: number;
  backupMaxTotalMb?: number;
}

// ============================================================================
// DeepSeek Harness / OpenCode-style 模型与选项配置
// ============================================================================

export interface OpenCodeModel {
  name: string;
  limit?: {
    context?: number;
    output?: number;
  };
  options?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface OpenCodeProviderOptions {
  baseURL?: string;
  apiKey?: string;
  headers?: Record<string, string>;
  [key: string]: unknown;
}

export interface DshProviderConfig {
  npm?: string;
  name?: string;
  options?: OpenCodeProviderOptions;
  models?: Record<string, OpenCodeModel>;
  [key: string]: unknown;
}

// ============================================================================
// Pi 供应商配置（settings_config 结构）
// ============================================================================

export interface PiModelConfig {
  id: string;
  name?: string;
  api?: string;
  reasoning?: boolean;
  input?: string[];
  contextWindow?: number;
  maxTokens?: number;
  cost?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  };
  headers?: Record<string, string>;
  compat?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface PiProviderConfig {
  baseUrl?: string;
  api?: string;
  apiKey?: string;
  authHeader?: boolean;
  headers?: Record<string, string>;
  compat?: Record<string, unknown>;
  models?: PiModelConfig[];
  [key: string]: unknown;
}

// ============================================================================
// ZCode Agent 专属配置
// 对应 ~/.zcode/v2/provider_config.json 的个人规则
// ============================================================================

export interface ZCodeModel {
  name?: string;
  limit?: {
    context?: number;
    output?: number;
  };
  modalities?: {
    input: string[];
    output: string[];
  };
  reasoning?: {
    enabled?: boolean;
    variants?: string[];
    defaultVariant?: string;
  };
  [key: string]: unknown;
}

export interface ZCodeProviderOptions {
  baseURL?: string;
  apiKey?: string;
  [key: string]: unknown;
}

export interface ZCodeProviderConfig {
  name?: string;
  kind?: string;
  options?: ZCodeProviderOptions;
  enabled?: boolean | null;
  source?: string;
  models?: Record<string, ZCodeModel>;
  [key: string]: unknown;
}
