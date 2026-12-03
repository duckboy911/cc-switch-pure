export interface ProxyStatus {
  running: boolean;
  address: string;
  port: number;
  active_connections: number;
  total_requests: number;
  success_requests: number;
  failed_requests: number;
  success_rate: number;
  uptime_seconds: number;
  current_provider: string | null;
  current_provider_id: string | null;
  last_request_at: string | null;
  last_error: string | null;
  failover_count: number;
  active_targets?: ActiveTarget[];
}

export interface ActiveTarget {
  app_type: string;
  provider_name: string;
  provider_id: string;
}

export interface ProxyServerInfo {
  address: string;
  port: number;
  started_at: string;
}

export interface ProxyTakeoverStatus {
  claude: boolean;
  codex: boolean;
}

/** Applied under the backend switch lock, not inferred from a possibly stale UI mode. */
export interface RouteSwitchResult {
  kind: "remembered" | "route" | "stack";
  clientConfigChanged: boolean;
}

/** 应用当前的连接方式。 */
export type AppMode = "direct" | "route" | "stack";

/** 应用页模式行用的状态（后端 `get_app_mode`）。 */
export interface AppModeView {
  mode: AppMode;
  attached: boolean;
  routeProviderId: string | null;
  directProviderId: string | null;
}

/** 启动时没能接上代理、已退回直连的应用。 */
export interface StartupAttachFailure {
  appType: string;
  stack: boolean;
  error: string;
}

/** Stack 模型：名单里的一家和它发布给客户端的模型 id。 */
export interface ProxyStackMember {
  providerId: string;
  modelIds: string[];
  route: boolean;
  memberModels: number;
}

export type ProxyStackNotice =
  | "routeOwnsCatalog"
  | "officialModelsBundled"
  | "officialModelsUnavailable"
  | "officialModelsOutdated";

export type ProxyStackNoticeReason =
  | "noLogin"
  | "loginStale"
  | "loginIncomplete"
  | "noVersion"
  | "fetchFailed"
  | "invalidList"
  | "noCli"
  | "cliFailed"
  | "nothingUsable";

export interface CodexStaleClients {
  daemon: boolean;
  others: boolean;
  auth?: boolean;
  unverified?: boolean;
}

export interface ProxyStackSubagentModel {
  id: string;
  providerId: string;
  displayName: string;
  efforts: string[];
  defaultEffort?: string;
}

export interface ProxyStack {
  active: boolean;
  members: ProxyStackMember[];
  notice?: ProxyStackNotice;
  noticeReasons?: ProxyStackNoticeReason[];
  staleClients?: CodexStaleClients;
  staleRevision?: string;
  subagentModels?: ProxyStackSubagentModel[];
}

export type CodexDaemonRestartOutcome = "restarted" | "notRunning";

export interface ProxyStackWriteError {
  partial: boolean;
  message: string;
}

export interface ProviderHealth {
  provider_id: string;
  app_type: string;
  is_healthy: boolean;
  consecutive_failures: number;
  last_success_at: string | null;
  last_failure_at: string | null;
  last_error: string | null;
  updated_at: string;
}

export interface FailoverQueueItem {
  providerId: string;
  providerName: string;
  providerNotes?: string;
  sortIndex?: number;
}

export interface GlobalProxyConfig {
  proxyEnabled: boolean;
  listenAddress: string;
  listenPort: number;
  enableLogging: boolean;
}

export interface AppProxyConfig {
  appType: string;
  enabled: boolean;
  autoFailoverEnabled: boolean;
  maxRetries: number;
  streamingFirstByteTimeout: number;
  streamingIdleTimeout: number;
  nonStreamingTimeout: number;
  circuitFailureThreshold: number;
  circuitSuccessThreshold: number;
  circuitTimeoutSeconds: number;
  circuitErrorRateThreshold: number;
  circuitMinRequests: number;
}
