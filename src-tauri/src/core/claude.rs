use std::path::Path;

use serde_json::{Map, Value};

use super::domain::{
    ClaudeAuthField, ClaudeModelConfig, ClaudeProviderSettings, ConfigDrift, ConfigDriftKind,
};
use super::error::CoreError;
use super::json_patch::{
    parse_json_object_optional, patch_json_object, remove_key, set_string_in_place,
};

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

pub fn scan_claude_live_config(
    path: &Path,
    current: Option<&[u8]>,
) -> Option<ClaudeProviderSettings> {
    let root = parse_json_object_optional(path, current).ok()??;
    let env = root.get("env")?.as_object()?;

    let base_url = get_non_empty_json_string(env, CLAUDE_ENV_BASE_URL);
    let auth_token = get_non_empty_json_string(env, CLAUDE_ENV_AUTH_TOKEN);
    let api_key = get_non_empty_json_string(env, CLAUDE_ENV_API_KEY);
    let models = ClaudeModelConfig {
        model: get_non_empty_json_string(env, CLAUDE_ENV_MODEL),
        sonnet_model: get_non_empty_json_string(env, CLAUDE_ENV_SONNET_MODEL),
        opus_model: get_non_empty_json_string(env, CLAUDE_ENV_OPUS_MODEL),
        haiku_model: get_non_empty_json_string(env, CLAUDE_ENV_HAIKU_MODEL),
        small_fast_model: get_non_empty_json_string(env, CLAUDE_ENV_SMALL_FAST_MODEL),
    };

    if let Some(url) = base_url {
        if !is_valid_http_url(&url) {
            return None;
        }
        if let Some(token) = auth_token {
            return Some(ClaudeProviderSettings::ThirdPartyRelay {
                base_url: url,
                api_key: token,
                auth_field: ClaudeAuthField::AnthropicAuthToken,
                models,
            });
        }
        if let Some(key) = api_key {
            return Some(ClaudeProviderSettings::ThirdPartyRelay {
                base_url: url,
                api_key: key,
                auth_field: ClaudeAuthField::AnthropicApiKey,
                models,
            });
        }
        return None;
    }

    api_key.map(|key| ClaudeProviderSettings::OfficialApiKey {
        api_key: key,
        models,
    })
}

fn get_non_empty_json_string(map: &Map<String, Value>, key: &str) -> Option<String> {
    map.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

pub fn detect_claude_config_drift(
    path: &Path,
    current: Result<Option<Vec<u8>>, CoreError>,
    settings: &ClaudeProviderSettings,
) -> Option<ConfigDrift> {
    let bytes = match current {
        Ok(Some(bytes)) => bytes,
        Ok(None) => {
            return Some(ConfigDrift {
                kind: ConfigDriftKind::LiveConfigMissing,
                summary: "检测到实时配置文件缺失，与当前生效的 Provider 不一致".to_string(),
                changed_fields: vec!["settings.json".to_string()],
            });
        }
        Err(_) => {
            return Some(ConfigDrift {
                kind: ConfigDriftKind::LiveConfigUnreadable,
                summary: "检测到实时配置文件无法读取，无法与当前生效的 Provider 对齐".to_string(),
                changed_fields: Vec::new(),
            });
        }
    };

    let Ok(Some(root)) = parse_json_object_optional(path, Some(&bytes)) else {
        return Some(ConfigDrift {
            kind: ConfigDriftKind::LiveConfigUnreadable,
            summary: "检测到实时配置文件语法错误或结构无效，无法与当前生效的 Provider 对齐".to_string(),
            changed_fields: Vec::new(),
        });
    };

    let env = match root.get("env") {
        None => None,
        Some(Value::Object(map)) => Some(map),
        Some(_) => {
            return Some(ConfigDrift {
                kind: ConfigDriftKind::LiveConfigUnreadable,
                summary: "检测到实时配置文件中的 env 字段结构无效，无法与当前生效的 Provider 对齐".to_string(),
                changed_fields: Vec::new(),
            });
        }
    };

    let mut changed_fields = Vec::new();
    if root.contains_key(CLAUDE_TOP_LEVEL_MODEL) {
        changed_fields.push(CLAUDE_TOP_LEVEL_MODEL.to_string());
    }

    for (key, expected) in expected_claude_owned_env(settings) {
        let actual = env.and_then(|map| map.get(key));
        let matches = match expected.as_deref() {
            Some(exp) => actual.and_then(Value::as_str) == Some(exp),
            None => actual.is_none(),
        };
        if !matches {
            changed_fields.push(format!("env.{key}"));
        }
    }

    if changed_fields.is_empty() {
        None
    } else {
        Some(ConfigDrift {
            kind: ConfigDriftKind::OwnedFieldsMismatch,
            summary: "检测到实时配置已被外部修改，与当前生效的 Provider 不一致".to_string(),
            changed_fields,
        })
    }
}

fn expected_claude_owned_env(
    settings: &ClaudeProviderSettings,
) -> [(&'static str, Option<String>); 8] {
    match settings {
        ClaudeProviderSettings::ThirdPartyRelay {
            base_url,
            api_key,
            auth_field,
            models,
        } => {
            let normalized_models = models.normalized();
            let trimmed_url = Some(base_url.trim().to_string());
            let trimmed_key = Some(api_key.trim().to_string());
            let (auth_token, api_key_val) = match auth_field {
                ClaudeAuthField::AnthropicAuthToken => (trimmed_key, None),
                ClaudeAuthField::AnthropicApiKey => (None, trimmed_key),
            };
            [
                (CLAUDE_ENV_BASE_URL, trimmed_url),
                (CLAUDE_ENV_AUTH_TOKEN, auth_token),
                (CLAUDE_ENV_API_KEY, api_key_val),
                (CLAUDE_ENV_MODEL, normalized_models.model),
                (CLAUDE_ENV_SONNET_MODEL, normalized_models.sonnet_model),
                (CLAUDE_ENV_OPUS_MODEL, normalized_models.opus_model),
                (CLAUDE_ENV_HAIKU_MODEL, normalized_models.haiku_model),
                (CLAUDE_ENV_SMALL_FAST_MODEL, normalized_models.small_fast_model),
            ]
        }
        ClaudeProviderSettings::OfficialApiKey { api_key, models } => {
            let normalized_models = models.normalized();
            [
                (CLAUDE_ENV_BASE_URL, None),
                (CLAUDE_ENV_AUTH_TOKEN, None),
                (CLAUDE_ENV_API_KEY, Some(api_key.trim().to_string())),
                (CLAUDE_ENV_MODEL, normalized_models.model),
                (CLAUDE_ENV_SONNET_MODEL, normalized_models.sonnet_model),
                (CLAUDE_ENV_OPUS_MODEL, normalized_models.opus_model),
                (CLAUDE_ENV_HAIKU_MODEL, normalized_models.haiku_model),
                (CLAUDE_ENV_SMALL_FAST_MODEL, normalized_models.small_fast_model),
            ]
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
