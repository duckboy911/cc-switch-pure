use std::path::Path;

use serde_json::{Map, Value};

use super::domain::{ClaudeAuthField, ClaudeModelConfig, ClaudeProviderSettings};
use super::error::CoreError;
use super::json_patch::{patch_json_object, remove_key, set_string_in_place};

pub const CLAUDE_ENV_BASE_URL: &str = "ANTHROPIC_BASE_URL";
pub const CLAUDE_ENV_AUTH_TOKEN: &str = "ANTHROPIC_AUTH_TOKEN";
pub const CLAUDE_ENV_API_KEY: &str = "ANTHROPIC_API_KEY";
pub const CLAUDE_ENV_MODEL: &str = "ANTHROPIC_MODEL";
pub const CLAUDE_ENV_SONNET_MODEL: &str = "ANTHROPIC_DEFAULT_SONNET_MODEL";
pub const CLAUDE_ENV_OPUS_MODEL: &str = "ANTHROPIC_DEFAULT_OPUS_MODEL";
pub const CLAUDE_ENV_HAIKU_MODEL: &str = "ANTHROPIC_DEFAULT_HAIKU_MODEL";
pub const CLAUDE_ENV_SMALL_FAST_MODEL: &str = "ANTHROPIC_SMALL_FAST_MODEL";
pub const CLAUDE_TOP_LEVEL_MODEL: &str = "model";

pub fn validate_and_normalize_claude_settings(
    settings: &ClaudeProviderSettings,
) -> Result<ClaudeProviderSettings, CoreError> {
    match settings {
        ClaudeProviderSettings::ThirdPartyRelay {
            base_url,
            api_key,
            auth_field,
            models,
        } => {
            let trimmed_url = base_url.trim();
            if !is_valid_http_url(trimmed_url) {
                return Err(CoreError::Validation(
                    "请输入有效的 HTTP(S) 接口地址（例如 https://api.example.com）".to_string(),
                ));
            }
            let trimmed_key = api_key.trim();
            if trimmed_key.is_empty() {
                return Err(CoreError::Validation("API 密钥不能为空".to_string()));
            }
            Ok(ClaudeProviderSettings::ThirdPartyRelay {
                base_url: trimmed_url.to_string(),
                api_key: trimmed_key.to_string(),
                auth_field: *auth_field,
                models: models.normalized(),
            })
        }
        ClaudeProviderSettings::OfficialApiKey { api_key, models } => {
            let trimmed_key = api_key.trim();
            if trimmed_key.is_empty() {
                return Err(CoreError::Validation("API 密钥不能为空".to_string()));
            }
            Ok(ClaudeProviderSettings::OfficialApiKey {
                api_key: trimmed_key.to_string(),
                models: models.normalized(),
            })
        }
    }
}

pub fn patch_claude_live_config(
    path: &Path,
    current: Option<&[u8]>,
    settings: &ClaudeProviderSettings,
) -> Result<Vec<u8>, CoreError> {
    patch_json_object(path, current, |root| {
        // Clear any stale interactive `/model` override so it cannot shadow switched models.
        remove_key(root, CLAUDE_TOP_LEVEL_MODEL);

        if root.contains_key("env") {
            let env_value = root.get_mut("env").expect("env key verified present");
            let Some(env_map) = env_value.as_object_mut() else {
                return Err(CoreError::LiveConfigShape {
                    path: path.display().to_string(),
                    message: "env 字段必须是 JSON 对象".to_string(),
                });
            };
            apply_claude_owned_env(env_map, settings);
        } else {
            let mut env_map = Map::new();
            apply_claude_owned_env(&mut env_map, settings);
            root.insert("env".to_string(), Value::Object(env_map));
        }

        Ok(())
    })
}

fn apply_claude_owned_env(env: &mut Map<String, Value>, settings: &ClaudeProviderSettings) {
    match settings {
        ClaudeProviderSettings::ThirdPartyRelay {
            base_url,
            api_key,
            auth_field,
            models,
        } => {
            set_string_in_place(env, CLAUDE_ENV_BASE_URL, base_url.clone());
            match auth_field {
                ClaudeAuthField::AnthropicAuthToken => {
                    set_string_in_place(env, CLAUDE_ENV_AUTH_TOKEN, api_key.clone());
                    remove_key(env, CLAUDE_ENV_API_KEY);
                }
                ClaudeAuthField::AnthropicApiKey => {
                    set_string_in_place(env, CLAUDE_ENV_API_KEY, api_key.clone());
                    remove_key(env, CLAUDE_ENV_AUTH_TOKEN);
                }
            }

            apply_claude_models(env, models);
        }
        ClaudeProviderSettings::OfficialApiKey { api_key, models } => {
            remove_key(env, CLAUDE_ENV_BASE_URL);
            remove_key(env, CLAUDE_ENV_AUTH_TOKEN);
            set_string_in_place(env, CLAUDE_ENV_API_KEY, api_key.clone());
            apply_claude_models(env, models);
        }
    }
}

fn apply_claude_models(env: &mut Map<String, Value>, models: &ClaudeModelConfig) {
    let normalized_models = models.normalized();
    set_or_remove_optional(env, CLAUDE_ENV_MODEL, normalized_models.model.as_deref());
    set_or_remove_optional(
        env,
        CLAUDE_ENV_SONNET_MODEL,
        normalized_models.sonnet_model.as_deref(),
    );
    set_or_remove_optional(
        env,
        CLAUDE_ENV_OPUS_MODEL,
        normalized_models.opus_model.as_deref(),
    );
    set_or_remove_optional(
        env,
        CLAUDE_ENV_HAIKU_MODEL,
        normalized_models.haiku_model.as_deref(),
    );
    set_or_remove_optional(
        env,
        CLAUDE_ENV_SMALL_FAST_MODEL,
        normalized_models.small_fast_model.as_deref(),
    );
}

fn set_or_remove_optional(env: &mut Map<String, Value>, key: &str, value: Option<&str>) {
    match value {
        Some(v) => set_string_in_place(env, key, v.to_string()),
        None => remove_key(env, key),
    }
}

pub fn is_valid_http_url(raw: &str) -> bool {
    if raw.is_empty() || raw.chars().any(char::is_whitespace) {
        return false;
    }

    let rest = raw
        .strip_prefix("https://")
        .or_else(|| raw.strip_prefix("http://"));
    let Some(rest) = rest else {
        return false;
    };

    let authority = rest.split('/').next().unwrap_or("");
    if authority.is_empty() {
        return false;
    }

    if let Some(after_bracket) = authority.strip_prefix('[') {
        let Some((host, remainder)) = after_bracket.split_once(']') else {
            return false;
        };
        if host.is_empty() {
            return false;
        }
        return remainder.is_empty() || is_valid_port_suffix(remainder);
    }

    let (host, port_suffix) = match authority.split_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (authority, None),
    };
    if host.is_empty() || host.starts_with('.') || host.ends_with('.') {
        return false;
    }
    match port_suffix {
        Some(port) => !port.is_empty() && port.chars().all(|c| c.is_ascii_digit()),
        None => true,
    }
}

fn is_valid_port_suffix(remainder: &str) -> bool {
    match remainder.strip_prefix(':') {
        Some(port) => !port.is_empty() && port.chars().all(|c| c.is_ascii_digit()),
        None => false,
    }
}
