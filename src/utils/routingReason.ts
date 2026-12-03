import type { TFunction } from "i18next";
import type { AppId } from "@/lib/api";
import type { Provider } from "@/types";
import {
  extractCodexWireApi,
  isCodexAnthropicWireApi,
  isCodexChatWireApi,
} from "@/utils/codexConfigUtils";
import { providerNeedsRouting } from "@/utils/providerCapabilities";

/**
 * 这家为什么需要路由（「需要路由」徽标的说明、直连切换时的提示、对话框 F 的正文都用它）。
 * 不需要路由时返回 null。
 */
export function getRoutingReason(
  app: AppId,
  provider: Provider,
  t: TFunction,
): string | null {
  const isCodexChatFormat =
    app === "codex" &&
    (provider.meta?.apiFormat === "openai_chat" ||
      (typeof (provider.settingsConfig as Record<string, any>)?.config ===
        "string" &&
        isCodexChatWireApi(
          extractCodexWireApi(
            (provider.settingsConfig as Record<string, any>).config,
          ),
        )));
  const isCodexAnthropicFormat =
    app === "codex" &&
    (provider.meta?.apiFormat === "anthropic" ||
      (typeof (provider.settingsConfig as Record<string, any>)?.config ===
        "string" &&
        isCodexAnthropicWireApi(
          extractCodexWireApi(
            (provider.settingsConfig as Record<string, any>).config,
          ),
        )));

  if (!providerNeedsRouting(app, provider)) {
    return null;
  }

  if (provider.meta?.apiFormat === "openai_chat" && app === "claude") {
    return t("notifications.proxyReasonOpenAIChat", {
      defaultValue: "使用 OpenAI Chat 接口格式",
    });
  }
  if (provider.meta?.apiFormat === "openai_responses" && app === "claude") {
    return t("notifications.proxyReasonOpenAIResponses", {
      defaultValue: "使用 OpenAI Responses 接口格式",
    });
  }
  if (isCodexChatFormat) {
    return t("notifications.proxyReasonOpenAIChat", {
      defaultValue: "使用 OpenAI Chat 接口格式",
    });
  }
  if (isCodexAnthropicFormat) {
    return t("notifications.proxyReasonAnthropicMessages", {
      defaultValue: "使用 Anthropic Messages 接口格式",
    });
  }
  if (provider.meta?.isFullUrl) {
    return t("notifications.proxyReasonFullUrl", {
      defaultValue: "开启了完整 URL 连接模式",
    });
  }
  return t("notifications.proxyReasonRoutingRequired", {
    defaultValue: "需要本地路由处理请求",
  });
}
