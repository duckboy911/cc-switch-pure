import { invoke } from "@tauri-apps/api/core";
import type { TFunction } from "i18next";
import { toast } from "@/lib/toast";
import { parseHeaderOverrideJson } from "@/lib/requestOverrides";

export interface FetchedModel {
  id: string;
  ownedBy: string | null;
}

export interface ModelFetchOptions {
  apiFormat?: string;
  requestHeaders?: Record<string, string>;
  includeNonChatModels?: boolean;
}

/**
 * Claude 卡片的 `meta.apiFormat` 换成取模型列表要用的格式名。
 * 只有 Gemini Native 需要换：Google 原生接口只认 `x-goog-api-key`。
 */
export function claudeModelFetchApiFormat(
  apiFormat: string | undefined,
): string | undefined {
  return apiFormat === "gemini_native" ? "google-generative-ai" : undefined;
}

/**
 * 把表单里的本地代理 Header 覆盖 JSON 解析成取模型列表时要携带的请求头。
 */
export function modelFetchRequestHeaders(
  headersJson: string,
): Record<string, string> | undefined {
  const { headers, error } = parseHeaderOverrideJson(headersJson);
  if (error || !headers || Object.keys(headers).length === 0) {
    return undefined;
  }
  return headers;
}

/**
 * 从供应商获取可用模型列表（OpenAI / Anthropic 兼容 /v1/models 端点）。
 */
export async function fetchModelsForConfig(
  baseUrl: string,
  apiKey: string,
  isFullUrl?: boolean,
  modelsUrl?: string,
  customUserAgent?: string,
  options?: ModelFetchOptions,
): Promise<FetchedModel[]> {
  return invoke("fetch_models_for_config", {
    baseUrl,
    apiKey,
    isFullUrl,
    modelsUrl,
    customUserAgent,
    apiFormat: options?.apiFormat,
    requestHeaders: options?.requestHeaders,
    includeNonChatModels: options?.includeNonChatModels,
  });
}

/**
 * 根据错误类型显示对应的 toast 提示
 */
export function showFetchModelsError(
  err: unknown,
  t: TFunction,
  opts?: { hasApiKey: boolean; hasBaseUrl: boolean },
): void {
  if (opts && !opts.hasBaseUrl && !opts.hasApiKey) {
    toast.error(t("providerForm.fetchModelsNeedConfig"));
    return;
  }
  if (opts && !opts.hasApiKey) {
    toast.error(t("providerForm.fetchModelsNeedApiKey"));
    return;
  }
  if (opts && !opts.hasBaseUrl) {
    toast.error(t("providerForm.fetchModelsNeedEndpoint"));
    return;
  }

  const msg = String(err);

  if (
    msg.includes("HTTP 401") ||
    msg.includes("HTTP 403") ||
    msg.includes("API_KEY_INVALID")
  ) {
    toast.error(t("providerForm.fetchModelsAuthFailed"));
    return;
  }
  if (
    msg.includes("All candidates failed") ||
    msg.includes("HTTP 404") ||
    msg.includes("HTTP 405")
  ) {
    toast.error(t("providerForm.fetchModelsEndpointNotFound"));
    return;
  }
  if (msg.includes("timeout") || msg.includes("timed out")) {
    toast.error(t("providerForm.fetchModelsTimeout"));
    return;
  }
  if (msg.includes("Failed to parse")) {
    toast.error(t("providerForm.fetchModelsNotSupported"));
    return;
  }

  toast.error(t("providerForm.fetchModelsFailed"));
}
