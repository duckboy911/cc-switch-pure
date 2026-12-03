import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { providersApi } from "@/lib/api/providers";
import type { AppId } from "@/lib/api/types";
import type { Provider } from "@/types";
export { useSettingsQuery } from "./settings";

const sortProviders = (
  providers: Record<string, Provider>,
): Record<string, Provider> => {
  const sortedEntries = Object.values(providers)
    .sort((a, b) => {
      const indexA = a.sortIndex ?? Number.MAX_SAFE_INTEGER;
      const indexB = b.sortIndex ?? Number.MAX_SAFE_INTEGER;
      if (indexA !== indexB) {
        return indexA - indexB;
      }

      const timeA = a.createdAt ?? 0;
      const timeB = b.createdAt ?? 0;
      if (timeA === timeB) {
        return a.name.localeCompare(b.name, "zh-CN");
      }
      return timeA - timeB;
    })
    .map((provider) => [provider.id, provider] as const);

  return Object.fromEntries(sortedEntries);
};

export interface ProvidersQueryData {
  providers: Record<string, Provider>;
  currentProviderId: string;
}

export interface UseProvidersQueryOptions {
  isProxyRunning?: boolean;
  enabled?: boolean;
}

export const providersQueryOptions = (appId: AppId) => ({
  queryKey: ["providers", appId] as const,
  gcTime: Infinity,
  queryFn: async (): Promise<ProvidersQueryData> => {
    let providers: Record<string, Provider> = {};
    let currentProviderId = "";

    try {
      providers = await providersApi.getAll(appId);
    } catch (error) {
      console.error("获取供应商列表失败:", error);
    }

    try {
      currentProviderId = await providersApi.getCurrent(appId);
    } catch (error) {
      console.error("获取当前供应商失败:", error);
    }

    return {
      providers: sortProviders(providers),
      currentProviderId,
    };
  },
});

export const useProvidersQuery = (
  appId: AppId,
  options?: UseProvidersQueryOptions,
): UseQueryResult<ProvidersQueryData> => {
  const { isProxyRunning = false, enabled = true } = options || {};

  return useQuery({
    ...providersQueryOptions(appId),
    enabled,
    refetchInterval: isProxyRunning ? 10000 : false,
  });
};
