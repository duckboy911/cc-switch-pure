import { http, HttpResponse } from "msw";
import type { AppId } from "@/lib/api/types";
import type { Provider, Settings } from "@/types";
import {
  addProvider,
  deleteProvider,
  getCurrentProviderId,
  getProviders,
  listProviders,
  resetProviderState,
  setCurrentProviderId,
  updateProvider,
  updateSortOrder,
  getSettings,
  setSettings,
  getAppConfigDirOverride,
  setAppConfigDirOverrideState,
} from "./state";

const TAURI_ENDPOINT = "http://tauri.local";

const withJson = async <T>(request: Request): Promise<T> => {
  try {
    const body = await request.text();
    if (!body) return {} as T;
    return JSON.parse(body) as T;
  } catch {
    return {} as T;
  }
};

const success = <T>(payload: T) => HttpResponse.json(payload as any);

export const handlers = [
  http.post(`${TAURI_ENDPOINT}/get_migration_result`, () => success(false)),
  http.post(`${TAURI_ENDPOINT}/get_providers`, async ({ request }) => {
    const { app } = await withJson<{ app: AppId }>(request);
    return success(getProviders(app));
  }),

  http.post(`${TAURI_ENDPOINT}/get_unreadable_providers`, () => success([])),

  http.post(`${TAURI_ENDPOINT}/get_current_provider`, async ({ request }) => {
    const { app } = await withJson<{ app: AppId }>(request);
    return success(getCurrentProviderId(app));
  }),

  http.post(
    `${TAURI_ENDPOINT}/update_providers_sort_order`,
    async ({ request }) => {
      const { updates = [], app } = await withJson<{
        updates: { id: string; sortIndex: number }[];
        app: AppId;
      }>(request);
      updateSortOrder(app, updates);
      return success(true);
    },
  ),

  http.post(`${TAURI_ENDPOINT}/switch_provider`, async ({ request }) => {
    const { id, app } = await withJson<{ id: string; app: AppId }>(request);
    const providers = listProviders(app);
    if (!providers[id]) {
      return HttpResponse.json(false, { status: 404 });
    }
    setCurrentProviderId(app, id);
    return success(true);
  }),

  http.post(`${TAURI_ENDPOINT}/add_provider`, async ({ request }) => {
    const { provider, app } = await withJson<{
      provider: Provider & { id?: string };
      app: AppId;
    }>(request);

    const newId = provider.id ?? `mock-${Date.now()}`;
    addProvider(app, { ...provider, id: newId });
    return success(true);
  }),

  http.post(
    `${TAURI_ENDPOINT}/get_provider_editor_view`,
    async ({ request }) => {
      const { settingsConfig = {} } = await withJson<{
        settingsConfig?: Record<string, unknown>;
      }>(request);
      return success({ settings: settingsConfig, inactive: [] });
    },
  ),

  http.post(`${TAURI_ENDPOINT}/update_provider`, async ({ request }) => {
    const { provider, app } = await withJson<{
      provider: Provider;
      app: AppId;
    }>(request);
    updateProvider(app, provider);
    return success(true);
  }),

  http.post(`${TAURI_ENDPOINT}/delete_provider`, async ({ request }) => {
    const { id, app } = await withJson<{ id: string; app: AppId }>(request);
    deleteProvider(app, id);
    return success(true);
  }),

  http.post(`${TAURI_ENDPOINT}/add_provider_to_live_config`, () =>
    success(true),
  ),

  http.post(`${TAURI_ENDPOINT}/remove_provider_from_live_config`, () =>
    success(true),
  ),

  http.post(`${TAURI_ENDPOINT}/get_pi_current_state`, () =>
    success({
      enabledProviderIds: [],
      defaultProviderId: null,
    }),
  ),

  http.post(`${TAURI_ENDPOINT}/dsh_account_status`, () =>
    success({
      signedIn: false,
      expired: false,
      issuer: null,
      profile: null,
      wallets: [],
      bonusWallets: [],
      usageUrl: null,
      topUpUrl: null,
      error: null,
    }),
  ),

  http.post(`${TAURI_ENDPOINT}/dsh_account_sign_out`, () => success(null)),

  http.post(`${TAURI_ENDPOINT}/dsh_account_login_start`, () =>
    success({
      flowId: "mock-dsh-flow",
      authUrl: "https://platform.deepseek.com/dsh/authorize",
      expiresIn: 300,
    }),
  ),

  http.post(`${TAURI_ENDPOINT}/dsh_account_login_poll`, () => success(false)),

  http.post(`${TAURI_ENDPOINT}/dsh_account_login_cancel`, () => success(null)),

  http.post(`${TAURI_ENDPOINT}/import_zcode_providers_from_live`, () =>
    success(0),
  ),

  http.post(`${TAURI_ENDPOINT}/get_zcode_live_provider_ids`, () => success([])),

  http.post(`${TAURI_ENDPOINT}/import_default_config`, async () => {
    resetProviderState();
    return success(true);
  }),

  http.post(`${TAURI_ENDPOINT}/open_external`, () => success(true)),
  http.post(`${TAURI_ENDPOINT}/restart_app`, () => success(true)),

  http.post(`${TAURI_ENDPOINT}/get_settings`, () => success(getSettings())),

  http.post(`${TAURI_ENDPOINT}/save_settings`, async ({ request }) => {
    const { settings } = await withJson<{ settings: Settings }>(request);
    setSettings(settings);
    return success(true);
  }),

  http.post(
    `${TAURI_ENDPOINT}/set_app_config_dir_override`,
    async ({ request }) => {
      const { path } = await withJson<{ path: string | null }>(request);
      setAppConfigDirOverrideState(path ?? null);
      return success(true);
    },
  ),

  http.post(`${TAURI_ENDPOINT}/get_app_config_dir_override`, () =>
    success(getAppConfigDirOverride()),
  ),

  http.post(`${TAURI_ENDPOINT}/get_config_dir`, async ({ request }) => {
    const { app } = await withJson<{ app: AppId }>(request);
    const defaults: Record<AppId, string> = {
      claude: "/default/claude",
      codex: "/default/codex",
      pi: "/default/pi",
      dsh: "/default/dsh",
      zcode: "/default/zcode",
    };
    return success(defaults[app] ?? "/default/claude");
  }),

  http.post(`${TAURI_ENDPOINT}/is_portable_mode`, () => success(false)),

  http.post(`${TAURI_ENDPOINT}/pick_directory`, async ({ request }) => {
    const { defaultPath, default_path } = await withJson<{
      defaultPath?: string;
      default_path?: string;
    }>(request);
    const initial = defaultPath ?? default_path;
    return success(initial ? `${initial}/picked` : "/mock/selected-dir");
  }),

  http.post(`${TAURI_ENDPOINT}/open_file_dialog`, () =>
    success("/mock/import-settings.json"),
  ),

  http.post(
    `${TAURI_ENDPOINT}/import_config_from_file`,
    async ({ request }) => {
      const { filePath } = await withJson<{ filePath: string }>(request);
      if (!filePath) {
        return success({ success: false, message: "Missing file" });
      }
      setSettings({ language: "en" });
      return success({ success: true, backupId: "backup-123" });
    },
  ),

  http.post(`${TAURI_ENDPOINT}/export_config_to_file`, async ({ request }) => {
    const { filePath } = await withJson<{ filePath: string }>(request);
    if (!filePath) {
      return success({ success: false, message: "Invalid destination" });
    }
    return success({ success: true, filePath });
  }),

  http.post(`${TAURI_ENDPOINT}/save_file_dialog`, () =>
    success("/mock/export-settings.json"),
  ),

  http.post(`${TAURI_ENDPOINT}/sync_current_providers_live`, () =>
    success({ success: true }),
  ),

  // Proxy status & routing
  http.post(`${TAURI_ENDPOINT}/get_proxy_status`, () =>
    success({
      running: false,
      address: "127.0.0.1",
      port: 0,
      active_connections: 0,
      total_requests: 0,
      success_requests: 0,
      failed_requests: 0,
      success_rate: 0,
      uptime_seconds: 0,
      current_provider: null,
      current_provider_id: null,
      last_request_at: null,
      last_error: null,
      failover_count: 0,
      active_targets: [],
    }),
  ),

  http.post(`${TAURI_ENDPOINT}/get_global_proxy_config`, () =>
    success({
      proxyEnabled: false,
      listenAddress: "127.0.0.1",
      listenPort: 15721,
      enableLogging: true,
    }),
  ),

  http.post(`${TAURI_ENDPOINT}/update_global_proxy_config`, () =>
    success(null),
  ),

  http.post(`${TAURI_ENDPOINT}/get_proxy_stack`, () =>
    success({ active: false, members: [] }),
  ),

  http.post(`${TAURI_ENDPOINT}/set_proxy_stack_member`, () => success(null)),

  http.post(`${TAURI_ENDPOINT}/codex_forces_multi_agent_v2`, () =>
    success(false),
  ),

  // Usage Center default handlers
  http.post(`${TAURI_ENDPOINT}/get_usage_summary`, () =>
    success({
      totalRequests: 0,
      totalCost: "0",
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheCreationTokens: 0,
      totalCacheReadTokens: 0,
      realTotalTokens: 0,
      successRate: 100,
      cacheHitRate: 0,
    }),
  ),
  http.post(`${TAURI_ENDPOINT}/get_usage_summary_by_app`, () => success([])),
  http.post(`${TAURI_ENDPOINT}/get_usage_trends`, () => success([])),
  http.post(`${TAURI_ENDPOINT}/get_usage_first_date`, () => success(null)),
  http.post(`${TAURI_ENDPOINT}/get_provider_stats`, () => success([])),
  http.post(`${TAURI_ENDPOINT}/get_model_stats`, () => success([])),
  http.post(`${TAURI_ENDPOINT}/get_request_logs`, () =>
    success({ data: [], total: 0, page: 1, pageSize: 20 }),
  ),
  http.post(`${TAURI_ENDPOINT}/get_request_detail`, () => success(null)),
  http.post(`${TAURI_ENDPOINT}/get_model_pricing`, () => success([])),
  http.post(`${TAURI_ENDPOINT}/update_model_pricing`, () => success(null)),
  http.post(`${TAURI_ENDPOINT}/update_model_pricing_batch`, () => success(0)),
  http.post(`${TAURI_ENDPOINT}/delete_model_pricing`, () => success(null)),
  http.post(`${TAURI_ENDPOINT}/get_models_dev_sync_config`, () =>
    success({
      config: {
        autoSyncEnabled: false,
        providers: [],
        models: [],
        lastSyncAt: null,
        lastError: null,
      },
    }),
  ),
  http.post(`${TAURI_ENDPOINT}/save_models_dev_sync_config`, () =>
    success(null),
  ),
  http.post(`${TAURI_ENDPOINT}/record_models_dev_sync_result`, () =>
    success(null),
  ),
  http.post(`${TAURI_ENDPOINT}/fetch_models_dev`, () => success({})),
  http.post(`${TAURI_ENDPOINT}/get_pricing_model_source`, () =>
    success("response"),
  ),
  http.post(`${TAURI_ENDPOINT}/set_pricing_model_source`, () => success(null)),
  http.post(`${TAURI_ENDPOINT}/sync_session_usage`, () =>
    success({ imported: 0, skipped: 0, errors: [] }),
  ),
  http.post(`${TAURI_ENDPOINT}/get_session_usage_last_sync`, () =>
    success(null),
  ),
  http.post(`${TAURI_ENDPOINT}/rebuild_codex_usage`, () =>
    success({ imported: 0, skipped: 0, errors: [] }),
  ),
  http.post(`${TAURI_ENDPOINT}/fetch_exchange_rates`, () =>
    success({ base: "USD", rates: { USD: 1, CNY: 7.2 }, fetchedAt: 0 }),
  ),

  http.post(`${TAURI_ENDPOINT}/sync_codex_desktop_model_state`, () =>
    success({
      model: "deepseek-flash",
      reasoningEffort: "high",
      desktopDetected: true,
      sqliteUpdated: true,
      jsonUpdated: true,
      catalogWritten: true,
      warnings: [],
    }),
  ),

  http.post(`${TAURI_ENDPOINT}/restart_codex_app_server_daemon`, () =>
    success("restarted"),
  ),

  http.post(`${TAURI_ENDPOINT}/acknowledge_codex_stale_clients`, () =>
    success(null),
  ),

  http.post(`${TAURI_ENDPOINT}/get_proxy_takeover_status`, () =>
    success({
      claude: false,
      codex: false,
    }),
  ),

  http.post(`${TAURI_ENDPOINT}/get_auto_failover_enabled`, () =>
    success(false),
  ),
  http.post(`${TAURI_ENDPOINT}/get_failover_queue`, () => success([])),

  http.post(`${TAURI_ENDPOINT}/get_app_mode`, async ({ request }) => {
    const { appType } = await withJson<{ appType: AppId }>(request);
    return success({
      mode: "direct",
      attached: false,
      routeProviderId: null,
      directProviderId: getCurrentProviderId(appType) || null,
    });
  }),
  http.post(`${TAURI_ENDPOINT}/set_proxy_route`, () => success(null)),
  http.post(`${TAURI_ENDPOINT}/take_startup_attach_failures`, () =>
    success([]),
  ),
  http.post(`${TAURI_ENDPOINT}/add_to_failover_queue`, () => success(true)),
  http.post(`${TAURI_ENDPOINT}/remove_from_failover_queue`, () =>
    success(true),
  ),

  http.post(`${TAURI_ENDPOINT}/get_provider_health`, () =>
    success({
      provider_id: "mock-provider",
      app_type: "claude",
      is_healthy: true,
      consecutive_failures: 0,
      last_success_at: null,
      last_failure_at: null,
      last_error: null,
      updated_at: new Date().toISOString(),
    }),
  ),

  http.post(`${TAURI_ENDPOINT}/get_privacy_filter_config`, () =>
    success({ enabled: false, filterToolResults: false }),
  ),
  http.post(`${TAURI_ENDPOINT}/get_global_proxy_url`, () => success(null)),
  http.post(
    `${TAURI_ENDPOINT}/get_proxy_config_for_app`,
    async ({ request }) => {
      const { appType } = await withJson<{ appType: string }>(request);
      return success({
        appType,
        enabled: false,
        autoFailoverEnabled: false,
        maxRetries: 3,
        streamingFirstByteTimeout: 60,
        streamingIdleTimeout: 120,
        nonStreamingTimeout: 600,
        circuitFailureThreshold: 4,
        circuitSuccessThreshold: 2,
        circuitTimeoutSeconds: 60,
        circuitErrorRateThreshold: 0.6,
        circuitMinRequests: 10,
      });
    },
  ),
];
