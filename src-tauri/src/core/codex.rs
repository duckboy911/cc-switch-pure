use std::path::Path;

use serde_json::{Map, Value as JsonValue};
use toml_edit::{DocumentMut, InlineTable, Item, Table, Value as TomlValue};

use super::claude::is_valid_http_url;
use super::domain::{
    normalize_optional, CodexProviderSettings, ConfigDrift, ConfigDriftKind, DEFAULT_CODEX_WIRE_API,
};
use super::error::CoreError;
use super::json_patch::{
    decode_utf8, parse_json_object_optional, patch_json_object, set_string_in_place,
};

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

pub struct ScannedCodexProvider {
    pub name: Option<String>,
    pub settings: CodexProviderSettings,
}

#[derive(Clone, Copy)]
enum CodexTableRef<'a> {
    Table(&'a Table),
    Inline(&'a InlineTable),
}

impl<'a> CodexTableRef<'a> {
    fn get_str(&self, key: &str) -> Option<&'a str> {
        match self {
            Self::Table(table) => table.get(key).and_then(Item::as_str),
            Self::Inline(inline) => inline.get(key).and_then(TomlValue::as_str),
        }
    }

    fn get_optional_bool(&self, key: &str) -> Option<bool> {
        match self {
            Self::Table(table) => match table.get(key) {
                None => Some(false),
                Some(item) => item.as_bool(),
            },
            Self::Inline(inline) => match inline.get(key) {
                None => Some(false),
                Some(val) => val.as_bool(),
            },
        }
    }

    fn contains_key(&self, key: &str) -> bool {
        match self {
            Self::Table(table) => table.get(key).is_some(),
            Self::Inline(inline) => inline.get(key).is_some(),
        }
    }

    fn get_subtable(&self, key: &str) -> Result<Option<CodexTableRef<'a>>, ()> {
        match self {
            Self::Table(table) => match table.get(key) {
                None => Ok(None),
                Some(Item::Table(sub)) => Ok(Some(CodexTableRef::Table(sub))),
                Some(Item::Value(TomlValue::InlineTable(sub))) => {
                    Ok(Some(CodexTableRef::Inline(sub)))
                }
                Some(_) => Err(()),
            },
            Self::Inline(inline) => match inline.get(key) {
                None => Ok(None),
                Some(TomlValue::InlineTable(sub)) => Ok(Some(CodexTableRef::Inline(sub))),
                Some(_) => Err(()),
            },
        }
    }
}

pub fn scan_codex_live_config(
    config_path: &Path,
    config_bytes: Option<&[u8]>,
    auth_path: &Path,
    auth_bytes: Option<&[u8]>,
) -> Option<ScannedCodexProvider> {
    let (doc, _) = match config_bytes {
        Some(bytes) => parse_toml_document(config_path, Some(bytes)).ok()?,
        None => (DocumentMut::new(), false),
    };
    let auth_result = parse_json_object_optional(auth_path, auth_bytes);
    let auth_api_key = auth_result
        .as_ref()
        .ok()
        .and_then(Option::as_ref)
        .and_then(|map| get_non_empty_json_string(map, CODEX_AUTH_OPENAI_API_KEY));

    let model = normalize_optional(doc.get(CODEX_KEY_MODEL).and_then(Item::as_str));
    let raw_effort = doc
        .get(CODEX_KEY_MODEL_REASONING_EFFORT)
        .and_then(Item::as_str);
    let model_reasoning_effort = normalize_optional(raw_effort);
    let raw_provider = doc.get(CODEX_KEY_MODEL_PROVIDER).and_then(Item::as_str);
    let model_provider = normalize_optional(raw_provider);

    if let Some(provider_id) = model_provider.as_deref().filter(|id| *id != "openai") {
        let providers_table = get_model_providers_table(&doc).ok()??;
        let active_table = providers_table.get_subtable(provider_id).ok()??;

        let base_url = normalize_optional(active_table.get_str("base_url"))?;
        if !is_valid_http_url(&base_url) {
            return None;
        }
        let table_bearer = active_table.get_str("experimental_bearer_token");
        let top_bearer = doc.get("experimental_bearer_token").and_then(Item::as_str);
        let api_key = normalize_optional(table_bearer)
            .or_else(|| normalize_optional(top_bearer))
            .or(auth_api_key)?;
        let wire_api = parse_scanned_wire_api(active_table.get_str("wire_api"))?;
        let name = normalize_optional(active_table.get_str("name"));

        return Some(ScannedCodexProvider {
            name,
            settings: CodexProviderSettings::ThirdPartyRelay {
                base_url,
                api_key,
                wire_api,
                model,
                model_reasoning_effort,
            },
        });
    }

    let openai_url = normalize_optional(doc.get("openai_base_url").and_then(Item::as_str));
    let top_url = normalize_optional(doc.get("base_url").and_then(Item::as_str));
    let legacy_url = openai_url.or(top_url);
    if let Some(url) = legacy_url {
        if !is_valid_http_url(&url) {
            return None;
        }
        let top_bearer = doc.get("experimental_bearer_token").and_then(Item::as_str);
        let api_key = normalize_optional(top_bearer).or(auth_api_key)?;
        let raw_wire = doc.get("wire_api").and_then(Item::as_str);
        let wire_api = parse_scanned_wire_api(raw_wire)?;

        return Some(ScannedCodexProvider {
            name: None,
            settings: CodexProviderSettings::ThirdPartyRelay {
                base_url: url,
                api_key,
                wire_api,
                model,
                model_reasoning_effort,
            },
        });
    }

    let auth_map = auth_result.ok()??;
    let api_key = get_non_empty_json_string(&auth_map, CODEX_AUTH_OPENAI_API_KEY)?;
    Some(ScannedCodexProvider {
        name: None,
        settings: CodexProviderSettings::OfficialApiKey {
            api_key,
            model,
            model_reasoning_effort,
        },
    })
}

fn get_model_providers_table(doc: &DocumentMut) -> Result<Option<CodexTableRef<'_>>, ()> {
    match doc.get(CODEX_TABLE_MODEL_PROVIDERS) {
        None => Ok(None),
        Some(Item::Table(table)) => Ok(Some(CodexTableRef::Table(table))),
        Some(Item::Value(TomlValue::InlineTable(inline))) => {
            Ok(Some(CodexTableRef::Inline(inline)))
        }
        Some(_) => Err(()),
    }
}

fn parse_scanned_wire_api(raw: Option<&str>) -> Option<String> {
    match normalize_optional(raw) {
        Some(wire) if wire.chars().any(char::is_whitespace) => None,
        Some(wire) => Some(wire),
        None => Some(DEFAULT_CODEX_WIRE_API.to_string()),
    }
}

fn get_non_empty_json_string(map: &Map<String, JsonValue>, key: &str) -> Option<String> {
    map.get(key)
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

pub fn detect_codex_config_drift(
    config_path: &Path,
    config_result: Result<Option<Vec<u8>>, CoreError>,
    auth_path: &Path,
    auth_result: Result<Option<Vec<u8>>, CoreError>,
    settings: &CodexProviderSettings,
) -> Option<ConfigDrift> {
    let (expected_model, expected_effort) = match settings {
        CodexProviderSettings::ThirdPartyRelay {
            model,
            model_reasoning_effort,
            ..
        }
        | CodexProviderSettings::OfficialApiKey {
            model,
            model_reasoning_effort,
            ..
        } => (
            normalize_optional(model.as_deref()),
            normalize_optional(model_reasoning_effort.as_deref()),
        ),
    };

    let doc = match config_result {
        Ok(Some(bytes)) => match parse_toml_document(config_path, Some(&bytes)) {
            Ok((doc, _)) => doc,
            Err(_) => {
                let msg = "检测到 Codex config.toml 语法错误，无法与当前生效的 Provider 对齐";
                return Some(unreadable_codex_drift(msg));
            }
        },
        Ok(None) => {
            let is_relay = matches!(settings, CodexProviderSettings::ThirdPartyRelay { .. });
            let needs_config = is_relay || expected_model.is_some() || expected_effort.is_some();
            if needs_config {
                return Some(ConfigDrift {
                    kind: ConfigDriftKind::LiveConfigMissing,
                    summary: "检测到 Codex config.toml 文件缺失，与当前生效的 Provider 不一致".to_string(),
                    changed_fields: vec!["config.toml".to_string()],
                });
            }
            DocumentMut::new()
        }
        Err(_) => {
            let msg = "检测到 Codex config.toml 无法读取，无法与当前生效的 Provider 对齐";
            return Some(unreadable_codex_drift(msg));
        }
    };

    let mut changed_fields = Vec::new();
    for legacy_key in CODEX_LEGACY_TOP_LEVEL_KEYS {
        if doc.get(legacy_key).is_some() {
            changed_fields.push(legacy_key.to_string());
        }
    }

    if !toml_optional_str_matches(doc.get(CODEX_KEY_MODEL), expected_model.as_deref()) {
        changed_fields.push(CODEX_KEY_MODEL.to_string());
    }
    if !toml_optional_str_matches(
        doc.get(CODEX_KEY_MODEL_REASONING_EFFORT),
        expected_effort.as_deref(),
    ) {
        changed_fields.push(CODEX_KEY_MODEL_REASONING_EFFORT.to_string());
    }

    let Ok(providers_table) = get_model_providers_table(&doc) else {
        let msg = "检测到 Codex config.toml 中的 model_providers 结构无效，无法与当前生效的 Provider 对齐";
        return Some(unreadable_codex_drift(msg));
    };

    let early_drift = match settings {
        CodexProviderSettings::ThirdPartyRelay {
            base_url,
            api_key,
            wire_api,
            ..
        } => collect_codex_relay_drift(
            &doc,
            providers_table,
            auth_result,
            CodexRelayFields {
                base_url,
                api_key,
                wire_api,
            },
            &mut changed_fields,
        ),
        CodexProviderSettings::OfficialApiKey { api_key, .. } => collect_codex_official_drift(
            &doc,
            providers_table,
            auth_path,
            auth_result,
            api_key,
            &mut changed_fields,
        ),
    };
    if let Some(drift) = early_drift {
        return Some(drift);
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

struct CodexRelayFields<'a> {
    base_url: &'a str,
    api_key: &'a str,
    wire_api: &'a str,
}

fn collect_codex_relay_drift(
    doc: &DocumentMut,
    providers_table: Option<CodexTableRef<'_>>,
    auth_result: Result<Option<Vec<u8>>, CoreError>,
    relay: CodexRelayFields<'_>,
    changed_fields: &mut Vec<String>,
) -> Option<ConfigDrift> {
    let current_provider = doc.get(CODEX_KEY_MODEL_PROVIDER).and_then(Item::as_str);
    if current_provider != Some(CODEX_PROVIDER_CUSTOM) {
        changed_fields.push(CODEX_KEY_MODEL_PROVIDER.to_string());
    }

    let custom_table = match providers_table {
        Some(table) => match table.get_subtable(CODEX_PROVIDER_CUSTOM) {
            Ok(sub) => sub,
            Err(()) => {
                let msg = "检测到 config.toml 的 model_providers.custom 结构无效，无法与当前生效的 Provider 对齐";
                return Some(unreadable_codex_drift(msg));
            }
        },
        None => None,
    };

    let Some(custom) = custom_table else {
        changed_fields.push("model_providers.custom".to_string());
        return None;
    };

    if custom.get_str("base_url") != Some(relay.base_url.trim()) {
        changed_fields.push("model_providers.custom.base_url".to_string());
    }
    let expected_wire = if relay.wire_api.trim().is_empty() {
        DEFAULT_CODEX_WIRE_API
    } else {
        relay.wire_api.trim()
    };
    if custom.get_str("wire_api") != Some(expected_wire) {
        changed_fields.push("model_providers.custom.wire_api".to_string());
    }
    if custom.get_str("experimental_bearer_token") != Some(relay.api_key.trim()) {
        let field = "model_providers.custom.experimental_bearer_token";
        changed_fields.push(field.to_string());
    }
    let auth_bytes = auth_result.ok().flatten();
    let expected_requires = codex_requires_openai_auth(doc, auth_bytes.as_deref());
    if custom.get_optional_bool("requires_openai_auth") != Some(expected_requires) {
        let field = "model_providers.custom.requires_openai_auth";
        changed_fields.push(field.to_string());
    }
    None
}

fn collect_codex_official_drift(
    doc: &DocumentMut,
    providers_table: Option<CodexTableRef<'_>>,
    auth_path: &Path,
    auth_result: Result<Option<Vec<u8>>, CoreError>,
    api_key: &str,
    changed_fields: &mut Vec<String>,
) -> Option<ConfigDrift> {
    let invalid_provider = doc
        .get(CODEX_KEY_MODEL_PROVIDER)
        .is_some_and(|item| item.as_str() != Some("openai"));
    if invalid_provider {
        changed_fields.push(CODEX_KEY_MODEL_PROVIDER.to_string());
    }
    let has_custom = providers_table.is_some_and(|t| t.contains_key(CODEX_PROVIDER_CUSTOM));
    if has_custom {
        changed_fields.push("model_providers.custom".to_string());
    }

    let auth_bytes = match auth_result {
        Ok(Some(bytes)) => bytes,
        Ok(None) => {
            return Some(ConfigDrift {
                kind: ConfigDriftKind::LiveConfigMissing,
                summary: "检测到 Codex auth.json 文件缺失，与当前生效的 Provider 不一致".to_string(),
                changed_fields: vec!["auth.json".to_string()],
            });
        }
        Err(_) => {
            let msg = "检测到 Codex auth.json 无法读取，无法与当前生效的 Provider 对齐";
            return Some(unreadable_codex_drift(msg));
        }
    };

    let parsed_auth = parse_json_object_optional(auth_path, Some(&auth_bytes));
    let Ok(Some(auth_map)) = parsed_auth else {
        let msg = "检测到 Codex auth.json 语法错误或结构无效，无法与当前生效的 Provider 对齐";
        return Some(unreadable_codex_drift(msg));
    };
    let actual_key = auth_map
        .get(CODEX_AUTH_OPENAI_API_KEY)
        .and_then(JsonValue::as_str);
    if actual_key != Some(api_key.trim()) {
        changed_fields.push("auth.json: OPENAI_API_KEY".to_string());
    }
    None
}

fn toml_optional_str_matches(item: Option<&Item>, expected: Option<&str>) -> bool {
    match expected {
        Some(exp) => item.and_then(Item::as_str) == Some(exp),
        None => item.is_none(),
    }
}

fn unreadable_codex_drift(summary: &str) -> ConfigDrift {
    ConfigDrift {
        kind: ConfigDriftKind::LiveConfigUnreadable,
        summary: summary.to_string(),
        changed_fields: Vec::new(),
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
