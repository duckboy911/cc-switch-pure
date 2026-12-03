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

export interface Settings {
  // ===== 设备级 UI 设置 =====
  useAppWindowControls?: boolean;
  enableLocalProxy?: boolean;
  enableStackMode?: boolean;
  proxyConfirmed?: boolean;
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

  // ===== 当前供应商 ID（设备级）=====
  currentProviderClaude?: string;
  currentProviderCodex?: string;

  // ===== 备份策略设置 =====
  backupIntervalHours?: number;
  backupRetainCount?: number;
  backupMaxTotalMb?: number;
}
