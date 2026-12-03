import { invoke } from "@tauri-apps/api/core";
import type {
  RouteSwitchResult,
  ProxyStatus,
  ProxyServerInfo,
  ProxyTakeoverStatus,
  GlobalProxyConfig,
  AppProxyConfig,
  ProxyStack,
  ProxyStackNotice,
  CodexDaemonRestartOutcome,
  AppModeView,
  StartupAttachFailure,
} from "@/types/proxy";

export const proxyApi = {
  // ========== 代理服务器控制 API ==========

  async startProxyServer(): Promise<ProxyServerInfo> {
    return invoke("start_proxy_server");
  },

  async stopProxyServer(): Promise<void> {
    return invoke("stop_proxy_server");
  },

  async stopProxyWithRestore(): Promise<void> {
    return invoke("stop_proxy_with_restore");
  },

  async getProxyStatus(): Promise<ProxyStatus> {
    return invoke("get_proxy_status");
  },

  // ========== 接管状态 API ==========

  async getProxyTakeoverStatus(): Promise<ProxyTakeoverStatus> {
    return invoke("get_proxy_takeover_status");
  },

  async setProxyTakeoverForApp(
    appType: string,
    enabled: boolean,
    stack = false,
    route?: string | null,
  ): Promise<void> {
    return invoke("set_proxy_takeover_for_app", {
      appType,
      enabled,
      stack,
      route: route ?? null,
    });
  },

  async setProxyRoute(
    appType: string,
    providerId: string,
  ): Promise<RouteSwitchResult> {
    return invoke("set_proxy_route", { appType, providerId });
  },

  async getAppMode(appType: string): Promise<AppModeView> {
    return invoke("get_app_mode", { appType });
  },

  async takeStartupAttachFailures(): Promise<StartupAttachFailure[]> {
    return invoke("take_startup_attach_failures");
  },

  async exitProxyAppsInMode(stack: boolean): Promise<string[]> {
    return invoke("exit_proxy_apps_in_mode", { stack });
  },

  // ========== Stack 模型 API ==========

  async getProxyStack(appType: string): Promise<ProxyStack> {
    return invoke("get_proxy_stack", { appType });
  },

  async setProxyStackMember(
    appType: string,
    providerId: string,
    enabled: boolean,
  ): Promise<ProxyStackNotice | null> {
    return invoke("set_proxy_stack_member", { appType, providerId, enabled });
  },

  async adoptCodexStackCatalog(): Promise<ProxyStackNotice | null> {
    return invoke("adopt_codex_stack_catalog");
  },

  async restartCodexAppServerDaemon(): Promise<CodexDaemonRestartOutcome> {
    return invoke("restart_codex_app_server_daemon");
  },

  async acknowledgeCodexStaleClients(): Promise<void> {
    return invoke("acknowledge_codex_stale_clients");
  },

  // ========== 全局/应用级代理配置 API ==========

  async getGlobalProxyConfig(): Promise<GlobalProxyConfig> {
    return invoke("get_global_proxy_config");
  },

  async updateGlobalProxyConfig(config: GlobalProxyConfig): Promise<void> {
    return invoke("update_global_proxy_config", { config });
  },

  async getProxyClientHost(): Promise<string> {
    return invoke("get_proxy_client_host");
  },

  async setProxyClientHost(host: string): Promise<void> {
    return invoke("set_proxy_client_host", { host });
  },

  async getProxyConfigForApp(appType: string): Promise<AppProxyConfig> {
    return invoke("get_proxy_config_for_app", { appType });
  },

  async updateProxyConfigForApp(config: AppProxyConfig): Promise<void> {
    return invoke("update_proxy_config_for_app", { config });
  },
};
