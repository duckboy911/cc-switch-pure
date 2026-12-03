import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { providersApi, settingsApi, type AppId } from "@/lib/api";
import type { ProviderEditorSave, SwitchResult } from "@/lib/api/providers";
import { parseLiveEditConflict } from "@/lib/errors/liveEditConflict";
import type { Provider, Settings } from "@/types";
import {
  extractErrorMessage,
  translatePiProviderMutationError,
} from "@/utils/errorUtils";
import { generateUUID } from "@/utils/uuid";
import { appHas } from "@/config/appSpecs";
import { invalidatePiProviderCaches } from "@/lib/query/pi";
import { invalidateZcodeProviderCaches } from "@/hooks/useZcode";

export const useAddProviderMutation = (appId: AppId) => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: async (
      providerInput: Omit<Provider, "id"> & {
        providerKey?: string;
        addToLive?: boolean;
        editorSave?: ProviderEditorSave;
      },
    ) => {
      const { providerKey, addToLive, editorSave, ...rest } = providerInput;
      let id: string;
      if (appHas(appId, "additive")) {
        if (!providerKey) {
          throw new Error(`Provider key is required for ${appId}`);
        }
        id = providerKey;
      } else {
        id = generateUUID();
      }
      const newProvider: Provider = {
        ...rest,
        id,
        createdAt: Date.now(),
      };

      await providersApi.add(newProvider, appId, addToLive, editorSave);
      return { provider: newProvider };
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["providers", appId] });
      if (appId === "zcode") {
        await invalidateZcodeProviderCaches(queryClient);
      }
      toast.success(
        t("notifications.providerAdded", {
          defaultValue: "供应商已添加",
        }),
        { closeButton: true },
      );
    },
    onError: (error: Error) => {
      if (parseLiveEditConflict(error)) return;
      const rawDetail = extractErrorMessage(error);
      const detail =
        (appHas(appId, "piFamily")
          ? translatePiProviderMutationError(rawDetail, t)
          : "") ||
        rawDetail ||
        t("common.unknown");
      toast.error(
        t("notifications.addFailed", {
          defaultValue: "添加供应商失败: {{error}}",
          error: detail,
        }),
      );
    },
    onSettled: async () => {
      if (appHas(appId, "piFamily")) {
        await invalidatePiProviderCaches(queryClient, appId);
      }
    },
  });
};

export const useUpdateProviderMutation = (appId: AppId) => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: async ({
      provider,
      originalId,
      editorSave,
    }: {
      provider: Provider;
      originalId?: string;
      editorSave?: ProviderEditorSave;
    }) => {
      await providersApi.update(provider, appId, originalId, editorSave);
      return provider;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["providers", appId] });
      if (appId === "zcode") {
        await invalidateZcodeProviderCaches(queryClient);
      }
      toast.success(
        t("notifications.updateSuccess", {
          defaultValue: "供应商更新成功",
        }),
        { closeButton: true },
      );
    },
    onError: (error: Error) => {
      if (parseLiveEditConflict(error)) return;
      const rawDetail = extractErrorMessage(error);
      const detail =
        (appHas(appId, "piFamily")
          ? translatePiProviderMutationError(rawDetail, t)
          : "") ||
        rawDetail ||
        t("common.unknown");
      toast.error(
        t("notifications.updateFailed", {
          defaultValue: "更新供应商失败: {{error}}",
          error: detail,
        }),
      );
    },
    onSettled: async () => {
      if (appHas(appId, "piFamily")) {
        await invalidatePiProviderCaches(queryClient, appId);
      }
    },
  });
};

export const useDeleteProviderMutation = (appId: AppId) => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: async (providerId: string) => {
      await providersApi.delete(providerId, appId);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["providers", appId] });
      if (appId === "zcode") {
        await invalidateZcodeProviderCaches(queryClient);
      }
      toast.success(
        t("notifications.deleteSuccess", {
          defaultValue: "供应商已删除",
        }),
        { closeButton: true },
      );
    },
    onError: (error: Error) => {
      const rawDetail = extractErrorMessage(error);
      const detail =
        (appHas(appId, "piFamily")
          ? translatePiProviderMutationError(rawDetail, t)
          : "") ||
        rawDetail ||
        t("common.unknown");
      toast.error(
        t("notifications.deleteFailed", {
          defaultValue: "删除供应商失败: {{error}}",
          error: detail,
        }),
      );
    },
    onSettled: async () => {
      if (appHas(appId, "piFamily")) {
        await invalidatePiProviderCaches(queryClient, appId);
      }
    },
  });
};

export const useSwitchProviderMutation = (appId: AppId) => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: async (providerId: string): Promise<SwitchResult> => {
      return await providersApi.switch(providerId, appId);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["providers", appId] });
      if (appId === "zcode") {
        await invalidateZcodeProviderCaches(queryClient);
      }
    },
    onError: (error: Error) => {
      const rawDetail = extractErrorMessage(error);
      const detail =
        (appHas(appId, "piFamily")
          ? translatePiProviderMutationError(rawDetail, t)
          : "") ||
        rawDetail ||
        t("common.unknown");
      toast.error(
        t("notifications.switchFailedTitle", { defaultValue: "切换失败" }),
        {
          description: t("notifications.switchFailed", {
            defaultValue: "切换失败：{{error}}",
            error: detail,
          }),
          duration: 6000,
          action: {
            label: t("common.copy", { defaultValue: "复制" }),
            onClick: () => {
              navigator.clipboard?.writeText(detail).catch(() => undefined);
            },
          },
        },
      );
    },
    onSettled: async () => {
      if (appHas(appId, "piFamily")) {
        await invalidatePiProviderCaches(queryClient, appId);
      }
    },
  });
};

export const useSaveSettingsMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (settings: Settings) => {
      await settingsApi.save(settings);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
  });
};
