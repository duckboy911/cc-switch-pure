import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { useTranslation } from "react-i18next";
import { providersApi, type AppId } from "@/lib/api";
import type { Provider } from "@/types";
import type { ProviderEditorSave } from "@/lib/api/providers";
import {
  useAddProviderMutation,
  useUpdateProviderMutation,
  useDeleteProviderMutation,
  useSwitchProviderMutation,
  invalidatePiProviderCaches,
} from "@/lib/query";
import { appHas } from "@/config/appSpecs";
import { invalidateZcodeProviderCaches } from "@/hooks/useZcode";
import {
  extractErrorMessage,
  translatePiProviderMutationError,
} from "@/utils/errorUtils";
import { routeSwitchNotification } from "@/utils/routeSwitchNotification";
import { supportsOfficialProxyTakeover } from "@/utils/providerCapabilities";
import { getRoutingReason } from "@/utils/routingReason";
import { logFrontendInfo } from "@/lib/frontendLogger";

/**
 * Hook for managing Claude Code / Codex provider actions (add, update, delete, switch).
 */
export function useProviderActions(
  activeApp: AppId,
  isProxyTakeover?: boolean,
) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const addProviderMutation = useAddProviderMutation(activeApp);
  const updateProviderMutation = useUpdateProviderMutation(activeApp);
  const deleteProviderMutation = useDeleteProviderMutation(activeApp);
  const switchProviderMutation = useSwitchProviderMutation(activeApp);

  const addProvider = useCallback(
    async (
      provider: Omit<Provider, "id"> & {
        providerKey?: string;
        addToLive?: boolean;
        editorSave?: ProviderEditorSave;
      },
    ) => {
      await addProviderMutation.mutateAsync(provider);
    },
    [addProviderMutation],
  );

  const updateProvider = useCallback(
    async (
      provider: Provider,
      originalId?: string,
      editorSave?: ProviderEditorSave,
    ) => {
      await updateProviderMutation.mutateAsync({
        provider,
        originalId,
        editorSave,
      });
    },
    [updateProviderMutation],
  );

  const switchProvider = useCallback(
    async (provider: Provider, options?: { acknowledgedRouting?: boolean }) => {
      const routingReady =
        isProxyTakeover === true || options?.acknowledgedRouting === true;
      const proxyRequiredReason = routingReady
        ? null
        : getRoutingReason(activeApp, provider, t);

      if (proxyRequiredReason) {
        logFrontendInfo(
          `[SWITCH] ${activeApp} 直连切到 ${provider.id}，提示需要路由：${proxyRequiredReason}`,
        );
        toast.warning(
          t("notifications.proxyRequiredForSwitch", {
            reason: proxyRequiredReason,
            defaultValue:
              "此供应商{{reason}}，需要代理服务才能正常使用，请先启动代理",
          }),
        );
      }

      const officialSupportsTakeover = supportsOfficialProxyTakeover(
        activeApp,
        provider,
      );
      if (
        isProxyTakeover &&
        provider.category === "official" &&
        !officialSupportsTakeover
      ) {
        logFrontendInfo(
          `[SWITCH] ${activeApp} 拒绝切到 ${provider.id}：路由模式下不能切到官方供应商`,
        );
        toast.error(
          t("notifications.officialBlockedByProxy", {
            defaultValue:
              "代理接管模式下不能切换到官方供应商，使用代理访问官方 API 可能导致账号被封禁",
          }),
          { duration: 6000 },
        );
        return;
      }

      try {
        const result = await switchProviderMutation.mutateAsync(provider.id);

        if (result?.warnings?.length) {
          const authCleanupCode = "codex_auth_cleanup_failed";
          if (result.warnings.some((w) => w.startsWith(authCleanupCode))) {
            toast.warning(
              t("notifications.codexAuthCleanupFailed", {
                defaultValue:
                  "切换成功，但未能删除 auth.json，官方登录凭据仍留在磁盘上；如需彻底移除请手动删除 Codex 配置目录中的 auth.json",
              }),
              { duration: 6000 },
            );
          }
          const hasOtherWarnings = result.warnings.some(
            (w) => !w.startsWith(authCleanupCode),
          );
          if (hasOtherWarnings) {
            toast.warning(
              t("notifications.backfillWarning", {
                defaultValue:
                  "切换成功，但旧供应商配置回填失败，您手动修改的配置可能未保存",
              }),
              { duration: 5000 },
            );
          }
        }

        if (!proxyRequiredReason) {
          const isAdditive = appHas(activeApp, "additive");
          const messageKey = isAdditive
            ? "notifications.addToConfigSuccess"
            : activeApp === "codex"
              ? "notifications.codexRestartRequired"
              : "notifications.switchSuccess";
          const defaultMessage = isAdditive
            ? "已添加到配置"
            : activeApp === "codex"
              ? "切换成功，请重启客户端以生效"
              : "切换成功！";
          const message = result?.route
            ? routeSwitchNotification(result.route, activeApp, provider.name, t)
            : t(messageKey, { defaultValue: defaultMessage });
          toast.success(message, { closeButton: true });
        }
      } catch {
        // Error toast handled by mutation
      }
    },
    [switchProviderMutation, activeApp, isProxyTakeover, t],
  );

  const deleteProvider = useCallback(
    async (id: string) => {
      await deleteProviderMutation.mutateAsync(id);
    },
    [deleteProviderMutation],
  );

  const removeFromLiveConfig = useCallback(
    async (provider: Provider) => {
      try {
        await providersApi.removeFromLiveConfig(provider.id, activeApp);
        await queryClient.invalidateQueries({
          queryKey: ["providers", activeApp],
        });
        if (activeApp === "zcode") {
          await invalidateZcodeProviderCaches(queryClient);
        }
        toast.success(
          t("notifications.removeFromConfigSuccess", {
            defaultValue: "已从配置移除",
          }),
          { closeButton: true },
        );
      } catch (error) {
        const rawDetail = extractErrorMessage(error);
        const detail =
          (appHas(activeApp, "piFamily")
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
      } finally {
        if (appHas(activeApp, "piFamily")) {
          await invalidatePiProviderCaches(queryClient, activeApp);
        }
      }
    },
    [activeApp, queryClient, t],
  );

  return {
    addProvider,
    updateProvider,
    switchProvider,
    deleteProvider,
    removeFromLiveConfig,
  };
}
