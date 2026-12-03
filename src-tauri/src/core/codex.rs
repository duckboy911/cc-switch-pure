use std::path::Path;

use serde_json::{Map, Value as JsonValue};
use toml_edit::{DocumentMut, Item, Table, Value as TomlValue};

use super::claude::is_valid_http_url;
use super::domain::{normalize_optional, CodexProviderSettings, DEFAULT_CODEX_WIRE_API};
use super::error::CoreError;
use super::json_patch::{decode_utf8, patch_json_object, set_string_in_place};

pub const CODEX_KEY_MODEL_PROVIDER: &str = "model_provider";
pub const CODEX_KEY_MODEL: &str = "model";
pub const CODEX_KEY_MODEL_REASONING_EFFORT: &str = "model_reasoning_effort";
pub const CODEX_KEY_CLI_AUTH_CREDENTIALS_STORE: &str = "cli_auth_credentials_store";
pub const CODEX_TABLE_MODEL_PROVIDERS: &str = "model_providers";
pub const CODEX_PROVIDER_CUSTOM: &str = "custom";
pub const CODEX_AUTH_OPENAI_API_KEY: &str = "OPENAI_API_KEY";

const CODEX_LEGACY_TOP_LEVEL_KEYS: [&str; 5] = [
    "disable_response_storage",
    "openai_base_url",
    "base_url",
    "wire_api",
    "experimental_bearer_token",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CodexAuthMode {
    ApiKey,
    Chatgpt,
    ChatgptAuthTokens,
    Headers,
    AgentIdentity,
    PersonalAccessToken,
    BedrockApiKey,
    BedrockAccessKeys,
    Unrecognized,
}

pub fn validate_and_normalize_codex_settings(
    settings: &CodexProviderSettings,
) -> Result<CodexProviderSettings, CoreError> {
    match settings {
        CodexProviderSettings::ThirdPartyRelay {
            base_url,
            api_key,
            wire_api,
            model,
            model_reasoning_effort,
        } => {
            let trimmed_url = base_url.trim();
            if !is_valid_http_url(trimmed_url) {
                return Err(CoreError::Validation(
                    "请输入有效的 HTTP(S) 接口地址（例如 https://api.example.com/v1）".to_string(),
                ));
            }
            let trimmed_key = api_key.trim();
            if trimmed_key.is_empty() {
                return Err(CoreError::Validation("API 密钥不能为空".to_string()));
            }
            let trimmed_wire = wire_api.trim();
            if trimmed_wire.chars().any(char::is_whitespace) {
                let msg = "wire_api 不能包含空白字符".to_string();
                return Err(CoreError::Validation(msg));
            }
            let normalized_wire = if trimmed_wire.is_empty() {
                DEFAULT_CODEX_WIRE_API.to_string()
            } else {
                trimmed_wire.to_string()
            };

            Ok(CodexProviderSettings::ThirdPartyRelay {
                base_url: trimmed_url.to_string(),
                api_key: trimmed_key.to_string(),
                wire_api: normalized_wire,
                model: normalize_optional(model.as_deref()),
                model_reasoning_effort: normalize_optional(model_reasoning_effort.as_deref()),
            })
        }
        CodexProviderSettings::OfficialApiKey {
            api_key,
            model,
            model_reasoning_effort,
        } => {
            let trimmed_key = api_key.trim();
            if trimmed_key.is_empty() {
                return Err(CoreError::Validation("API 密钥不能为空".to_string()));
            }
            Ok(CodexProviderSettings::OfficialApiKey {
                api_key: trimmed_key.to_string(),
                model: normalize_optional(model.as_deref()),
                model_reasoning_effort: normalize_optional(model_reasoning_effort.as_deref()),
            })
        }
    }
}

pub fn patch_codex_live_config(
    path: &Path,
    current: Option<&[u8]>,
    provider_name: &str,
    settings: &CodexProviderSettings,
    auth_bytes: Option<&[u8]>,
) -> Result<Vec<u8>, CoreError> {
    let (mut doc, has_bom) = parse_toml_document(path, current)?;

    let requires_openai_auth = matches!(settings, CodexProviderSettings::ThirdPartyRelay { .. })
        && codex_requires_openai_auth(&doc, auth_bytes);

    let root = doc.as_table_mut();
    for legacy_key in CODEX_LEGACY_TOP_LEVEL_KEYS {
        root.remove(legacy_key);
    }

    match settings {
        CodexProviderSettings::ThirdPartyRelay {
            base_url,
            api_key,
            wire_api,
            model,
            model_reasoning_effort,
        } => {
            put_value(
                root,
                CODEX_KEY_MODEL_PROVIDER,
                TomlValue::from(CODEX_PROVIDER_CUSTOM),
            );
            set_or_remove_optional_string(root, CODEX_KEY_MODEL, model.as_deref());
            set_or_remove_optional_string(
                root,
                CODEX_KEY_MODEL_REASONING_EFFORT,
                model_reasoning_effort.as_deref(),
            );

            let effective_wire = if wire_api.trim().is_empty() {
                DEFAULT_CODEX_WIRE_API
            } else {
                wire_api.trim()
            };
            let custom_table = build_custom_provider_table(
                provider_name,
                base_url,
                effective_wire,
                api_key,
                requires_openai_auth,
            );
            set_custom_provider_table(path, root, custom_table)?;
        }
        CodexProviderSettings::OfficialApiKey {
            model,
            model_reasoning_effort,
            ..
        } => {
            root.remove(CODEX_KEY_MODEL_PROVIDER);
            set_or_remove_optional_string(root, CODEX_KEY_MODEL, model.as_deref());
            set_or_remove_optional_string(
                root,
                CODEX_KEY_MODEL_REASONING_EFFORT,
                model_reasoning_effort.as_deref(),
            );
            remove_custom_provider_table(path, root)?;
        }
    }

    let rendered = doc.to_string();
    let mut output = Vec::with_capacity(rendered.len() + usize::from(has_bom) * 3);
    if has_bom {
        output.extend_from_slice("\u{feff}".as_bytes());
    }
    output.extend_from_slice(rendered.as_bytes());
    Ok(output)
}

pub fn patch_codex_auth_config(
    path: &Path,
    current: Option<&[u8]>,
    api_key: &str,
) -> Result<Vec<u8>, CoreError> {
    patch_json_object(path, current, |root| {
        set_string_in_place(root, CODEX_AUTH_OPENAI_API_KEY, api_key.to_string());
        Ok(())
    })
}

pub fn codex_auth_has_login_on_disk(auth_bytes: Option<&[u8]>) -> bool {
    let Some(bytes) = auth_bytes else {
        return false;
    };
    let Ok(text) = std::str::from_utf8(bytes) else {
        return false;
    };
    let body = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Ok(JsonValue::Object(map)) = serde_json::from_str::<JsonValue>(body) else {
        return false;
    };

    let mode = codex_auth_resolved_mode(&map);
    codex_auth_has_openai_account_material(&map, mode)
}

fn codex_requires_openai_auth(doc: &DocumentMut, auth_bytes: Option<&[u8]>) -> bool {
    let store_mode = doc
        .get(CODEX_KEY_CLI_AUTH_CREDENTIALS_STORE)
        .and_then(Item::as_str)
        .map(str::trim);

    if store_mode == Some("ephemeral") {
        return false;
    }

    codex_auth_has_login_on_disk(auth_bytes)
}

fn codex_auth_resolved_mode(map: &Map<String, JsonValue>) -> CodexAuthMode {
    if let Some(raw_mode) = map.get("auth_mode").filter(|v| !v.is_null()) {
        return match raw_mode.as_str() {
            Some("apikey") => CodexAuthMode::ApiKey,
            Some("chatgpt") => CodexAuthMode::Chatgpt,
            Some("chatgptAuthTokens") => CodexAuthMode::ChatgptAuthTokens,
            Some("headers") => CodexAuthMode::Headers,
            Some("agentIdentity") => CodexAuthMode::AgentIdentity,
            Some("personalAccessToken") => CodexAuthMode::PersonalAccessToken,
            Some("bedrockApiKey") => CodexAuthMode::BedrockApiKey,
            Some("bedrockAccessKeys") => CodexAuthMode::BedrockAccessKeys,
            _ => CodexAuthMode::Unrecognized,
        };
    }

    if has_non_null_key(map, "personal_access_token") {
        CodexAuthMode::PersonalAccessToken
    } else if has_non_null_key(map, "bedrock_api_key") {
        CodexAuthMode::BedrockApiKey
    } else if has_non_null_key(map, "bedrock_access_keys") {
        CodexAuthMode::BedrockAccessKeys
    } else if has_non_null_key(map, CODEX_AUTH_OPENAI_API_KEY) {
        CodexAuthMode::ApiKey
    } else {
        CodexAuthMode::Chatgpt
    }
}

fn codex_auth_has_openai_account_material(
    map: &Map<String, JsonValue>,
    mode: CodexAuthMode,
) -> bool {
    match mode {
        CodexAuthMode::ApiKey => is_non_blank_str(map.get(CODEX_AUTH_OPENAI_API_KEY)),
        CodexAuthMode::PersonalAccessToken => is_non_blank_value(map.get("personal_access_token")),
        CodexAuthMode::AgentIdentity => is_non_blank_value(map.get("agent_identity")),
        CodexAuthMode::Chatgpt | CodexAuthMode::ChatgptAuthTokens => map
            .get("tokens")
            .and_then(JsonValue::as_object)
            .is_some_and(|tokens| {
                ["id_token", "access_token", "refresh_token"]
                    .iter()
                    .any(|key| is_non_blank_value(tokens.get(*key)))
            }),
        CodexAuthMode::Headers
        | CodexAuthMode::BedrockApiKey
        | CodexAuthMode::BedrockAccessKeys
        | CodexAuthMode::Unrecognized => false,
    }
}

fn has_non_null_key(map: &Map<String, JsonValue>, key: &str) -> bool {
    map.get(key).is_some_and(|v| !v.is_null())
}

fn is_non_blank_str(value: Option<&JsonValue>) -> bool {
    matches!(value, Some(JsonValue::String(s)) if !s.trim().is_empty())
}

fn is_non_blank_value(value: Option<&JsonValue>) -> bool {
    match value {
        None | Some(JsonValue::Null) => false,
        Some(JsonValue::String(s)) => !s.trim().is_empty(),
        Some(JsonValue::Array(arr)) => !arr.is_empty(),
        Some(JsonValue::Object(obj)) => !obj.is_empty(),
        Some(JsonValue::Bool(_) | JsonValue::Number(_)) => true,
    }
}

fn parse_toml_document(
    path: &Path,
    current: Option<&[u8]>,
) -> Result<(DocumentMut, bool), CoreError> {
    let Some(bytes) = current else {
        return Ok((DocumentMut::new(), false));
    };

    let text = decode_utf8(path, bytes)?;
    let (has_bom, body) = match text.strip_prefix('\u{feff}') {
        Some(stripped) => (true, stripped),
        None => (false, text),
    };

    let doc = body.parse::<DocumentMut>().map_err(|err| {
        let offset = err.span().map_or(0, |span| span.start);
        let (line, column) = byte_offset_to_line_col(body, offset);
        CoreError::LiveConfigParse {
            path: path.display().to_string(),
            line,
            column,
            message: err.message().to_string(),
        }
    })?;

    Ok((doc, has_bom))
}

fn byte_offset_to_line_col(text: &str, offset: usize) -> (usize, usize) {
    let mut safe = offset.min(text.len());
    while safe > 0 && !text.is_char_boundary(safe) {
        safe -= 1;
    }
    let prefix = &text[..safe];
    let line = prefix.bytes().filter(|&b| b == b'\n').count() + 1;
    let column = prefix
        .rsplit('\n')
        .next()
        .map_or(1, |tail| tail.chars().count() + 1);
    (line, column)
}

fn put_value(table: &mut Table, key: &str, value: TomlValue) {
    match table.get_mut(key) {
        Some(Item::Value(slot)) => {
            let decor = slot.decor().clone();
            *slot = value;
            *slot.decor_mut() = decor;
        }
        Some(slot) => {
            *slot = Item::Value(value);
        }
        None => {
            table.insert(key, Item::Value(value));
        }
    }
}

fn set_or_remove_optional_string(table: &mut Table, key: &str, value: Option<&str>) {
    match normalize_optional(value) {
        Some(v) => put_value(table, key, TomlValue::from(v)),
        None => {
            table.remove(key);
        }
    }
}

fn build_custom_provider_table(
    provider_name: &str,
    base_url: &str,
    wire_api: &str,
    api_key: &str,
    requires_openai_auth: bool,
) -> Table {
    let mut table = Table::new();
    table.insert("name", Item::Value(TomlValue::from(provider_name)));
    table.insert("base_url", Item::Value(TomlValue::from(base_url)));
    table.insert("wire_api", Item::Value(TomlValue::from(wire_api)));
    table.insert(
        "experimental_bearer_token",
        Item::Value(TomlValue::from(api_key)),
    );
    table.insert(
        "requires_openai_auth",
        Item::Value(TomlValue::from(requires_openai_auth)),
    );
    table
}

fn set_custom_provider_table(
    path: &Path,
    root: &mut Table,
    mut custom_table: Table,
) -> Result<(), CoreError> {
    if !root.contains_key(CODEX_TABLE_MODEL_PROVIDERS) {
        let mut providers = Table::new();
        providers.set_implicit(true);
        providers.insert(CODEX_PROVIDER_CUSTOM, Item::Table(custom_table));
        root.insert(CODEX_TABLE_MODEL_PROVIDERS, Item::Table(providers));
        return Ok(());
    }

    let slot = root
        .get_mut(CODEX_TABLE_MODEL_PROVIDERS)
        .expect("model_providers key verified present");

    match slot {
        Item::Table(providers) => match providers.get_mut(CODEX_PROVIDER_CUSTOM) {
            Some(Item::Table(old)) => {
                *custom_table.decor_mut() = old.decor().clone();
                if let Some(pos) = old.position() {
                    custom_table.set_position(pos);
                }
                *old = custom_table;
            }
            Some(Item::Value(TomlValue::InlineTable(old_inline))) => {
                let decor = old_inline.decor().clone();
                let mut inline = custom_table.into_inline_table();
                *inline.decor_mut() = decor;
                *old_inline = inline;
            }
            Some(_) => {
                return Err(CoreError::LiveConfigShape {
                    path: path.display().to_string(),
                    message: "model_providers.custom 必须是 TOML 表".to_string(),
                });
            }
            None => {
                providers.insert(CODEX_PROVIDER_CUSTOM, Item::Table(custom_table));
            }
        },
        Item::Value(TomlValue::InlineTable(providers_inline)) => {
            match providers_inline.get_mut(CODEX_PROVIDER_CUSTOM) {
                Some(TomlValue::InlineTable(old_inline)) => {
                    let decor = old_inline.decor().clone();
                    let mut inline = custom_table.into_inline_table();
                    *inline.decor_mut() = decor;
                    *old_inline = inline;
                }
                Some(_) => {
                    return Err(CoreError::LiveConfigShape {
                        path: path.display().to_string(),
                        message: "model_providers.custom 必须是 TOML 表".to_string(),
                    });
                }
                None => {
                    let inline = custom_table.into_inline_table();
                    providers_inline.insert(CODEX_PROVIDER_CUSTOM, TomlValue::InlineTable(inline));
                }
            }
        }
        _ => {
            return Err(CoreError::LiveConfigShape {
                path: path.display().to_string(),
                message: "model_providers 必须是 TOML 表".to_string(),
            });
        }
    }

    Ok(())
}

fn remove_custom_provider_table(path: &Path, root: &mut Table) -> Result<(), CoreError> {
    let should_remove_parent = match root.get_mut(CODEX_TABLE_MODEL_PROVIDERS) {
        None => false,
        Some(Item::Table(providers)) => {
            providers.remove(CODEX_PROVIDER_CUSTOM);
            providers.is_empty()
        }
        Some(Item::Value(TomlValue::InlineTable(providers_inline))) => {
            providers_inline.remove(CODEX_PROVIDER_CUSTOM);
            providers_inline.is_empty()
        }
        Some(_) => {
            return Err(CoreError::LiveConfigShape {
                path: path.display().to_string(),
                message: "model_providers 必须是 TOML 表".to_string(),
            });
        }
    };

    if should_remove_parent {
        root.remove(CODEX_TABLE_MODEL_PROVIDERS);
    }

    Ok(())
}
