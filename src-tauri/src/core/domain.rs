use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TargetAgent {
    ClaudeCode,
    Codex,
}

impl TargetAgent {
    pub fn as_label(self) -> &'static str {
        match self {
            Self::ClaudeCode => "Claude Code",
            Self::Codex => "Codex",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClaudeAuthField {
    AnthropicAuthToken,
    AnthropicApiKey,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClaudeModelConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sonnet_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opus_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub haiku_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub small_fast_model: Option<String>,
}

impl ClaudeModelConfig {
    pub fn normalized(&self) -> Self {
        Self {
            model: normalize_optional(self.model.as_deref()),
            sonnet_model: normalize_optional(self.sonnet_model.as_deref()),
            opus_model: normalize_optional(self.opus_model.as_deref()),
            haiku_model: normalize_optional(self.haiku_model.as_deref()),
            small_fast_model: normalize_optional(self.small_fast_model.as_deref()),
        }
    }
}

pub(crate) fn normalize_optional(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

pub const DEFAULT_CODEX_WIRE_API: &str = "responses";
pub const DEFAULT_IMPORTED_PROVIDER_NAME: &str = "当前配置 (已导入)";

fn default_codex_wire_api() -> String {
    DEFAULT_CODEX_WIRE_API.to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum CodexProviderSettings {
    ThirdPartyRelay {
        base_url: String,
        api_key: String,
        #[serde(default = "default_codex_wire_api")]
        wire_api: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model_reasoning_effort: Option<String>,
    },
    OfficialApiKey {
        api_key: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model_reasoning_effort: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum ClaudeProviderSettings {
    ThirdPartyRelay {
        base_url: String,
        api_key: String,
        auth_field: ClaudeAuthField,
        #[serde(default)]
        models: ClaudeModelConfig,
    },
    OfficialApiKey {
        api_key: String,
        #[serde(default)]
        models: ClaudeModelConfig,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "target_agent", content = "settings", rename_all = "snake_case")]
pub enum ProviderSpec {
    ClaudeCode(ClaudeProviderSettings),
    Codex(CodexProviderSettings),
}

impl ProviderSpec {
    pub fn target_agent(&self) -> TargetAgent {
        match self {
            Self::ClaudeCode(_) => TargetAgent::ClaudeCode,
            Self::Codex(_) => TargetAgent::Codex,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub spec: ProviderSpec,
}

impl Provider {
    pub fn target_agent(&self) -> TargetAgent {
        self.spec.target_agent()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateProviderInput {
    pub name: String,
    pub spec: ProviderSpec,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateProviderInput {
    pub id: String,
    pub name: String,
    pub spec: ProviderSpec,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConfigDriftKind {
    OwnedFieldsMismatch,
    LiveConfigMissing,
    LiveConfigUnreadable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConfigDrift {
    pub kind: ConfigDriftKind,
    pub summary: String,
    #[serde(default)]
    pub changed_fields: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TargetAgentSnapshot {
    pub target_agent: TargetAgent,
    pub live_config_path: String,
    pub active_provider_id: Option<String>,
    pub providers: Vec<Provider>,
    pub config_drift: Option<ConfigDrift>,
}
