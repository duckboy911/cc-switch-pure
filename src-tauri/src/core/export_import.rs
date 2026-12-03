use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use uuid::Uuid;

use super::domain::{Provider, TargetAgent};
use super::error::CoreError;
use super::fs_atomic::atomic_write_private;
use super::service::{validate_and_normalize_spec, validate_provider_name};
use super::store::ProviderStoreData;

pub const EXPORT_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderExportPayload {
    pub schema_version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exported_at: Option<String>,
    pub providers: Vec<Provider>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportProvidersResult {
    pub path: String,
    pub total_count: usize,
    pub claude_code_count: usize,
    pub codex_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportProvidersResult {
    pub imported_count: usize,
    pub claude_code_count: usize,
    pub codex_count: usize,
    pub renamed_id_count: usize,
}

pub fn validate_file_path(path: &Path, empty_message: &str) -> Result<(), CoreError> {
    if path.to_string_lossy().trim().is_empty() {
        return Err(CoreError::Validation(empty_message.to_string()));
    }
    Ok(())
}

pub fn serialize_providers_export(providers: &[Provider]) -> Result<String, CoreError> {
    let payload = ProviderExportPayload {
        schema_version: EXPORT_SCHEMA_VERSION,
        exported_at: Some(current_utc_iso8601()),
        providers: providers.to_vec(),
    };
    let mut json = serde_json::to_string_pretty(&payload).map_err(|err| {
        let msg = format!("序列化导出配置失败: {err}");
        CoreError::Io(msg)
    })?;
    json.push('\n');
    Ok(json)
}

pub fn write_providers_export(
    target_path: &Path,
    providers: &[Provider],
) -> Result<ExportProvidersResult, CoreError> {
    validate_file_path(target_path, "导出文件路径不能为空")?;
    let json = serialize_providers_export(providers)?;
    let write_path = normalize_write_path(target_path);

    atomic_write_private(&write_path, json.as_bytes()).map_err(|err| {
        let msg = format!("写入导出文件失败 ({}): {err}", target_path.display());
        CoreError::Io(msg)
    })?;

    let (claude_code_count, codex_count) = count_providers_by_agent(providers);
    Ok(ExportProvidersResult {
        path: target_path.display().to_string(),
        total_count: claude_code_count + codex_count,
        claude_code_count,
        codex_count,
    })
}

pub fn read_export_file(source_path: &Path) -> Result<String, CoreError> {
    validate_file_path(source_path, "导入文件路径不能为空")?;
    let bytes = fs::read(source_path).map_err(|err| {
        let msg = format!("读取导出文件失败 ({}): {err}", source_path.display());
        CoreError::Io(msg)
    })?;
    String::from_utf8(bytes).map_err(|_| {
        let msg = "导出文件编码无效，仅支持 UTF-8 编码的 JSON 文件".to_string();
        CoreError::Validation(msg)
    })
}

pub fn parse_and_validate_export_json(raw_json: &str) -> Result<Vec<Provider>, CoreError> {
    let body = raw_json.strip_prefix('\u{feff}').unwrap_or(raw_json);
    if body.trim().is_empty() {
        return Err(CoreError::Validation("导出文件内容为空".to_string()));
    }

    let value: Value = serde_json::from_str(body).map_err(|err| {
        let msg = format!("导出文件 JSON 语法错误: {err}");
        CoreError::Validation(msg)
    })?;

    let Some(root) = value.as_object() else {
        let msg = "导出文件格式无效：根节点必须是 JSON 对象".to_string();
        return Err(CoreError::Validation(msg));
    };

    let version = parse_schema_version(root)?;
    if version != EXPORT_SCHEMA_VERSION {
        let msg =
            format!("不支持的导出文件版本: {version}（当前支持版本 {EXPORT_SCHEMA_VERSION}）");
        return Err(CoreError::Validation(msg));
    }

    let invalid_exported_at = root
        .get("exported_at")
        .is_some_and(|v| !v.is_null() && !v.is_string());
    if invalid_exported_at {
        let msg = "导出文件格式无效：exported_at 必须是字符串".to_string();
        return Err(CoreError::Validation(msg));
    }

    let Some(items) = root.get("providers").and_then(Value::as_array) else {
        let msg = "导出文件格式无效：缺少有效的 providers 列表".to_string();
        return Err(CoreError::Validation(msg));
    };

    let mut validated = Vec::with_capacity(items.len());
    for (idx, item) in items.iter().enumerate() {
        let ordinal = idx + 1;
        let parsed: Provider = serde_json::from_value(item.clone()).map_err(|err| {
            let msg = format!("第 {ordinal} 个 Provider 结构无效: {err}");
            CoreError::Validation(msg)
        })?;
        let name = validate_provider_name(&parsed.name).map_err(|err| {
            let msg = format!("第 {ordinal} 个 Provider 校验失败: {err}");
            CoreError::Validation(msg)
        })?;
        let spec = validate_and_normalize_spec(&parsed.spec).map_err(|err| {
            let msg = format!("第 {ordinal} 个 Provider 校验失败: {err}");
            CoreError::Validation(msg)
        })?;

        validated.push(Provider {
            id: parsed.id.trim().to_string(),
            name,
            spec,
        });
    }

    Ok(validated)
}

pub fn merge_imported_providers(
    store: &mut ProviderStoreData,
    imported: Vec<Provider>,
) -> ImportProvidersResult {
    let mut used_ids: HashSet<String> = store.providers.iter().map(|p| p.id.clone()).collect();
    used_ids.extend(store.active_providers.values().cloned());

    let mut claude_code_count = 0usize;
    let mut codex_count = 0usize;
    let mut renamed_id_count = 0usize;

    for provider in imported {
        let target_agent = provider.target_agent();
        let assigned_id = if provider.id.is_empty() || used_ids.contains(&provider.id) {
            renamed_id_count += 1;
            next_unique_uuid(&mut used_ids)
        } else {
            used_ids.insert(provider.id.clone());
            provider.id
        };

        let assigned_name = next_imported_name(&store.providers, target_agent, &provider.name);

        store.providers.push(Provider {
            id: assigned_id,
            name: assigned_name,
            spec: provider.spec,
        });

        match target_agent {
            TargetAgent::ClaudeCode => claude_code_count += 1,
            TargetAgent::Codex => codex_count += 1,
        }
    }

    ImportProvidersResult {
        imported_count: claude_code_count + codex_count,
        claude_code_count,
        codex_count,
        renamed_id_count,
    }
}

fn parse_schema_version(root: &Map<String, Value>) -> Result<u32, CoreError> {
    let Some(raw) = root.get("schema_version") else {
        let msg = "导出文件格式无效：缺少 schema_version 字段".to_string();
        return Err(CoreError::Validation(msg));
    };
    let Some(num) = raw.as_u64() else {
        let msg = "导出文件格式无效：schema_version 必须是正整数".to_string();
        return Err(CoreError::Validation(msg));
    };
    u32::try_from(num).map_err(|_| {
        let msg = format!("不支持的导出文件版本: {num}（当前支持版本 {EXPORT_SCHEMA_VERSION}）");
        CoreError::Validation(msg)
    })
}

fn count_providers_by_agent(providers: &[Provider]) -> (usize, usize) {
    let mut claude_code_count = 0usize;
    let mut codex_count = 0usize;
    for provider in providers {
        match provider.target_agent() {
            TargetAgent::ClaudeCode => claude_code_count += 1,
            TargetAgent::Codex => codex_count += 1,
        }
    }
    (claude_code_count, codex_count)
}

fn normalize_write_path(target_path: &Path) -> PathBuf {
    match target_path.parent() {
        Some(parent) if parent.as_os_str().is_empty() => Path::new(".").join(target_path),
        _ => target_path.to_path_buf(),
    }
}

fn next_unique_uuid(used_ids: &mut HashSet<String>) -> String {
    loop {
        let candidate = Uuid::new_v4().to_string();
        if used_ids.insert(candidate.clone()) {
            return candidate;
        }
    }
}

fn next_imported_name(providers: &[Provider], agent: TargetAgent, base_name: &str) -> String {
    if !has_agent_provider_name(providers, agent, base_name) {
        return base_name.to_string();
    }

    let first_candidate = format!("{base_name} (导入)");
    if !has_agent_provider_name(providers, agent, &first_candidate) {
        return first_candidate;
    }

    let mut suffix = 2usize;
    loop {
        let candidate = format!("{base_name} (导入 {suffix})");
        if !has_agent_provider_name(providers, agent, &candidate) {
            return candidate;
        }
        suffix += 1;
    }
}

fn has_agent_provider_name(providers: &[Provider], agent: TargetAgent, name: &str) -> bool {
    providers
        .iter()
        .any(|p| p.target_agent() == agent && p.name == name)
}

fn current_utc_iso8601() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    format_unix_secs_iso8601(secs)
}

fn format_unix_secs_iso8601(unix_secs: u64) -> String {
    let days = unix_secs / 86_400;
    let rem = unix_secs % 86_400;
    let hour = rem / 3_600;
    let minute = (rem % 3_600) / 60;
    let second = rem % 60;

    // Howard Hinnant's civil-from-days algorithm (days since 1970-01-01).
    let z = days + 719_468;
    let era = z / 146_097;
    let doe = z % 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { y + 1 } else { y };

    let date = format!("{year:04}-{month:02}-{day:02}");
    let time = format!("{hour:02}:{minute:02}:{second:02}");
    format!("{date}T{time}Z")
}
