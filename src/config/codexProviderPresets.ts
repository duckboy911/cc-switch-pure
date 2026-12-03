/**
 * Codex 预设供应商配置模板（仅保留纯净官方与通用兼容模板，无任何商业赞助或返利链接）
 */
import type {
  CodexApiFormat,
  CodexCatalogModel,
  CodexChatReasoning,
  PromptCacheRoutingMode,
  ProviderCategory,
} from "../types";
import type { PresetTheme } from "./claudeProviderPresets";
import type { PresetFamilyFields } from "./presetFamilies";

export interface CodexProviderPreset extends PresetFamilyFields {
  name: string;
  nameKey?: string;
  websiteUrl: string;
  apiKeyUrl?: string;
  auth: Record<string, any>;
  config: string;
  isOfficial?: boolean;
  category?: ProviderCategory;
  isCustomTemplate?: boolean;
  endpointCandidates?: string[];
  theme?: PresetTheme;
  icon?: string;
  iconColor?: string;
  apiFormat?: CodexApiFormat;
  modelCatalog?: CodexCatalogModel[];
  codexChatReasoning?: CodexChatReasoning;
  promptCacheRouting?: PromptCacheRoutingMode;
  hidden?: boolean;
}

/**
 * 生成第三方供应商的 auth.json
 */
export function generateThirdPartyAuth(apiKey: string): Record<string, any> {
  return {
    OPENAI_API_KEY: apiKey || "",
  };
}

/**
 * 生成第三方供应商的 config.toml
 */
export function generateThirdPartyConfig(
  providerName: string,
  baseUrl: string,
  modelName = "gpt-5.4",
  options?: {
    requiresOpenAiAuth?: boolean;
  },
): string {
  const tomlString = (value: string) => JSON.stringify(value);
  const requiresOpenAiAuth = options?.requiresOpenAiAuth ?? true;

  return `model_provider = "custom"
model = ${tomlString(modelName)}
model_reasoning_effort = "high"

[model_providers.custom]
name = ${tomlString(providerName)}
base_url = ${tomlString(baseUrl)}
wire_api = "responses"
requires_openai_auth = ${requiresOpenAiAuth}`;
}

export const codexProviderPresets: CodexProviderPreset[] = [
  {
    name: "OpenAI Official",
    websiteUrl: "https://chatgpt.com/codex",
    isOfficial: true,
    category: "official",
    auth: {},
    config: "",
    theme: {
      icon: "codex",
      backgroundColor: "#1F2937",
      textColor: "#FFFFFF",
    },
    icon: "openai",
    iconColor: "#00A67E",
  },
  {
    name: "OpenAI API",
    websiteUrl: "https://platform.openai.com",
    apiKeyUrl: "https://platform.openai.com/api-keys",
    category: "official",
    auth: generateThirdPartyAuth(""),
    config: generateThirdPartyConfig(
      "openai",
      "https://api.openai.com/v1",
      "gpt-5.4",
    ),
    endpointCandidates: ["https://api.openai.com/v1"],
    apiFormat: "openai_responses",
    theme: {
      icon: "codex",
      backgroundColor: "#10A37F",
      textColor: "#FFFFFF",
    },
    icon: "openai",
    iconColor: "#10A37F",
  },
  {
    name: "Azure OpenAI",
    websiteUrl:
      "https://learn.microsoft.com/en-us/azure/ai-foundry/openai/how-to/codex",
    category: "cloud_provider",
    auth: generateThirdPartyAuth(""),
    config: `model_provider = "custom"
model = "gpt-5.4"
model_reasoning_effort = "high"

[model_providers.custom]
name = "Azure OpenAI"
base_url = "https://YOUR_RESOURCE_NAME.openai.azure.com/openai"
env_key = "OPENAI_API_KEY"
query_params = { "api-version" = "2025-04-01-preview" }
wire_api = "responses"
requires_openai_auth = true`,
    endpointCandidates: ["https://YOUR_RESOURCE_NAME.openai.azure.com/openai"],
    apiFormat: "openai_responses",
    theme: {
      icon: "codex",
      backgroundColor: "#0078D4",
      textColor: "#FFFFFF",
    },
    icon: "azure",
    iconColor: "#0078D4",
  },
  {
    name: "OpenAI Responses Compatible",
    websiteUrl: "https://platform.openai.com/docs/api-reference/responses",
    category: "custom",
    isCustomTemplate: true,
    apiFormat: "openai_responses",
    auth: generateThirdPartyAuth(""),
    config: generateThirdPartyConfig("custom", "", "gpt-5.4"),
    theme: {
      icon: "generic",
    },
  },
  {
    name: "OpenAI Chat Compatible",
    websiteUrl: "https://platform.openai.com/docs/api-reference/chat",
    category: "custom",
    isCustomTemplate: true,
    apiFormat: "openai_chat",
    auth: generateThirdPartyAuth(""),
    config: generateThirdPartyConfig("custom", "", "gpt-5.4"),
    theme: {
      icon: "generic",
    },
  },
  {
    name: "Anthropic Compatible",
    websiteUrl: "https://docs.anthropic.com/",
    category: "custom",
    isCustomTemplate: true,
    apiFormat: "anthropic",
    auth: generateThirdPartyAuth(""),
    config: generateThirdPartyConfig(
      "anthropic",
      "https://api.anthropic.com",
      "claude-sonnet-4-5",
    ),
    endpointCandidates: ["https://api.anthropic.com"],
    theme: {
      icon: "generic",
    },
  },
];
