use http::header::{HeaderValue, InvalidHeaderValue};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

pub use crate::settings::CustomEndpoint;

#[allow(dead_code)]
pub(crate) fn parse_billing_multiplier(raw: &str) -> Result<rust_decimal::Decimal, String> {
    let raw = raw.trim();
    let syntax_ok = !raw.is_empty() && raw.bytes().all(|c| c.is_ascii_digit() || c == b'.');
    raw.parse::<rust_decimal::Decimal>()
        .ok()
        .filter(|v| {
            syntax_ok
                && *v >= rust_decimal::Decimal::ZERO
                && *v <= rust_decimal::Decimal::from(1000)
        })
        .ok_or_else(|| "Billing multiplier must be a decimal from 0 to 1000.".to_string())
}

#[allow(dead_code)]
pub(crate) fn billing_multiplier(provider: &Provider) -> rust_decimal::Decimal {
    provider
        .meta
        .as_ref()
        .and_then(|meta| meta.billing_multiplier.as_deref())
        .and_then(|raw| parse_billing_multiplier(raw).ok())
        .unwrap_or(rust_decimal::Decimal::ONE)
}

// SSOT 模式：不再写供应商副本文件

/// 供应商结构体
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Provider {
    pub id: String,
    pub name: String,
    #[serde(rename = "settingsConfig")]
    pub settings_config: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(rename = "websiteUrl")]
    pub website_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(rename = "createdAt")]
    pub created_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(rename = "sortIndex")]
    pub sort_index: Option<usize>,
    /// 备注信息
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    /// 供应商元数据（不写入 live 配置，仅存于应用数据库 / 配置）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meta: Option<ProviderMeta>,
    /// 图标名称（如 "openai", "anthropic"）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// 图标颜色（Hex 格式，如 "#00A67E"）
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(rename = "iconColor")]
    pub icon_color: Option<String>,
    /// 是否加入故障转移队列
    #[serde(default)]
    #[serde(rename = "inFailoverQueue")]
    pub in_failover_queue: bool,
}

/// `category` 是否标着官方卡。这是唯一比较 `"official"` 的地方；各应用的
/// `is_official*` 在此之外还各有自己的认法。
pub fn is_official_category(category: Option<&str>) -> bool {
    category == Some("official")
}

impl Provider {
    pub fn has_official_category(&self) -> bool {
        is_official_category(self.category.as_deref())
    }

    /// 从现有 ID 创建供应商
    pub fn with_id(
        id: String,
        name: String,
        settings_config: Value,
        website_url: Option<String>,
    ) -> Self {
        Self {
            id,
            name,
            settings_config,
            website_url,
            category: None,
            created_at: None,
            sort_index: None,
            notes: None,
            meta: None,
            icon: None,
            icon_color: None,
            in_failover_queue: false,
        }
    }

    /// Whether the provider form's "auth field" was explicitly set to
    /// ANTHROPIC_API_KEY. The form only persists `meta.apiKeyField` for the
    /// non-default choice, so `None` means the default ANTHROPIC_AUTH_TOKEN.
    pub fn claude_uses_api_key_field(&self) -> bool {
        self.meta
            .as_ref()
            .and_then(|m| m.api_key_field.as_deref())
            .map(|field| field.eq_ignore_ascii_case("ANTHROPIC_API_KEY"))
            .unwrap_or(false)
    }

    pub fn codex_fast_mode_enabled(&self) -> bool {
        self.meta
            .as_ref()
            .map(|m| m.codex_fast_mode_enabled())
            .unwrap_or(false)
    }
}

/// 供应商管理器
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ProviderManager {
    pub providers: IndexMap<String, Provider>,
    pub current: String,
}

/// Codex Responses -> Chat Completions 的 reasoning 能力描述。
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
pub struct CodexChatReasoningConfig {
    #[serde(rename = "supportsThinking", skip_serializing_if = "Option::is_none")]
    pub supports_thinking: Option<bool>,
    #[serde(rename = "supportsEffort", skip_serializing_if = "Option::is_none")]
    pub supports_effort: Option<bool>,
    #[serde(rename = "thinkingParam", skip_serializing_if = "Option::is_none")]
    pub thinking_param: Option<String>,
    #[serde(rename = "effortParam", skip_serializing_if = "Option::is_none")]
    pub effort_param: Option<String>,
    #[serde(rename = "effortValueMode", skip_serializing_if = "Option::is_none")]
    pub effort_value_mode: Option<String>,
    /// 声明性字段：标注上游 reasoning 的回传位置（reasoning_content / reasoning /
    /// reasoning_details / think_tags）。
    #[serde(rename = "outputFormat", skip_serializing_if = "Option::is_none")]
    pub output_format: Option<String>,
    /// 运行时字段（不持久化、不进 meta）：当前请求模型在平台侧声明的合法 effort 档位。
    #[serde(skip)]
    pub effort_levels: Option<Vec<String>>,
}

/// Local proxy request overrides applied after route/protocol transforms.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LocalProxyRequestOverrides {
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub headers: HashMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<serde_json::Value>,
}

impl LocalProxyRequestOverrides {
    pub fn is_empty(&self) -> bool {
        self.headers.is_empty() && self.body.is_none()
    }
}

/// 供应商元数据
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ProviderMeta {
    /// 自定义端点列表（按 URL 去重存储）
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub custom_endpoints: HashMap<String, CustomEndpoint>,
    /// 是否在写入 live 时应用通用配置片段
    #[serde(
        rename = "commonConfigEnabled",
        skip_serializing_if = "Option::is_none"
    )]
    pub common_config_enabled: Option<bool>,
    /// 请求地址管理：测速后自动选择最佳端点
    #[serde(rename = "endpointAutoSelect", skip_serializing_if = "Option::is_none")]
    pub endpoint_auto_select: Option<bool>,
    /// 合作伙伴标记（前端使用 isPartner，保持字段名一致）
    #[serde(rename = "isPartner", skip_serializing_if = "Option::is_none")]
    pub is_partner: Option<bool>,
    /// 合作伙伴促销 key
    #[serde(
        rename = "partnerPromotionKey",
        skip_serializing_if = "Option::is_none"
    )]
    pub partner_promotion_key: Option<String>,
    /// Explicit opt-in multiplier for future proxy cost estimates. Legacy costMultiplier remains inert.
    #[serde(rename = "billingMultiplier", skip_serializing_if = "Option::is_none")]
    pub billing_multiplier: Option<String>,
    /// 兼容旧配置保留字段（不参与计费计算）
    #[serde(rename = "costMultiplier", skip_serializing_if = "Option::is_none")]
    pub cost_multiplier: Option<String>,
    /// 已停用：供应商级计费模式覆盖（response/request）。只为与旧版设备同步时原样往返保留
    #[serde(rename = "pricingModelSource", skip_serializing_if = "Option::is_none")]
    pub pricing_model_source: Option<String>,
    /// 每日消费限额（USD）
    #[serde(rename = "limitDailyUsd", skip_serializing_if = "Option::is_none")]
    pub limit_daily_usd: Option<String>,
    /// 每月消费限额（USD）
    #[serde(rename = "limitMonthlyUsd", skip_serializing_if = "Option::is_none")]
    pub limit_monthly_usd: Option<String>,
    /// API 格式（Claude / Codex 路由协议转换使用）
    /// - "anthropic": 原生 Anthropic Messages API
    /// - "openai_chat": OpenAI Chat Completions 格式
    /// - "openai_responses": OpenAI Responses API 格式
    #[serde(rename = "apiFormat", skip_serializing_if = "Option::is_none")]
    pub api_format: Option<String>,
    /// Claude 认证字段名（"ANTHROPIC_AUTH_TOKEN" 或 "ANTHROPIC_API_KEY"）
    #[serde(rename = "apiKeyField", skip_serializing_if = "Option::is_none")]
    pub api_key_field: Option<String>,
    /// 是否将 base_url 视为完整 API 端点（不拼接 endpoint 路径）
    #[serde(rename = "isFullUrl", skip_serializing_if = "Option::is_none")]
    pub is_full_url: Option<bool>,
    /// Prompt cache key for OpenAI Responses-compatible endpoints.
    #[serde(rename = "promptCacheKey", skip_serializing_if = "Option::is_none")]
    pub prompt_cache_key: Option<String>,
    /// Session-based prompt-cache routing for Codex Responses -> Chat conversions.
    #[serde(rename = "promptCacheRouting", skip_serializing_if = "Option::is_none")]
    pub prompt_cache_routing: Option<String>,
    /// Codex priority tier flag (`service_tier = "priority"`).
    #[serde(rename = "codexFastMode", skip_serializing_if = "Option::is_none")]
    pub codex_fast_mode: Option<bool>,
    /// Codex Responses -> Chat Completions reasoning capability metadata.
    #[serde(rename = "codexChatReasoning", skip_serializing_if = "Option::is_none")]
    pub codex_chat_reasoning: Option<CodexChatReasoningConfig>,
    /// Claude 路由经 OpenAI Chat / Responses 转发时怎么发思考档位。
    #[serde(
        rename = "claudeReasoningEffort",
        skip_serializing_if = "Option::is_none"
    )]
    pub claude_reasoning_effort: Option<String>,
    /// Codex → Anthropic path: whether to emulate the Claude Code client.
    #[serde(
        rename = "impersonateClaudeCode",
        skip_serializing_if = "Option::is_none"
    )]
    pub impersonate_claude_code: Option<bool>,
    /// Codex → Anthropic path: override the Anthropic `max_tokens` (output ceiling).
    #[serde(rename = "maxOutputTokens", skip_serializing_if = "Option::is_none")]
    pub max_output_tokens: Option<u64>,
    /// Custom User-Agent for local proxy routing.
    #[serde(rename = "customUserAgent", skip_serializing_if = "Option::is_none")]
    pub custom_user_agent: Option<String>,
    /// Local proxy request overrides applied to the transformed upstream request.
    #[serde(
        rename = "localProxyRequestOverrides",
        skip_serializing_if = "Option::is_none"
    )]
    pub local_proxy_request_overrides: Option<LocalProxyRequestOverrides>,
    /// 保留兼容性字段
    #[serde(rename = "liveConfigManaged", skip_serializing_if = "Option::is_none")]
    pub live_config_managed: Option<bool>,
    /// Stack 模式下这家 Claude Code 供应商发布的模型（`mode::stack`）。
    #[serde(
        rename = "stackModels",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub stack_models: Option<Vec<ClaudeStackModel>>,
}

/// Stack 模式下 Claude Code 供应商发布的一个模型。
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeStackModel {
    /// 发往上游的模型名。
    pub model: String,
    /// 选择器里的显示名，没有时用模型名。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    /// 上游是 1M 窗口。
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub one_m: bool,
}

/// 解析 Provider 级自定义 User-Agent 字符串（单一真理来源）。
pub fn parse_custom_user_agent(
    raw: Option<&str>,
) -> Result<Option<HeaderValue>, InvalidHeaderValue> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        Some(ua) => HeaderValue::from_str(ua).map(Some),
        None => Ok(None),
    }
}

impl ProviderMeta {
    pub fn codex_fast_mode_enabled(&self) -> bool {
        self.codex_fast_mode.unwrap_or(false)
    }

    /// 经校验的 Provider 级自定义 User-Agent。见 [`parse_custom_user_agent`]。
    pub fn custom_user_agent_header(&self) -> Result<Option<HeaderValue>, InvalidHeaderValue> {
        parse_custom_user_agent(self.custom_user_agent.as_deref())
    }
}

impl ProviderManager {
    /// 获取所有供应商
    pub fn get_all_providers(&self) -> &IndexMap<String, Provider> {
        &self.providers
    }
}

// ============================================================================
// ZCode 供应商配置结构
// ============================================================================

/// ZCode 供应商的 settings_config 结构
///
/// ZCode (zcode.z.ai) 的个人供应商规则位于 `~/.zcode/v2/provider_config.json`，
/// 通过 `kind` 字段指定供应商类型（anthropic / openai-compatible / openai），
/// 凭据嵌套在 `options`（baseURL / apiKey）。
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ZCodeProviderConfig {
    /// 供应商显示名称
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,

    /// 供应商类型："anthropic" | "openai-compatible" | "openai"
    #[serde(default)]
    pub kind: String,

    /// 供应商选项（API 密钥、基础 URL 等）
    #[serde(default)]
    pub options: ZCodeProviderOptions,

    /// 是否启用（可为 true/false/null）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,

    /// 来源标记（如 "custom"）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,

    /// 模型定义映射（IndexMap 保持用户配置的模型顺序，写入 modelOrder 时不变）
    #[serde(default)]
    pub models: IndexMap<String, ZCodeModel>,

    /// 捕获所有未明确定义的顶层字段，确保 import/live-sync 不会丢失
    /// ZCode 配置中的额外属性。
    #[serde(flatten, default, skip_serializing_if = "HashMap::is_empty")]
    pub extra: HashMap<String, Value>,
}

/// ZCode 供应商选项
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ZCodeProviderOptions {
    /// API 基础 URL
    #[serde(rename = "baseURL", skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,

    /// API 密钥
    #[serde(rename = "apiKey", skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,

    /// 额外选项（headers 等）
    #[serde(flatten, default, skip_serializing_if = "HashMap::is_empty")]
    pub extra: HashMap<String, Value>,
}

/// ZCode 模型定义
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ZCodeModel {
    /// 模型限制（上下文和输出 token 数）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<ZCodeModelLimit>,

    /// 模型输入/输出模态
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modalities: Option<ZCodeModelModalities>,

    /// reasoning 能力描述
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<Value>,

    /// 额外字段
    #[serde(flatten, default, skip_serializing_if = "HashMap::is_empty")]
    pub extra: HashMap<String, Value>,
}

/// ZCode 模型限制
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ZCodeModelLimit {
    /// 上下文 token 限制
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<u64>,

    /// 输出 token 限制
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<u64>,
}

/// ZCode 模型输入/输出模态
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ZCodeModelModalities {
    /// 输入模态（如 ["text"]）
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub input: Vec<String>,

    /// 输出模态（如 ["text"]）
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub output: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn provider_meta_roundtrips_max_output_tokens() {
        let meta = ProviderMeta {
            max_output_tokens: Some(32768),
            ..Default::default()
        };

        let serialized = serde_json::to_value(&meta).expect("serialize ProviderMeta");
        assert_eq!(serialized["maxOutputTokens"], json!(32768));

        let deserialized: ProviderMeta =
            serde_json::from_value(serialized).expect("deserialize ProviderMeta");
        assert_eq!(deserialized.max_output_tokens, Some(32768));
    }

    #[test]
    fn provider_meta_omits_max_output_tokens_when_none() {
        let serialized =
            serde_json::to_value(ProviderMeta::default()).expect("serialize ProviderMeta");
        assert!(serialized.get("maxOutputTokens").is_none());
    }

    #[test]
    fn provider_meta_roundtrips_local_proxy_request_overrides() {
        let meta = ProviderMeta {
            local_proxy_request_overrides: Some(LocalProxyRequestOverrides {
                headers: HashMap::from([("x-custom-header".to_string(), "value".to_string())]),
                body: Some(json!({
                    "reasoning": { "effort": "high" },
                    "metadata": null
                })),
            }),
            ..Default::default()
        };

        let serialized = serde_json::to_value(&meta).expect("serialize ProviderMeta");
        assert_eq!(
            serialized["localProxyRequestOverrides"]["headers"]["x-custom-header"],
            json!("value")
        );
        assert_eq!(
            serialized["localProxyRequestOverrides"]["body"]["reasoning"]["effort"],
            json!("high")
        );

        let deserialized: ProviderMeta =
            serde_json::from_value(serialized).expect("deserialize ProviderMeta");
        let overrides = deserialized
            .local_proxy_request_overrides
            .expect("overrides should round-trip");
        assert_eq!(
            overrides.headers.get("x-custom-header").map(String::as_str),
            Some("value")
        );
        assert_eq!(
            overrides.body,
            Some(json!({
                "reasoning": { "effort": "high" },
                "metadata": null
            }))
        );
    }

    #[test]
    fn provider_with_id_populates_defaults() {
        let settings = json!({ "apiKey": "secret" });
        let provider = Provider::with_id(
            "p1".into(),
            "Test Provider".into(),
            settings.clone(),
            Some("https://example.com".into()),
        );

        assert_eq!(provider.id, "p1");
        assert_eq!(provider.name, "Test Provider");
        assert_eq!(provider.settings_config, settings);
        assert_eq!(provider.website_url.as_deref(), Some("https://example.com"));
        assert!(provider.category.is_none());
        assert!(provider.created_at.is_none());
        assert!(provider.sort_index.is_none());
        assert!(provider.notes.is_none());
        assert!(provider.meta.is_none());
        assert!(!provider.in_failover_queue);
    }

    #[test]
    fn provider_manager_get_all_providers_returns_map() {
        let mut manager = ProviderManager::default();
        manager.providers.insert(
            "a".into(),
            Provider::with_id("a".into(), "A".into(), json!({}), None),
        );
        manager.providers.insert(
            "b".into(),
            Provider::with_id("b".into(), "B".into(), json!({}), None),
        );

        let all = manager.get_all_providers();
        assert_eq!(all.len(), 2);
        assert!(all.contains_key("a"));
        assert!(all.contains_key("b"));
    }
}
