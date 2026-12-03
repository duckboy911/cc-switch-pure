//! Codex 桌面端（26.1117+）模型同步与最小模型目录支持。
//!
//! 从 Codex Desktop 26.1117 起，桌面端新建会话不再直接使用 `~/.codex/config.toml` 的顶层
//! `model`，而是从 `~/.codex/.codex-global-state.sqlite`（以及镜像 `.codex-global-state.json`）
//! 中的 `composer-recent-model-configurations-v1` 选取第一个在「可用模型集合」（远端
//! `/v1/models` ∪ 内置 OpenAI 模型 ∪ `model_catalog_json`）里的模型，全部不可用时回退到内置
//! 旗舰模型（例如 `gpt-6.2-sol`）。
//!
//! 因此本模块在检测到 Codex 桌面端状态文件时提供两项协同保障：
//! 1. **最小模型目录兜底**：第三方供应商卡没有配置显式 `modelCatalog` 时，按顶层 `model`
//!    自动生成单模型 `cc-switch-model-catalog.json`（带 `cc_switch_auto_desktop_catalog`
//!    标记，避免反向解析污染卡内配置），确保桌面端认为该第三方模型「可用」；
//! 2. **全局状态同步**：将目标 `model` 与 `model_reasoning_effort` 置顶到
//!    `composer-recent-model-configurations-v1`，并将
//!    `composer-model-picker-selection-mode-v1` 保持为 `"default"`，同时更新已存在的
//!    `.codex-global-state.sqlite` 与 `.codex-global-state.json`（永不新建缺失文件，
//!    永不触碰 `.bak`）。

use std::collections::HashSet;
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OpenFlags};
use serde::Serialize;
use serde_json::{json, Map, Value};
use toml_edit::{DocumentMut, Item};

use crate::codex_config::{codex_single_model_catalog, CodexCatalogToolProfile};
use crate::config::write_json_file;
use crate::error::AppError;

pub const GLOBAL_STATE_SQLITE_FILENAME: &str = ".codex-global-state.sqlite";
pub const GLOBAL_STATE_JSON_FILENAME: &str = ".codex-global-state.json";

/// 自动生成的 Codex 桌面端单模型目录标记。反向解析 live 目录时识别此标记并跳过，
/// 避免把兜底目录当成用户手动配置的 `modelCatalog` 写回供应商卡。
pub const AUTO_DESKTOP_CATALOG_MARKER: &str = "cc_switch_auto_desktop_catalog";

const RECENT_MODELS_KEY: &str = "composer-recent-model-configurations-v1";
const SELECTION_MODE_KEY: &str = "composer-model-picker-selection-mode-v1";
const SELECTION_MODE_DEFAULT: &str = "default";
const OWNER_ATOMS_PREFIX: &str = "electron-owner-atoms";
const OWNER_ATOMS_SIGNED_OUT: &str = "electron-owner-atoms:signed-out";
const PERSISTED_ATOM_STATE_KEY: &str = "electron-persisted-atom-state";
const MAX_RECENT_MODELS: usize = 20;

/// 从供应商配置提取的 Codex 桌面端默认模型选择。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DesktopModelSelection {
    pub model: String,
    pub reasoning_effort: Option<String>,
}

/// 同步 Codex 桌面端状态后的结构化报告（供前端手动同步按钮反馈）。
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSyncReport {
    pub model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_effort: Option<String>,
    pub desktop_detected: bool,
    pub sqlite_updated: bool,
    pub json_updated: bool,
    pub catalog_written: bool,
    pub warnings: Vec<String>,
}

/// 检测指定 Codex 配置目录下是否存在 Codex 桌面端的全局状态文件。
pub fn has_desktop_state(codex_dir: &Path) -> bool {
    codex_dir.join(GLOBAL_STATE_SQLITE_FILENAME).is_file()
        || codex_dir.join(GLOBAL_STATE_JSON_FILENAME).is_file()
}

/// 是否应为无显式 `modelCatalog` 的第三方 Codex 卡自动生成最小单模型目录。
///
/// 仅在开关开启且配置目录里已存在 Codex 桌面端状态文件时启用，避免对纯 CLI 用户
/// 产生多余的 `cc-switch-model-catalog.json`。
pub fn should_auto_catalog(codex_dir: &Path) -> bool {
    crate::settings::sync_codex_desktop_model() && has_desktop_state(codex_dir)
}

/// 从归一化后的 Codex TOML 配置中提取顶层 `model` 与 `model_reasoning_effort`。
pub fn extract_selection_from_config(config_text: &str) -> Option<DesktopModelSelection> {
    let doc = config_text.parse::<DocumentMut>().ok()?;
    let model = doc
        .get("model")
        .and_then(Item::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())?
        .to_string();
    let reasoning_effort = doc
        .get("model_reasoning_effort")
        .and_then(Item::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string);
    Some(DesktopModelSelection {
        model,
        reasoning_effort,
    })
}

/// 为没有显式 `modelCatalog` 的第三方卡构造最小单模型目录，并打上自动生成标记。
pub fn build_minimal_desktop_catalog(
    model: &str,
    config_text: &str,
    profile: CodexCatalogToolProfile,
) -> Result<Value, AppError> {
    let mut catalog = codex_single_model_catalog(model, config_text, profile)?;
    if let Some(obj) = catalog.as_object_mut() {
        obj.insert(AUTO_DESKTOP_CATALOG_MARKER.to_string(), Value::Bool(true));
    }
    Ok(catalog)
}

/// 在自动切换路径上尽最大努力同步 Codex 桌面端状态；桌面端数据库暂时被锁定时只记日志，
/// 不阻断主切换流程。
pub fn sync_global_state_best_effort(codex_dir: &Path, selection: &DesktopModelSelection) {
    if !has_desktop_state(codex_dir) {
        return;
    }
    let report = sync_global_state_in(codex_dir, selection, false);
    if report.sqlite_updated || report.json_updated {
        log::info!(
            "已同步 Codex 桌面端默认模型: model={}, effort={:?} (sqlite={}, json={})",
            report.model,
            report.reasoning_effort,
            report.sqlite_updated,
            report.json_updated,
        );
    }
    for warning in report.warnings {
        log::warn!("同步 Codex 桌面端状态时出现警告: {warning}");
    }
}

/// 将 `selection` 写入指定目录下已存在的 `.codex-global-state.sqlite` 与
/// `.codex-global-state.json`，绝不凭空创建不存在的状态文件。
pub fn sync_global_state_in(
    codex_dir: &Path,
    selection: &DesktopModelSelection,
    catalog_written: bool,
) -> DesktopSyncReport {
    let sqlite_path = codex_dir.join(GLOBAL_STATE_SQLITE_FILENAME);
    let json_path = codex_dir.join(GLOBAL_STATE_JSON_FILENAME);
    let desktop_detected = sqlite_path.is_file() || json_path.is_file();

    let mut warnings = Vec::new();
    let sqlite_updated = if sqlite_path.is_file() {
        match sync_sqlite(&sqlite_path, selection) {
            Ok(updated) => updated,
            Err(err) => {
                warnings.push(format!("SQLite 同步失败（请先彻底关闭 Codex 桌面端后重试）: {err}"));
                false
            }
        }
    } else {
        false
    };

    let json_updated = if json_path.is_file() {
        match sync_json(&json_path, selection) {
            Ok(updated) => updated,
            Err(err) => {
                warnings.push(format!("JSON 状态镜像同步失败: {err}"));
                false
            }
        }
    } else {
        false
    };

    DesktopSyncReport {
        model: selection.model.clone(),
        reasoning_effort: selection.reasoning_effort.clone(),
        desktop_detected,
        sqlite_updated,
        json_updated,
        catalog_written,
        warnings,
    }
}

fn model_entry_json(selection: &DesktopModelSelection) -> Value {
    json!({
        "model": selection.model,
        "reasoningEffort": selection.reasoning_effort,
        "serviceTier": Value::Null,
    })
}

/// 将目标模型放到最近模型列表首位，按 `model` 去重并保留既有其他记录。
fn prepend_recent_model(existing: Option<&Value>, selection: &DesktopModelSelection) -> Value {
    let mut entries = Vec::with_capacity(MAX_RECENT_MODELS);
    entries.push(model_entry_json(selection));

    if let Some(items) = existing.and_then(Value::as_array) {
        let mut seen: HashSet<String> = HashSet::new();
        seen.insert(selection.model.clone());
        for item in items {
            if entries.len() >= MAX_RECENT_MODELS {
                break;
            }
            let model_name = item
                .get("model")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if let Some(name) = model_name {
                if seen.insert(name.to_string()) {
                    entries.push(item.clone());
                }
            }
        }
    }

    Value::Array(entries)
}

fn update_atom_object(obj: &mut Map<String, Value>, selection: &DesktopModelSelection) {
    let updated_recent = prepend_recent_model(obj.get(RECENT_MODELS_KEY), selection);
    obj.insert(RECENT_MODELS_KEY.to_string(), updated_recent);
    obj.insert(
        SELECTION_MODE_KEY.to_string(),
        Value::String(SELECTION_MODE_DEFAULT.to_string()),
    );
}

#[derive(Debug)]
struct SettingsColumnInfo {
    name: String,
    notnull: bool,
    has_default: bool,
}

fn read_settings_columns(conn: &Connection) -> Result<Vec<SettingsColumnInfo>, String> {
    let table_exists: bool = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND lower(name) = 'settings' LIMIT 1",
            [],
            |_| Ok(true),
        )
        .unwrap_or(false);
    if !table_exists {
        return Ok(Vec::new());
    }

    let mut stmt = conn
        .prepare("PRAGMA table_info(settings)")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            let name: String = row.get(1)?;
            let notnull: i64 = row.get(3)?;
            let dflt: rusqlite::types::Value = row.get(4)?;
            Ok(SettingsColumnInfo {
                name,
                notnull: notnull != 0,
                has_default: !matches!(dflt, rusqlite::types::Value::Null),
            })
        })
        .map_err(|e| e.to_string())?;

    let mut cols = Vec::new();
    for row in rows {
        cols.push(row.map_err(|e| e.to_string())?);
    }
    Ok(cols)
}

fn now_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn upsert_scoped_setting(
    tx: &rusqlite::Transaction<'_>,
    scope: &str,
    key: &str,
    value: &str,
    needs_updated_at: bool,
) -> Result<(), String> {
    let updated = if needs_updated_at {
        tx.execute(
            "UPDATE settings SET value = ?1, updated_at = ?2 WHERE scope = ?3 AND key = ?4",
            params![value, now_unix_ms(), scope, key],
        )
        .map_err(|e| e.to_string())?
    } else {
        tx.execute(
            "UPDATE settings SET value = ?1 WHERE scope = ?2 AND key = ?3",
            params![value, scope, key],
        )
        .map_err(|e| e.to_string())?
    };

    if updated == 0 {
        if needs_updated_at {
            tx.execute(
                "INSERT INTO settings (scope, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)",
                params![scope, key, value, now_unix_ms()],
            )
            .map_err(|e| e.to_string())?;
        } else {
            tx.execute(
                "INSERT INTO settings (scope, key, value) VALUES (?1, ?2, ?3)",
                params![scope, key, value],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn upsert_flat_setting(
    tx: &rusqlite::Transaction<'_>,
    key: &str,
    value: &str,
    needs_updated_at: bool,
) -> Result<(), String> {
    let updated = if needs_updated_at {
        tx.execute(
            "UPDATE settings SET value = ?1, updated_at = ?2 WHERE key = ?3",
            params![value, now_unix_ms(), key],
        )
        .map_err(|e| e.to_string())?
    } else {
        tx.execute(
            "UPDATE settings SET value = ?1 WHERE key = ?2",
            params![value, key],
        )
        .map_err(|e| e.to_string())?
    };

    if updated == 0 {
        if needs_updated_at {
            tx.execute(
                "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)",
                params![key, value, now_unix_ms()],
            )
            .map_err(|e| e.to_string())?;
        } else {
            tx.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)",
                params![key, value],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn sync_sqlite(db_path: &Path, selection: &DesktopModelSelection) -> Result<bool, String> {
    let mut conn = Connection::open_with_flags(
        db_path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| e.to_string())?;
    conn.busy_timeout(Duration::from_millis(2_000))
        .map_err(|e| e.to_string())?;

    let columns = read_settings_columns(&conn)?;
    if columns.is_empty() {
        return Ok(false);
    }

    let has_col = |name: &str| columns.iter().any(|c| c.name.eq_ignore_ascii_case(name));
    if !has_col("key") || !has_col("value") {
        return Ok(false);
    }
    let has_scope = has_col("scope");
    let needs_updated_at = columns
        .iter()
        .any(|c| c.name.eq_ignore_ascii_case("updated_at") && c.notnull && !c.has_default);

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let mut updated_any = false;

    if has_scope {
        let mut scopes: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT DISTINCT scope FROM settings WHERE scope LIKE 'electron-owner-atoms%'")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.filter_map(Result::ok).collect()
        };
        if scopes.is_empty() {
            scopes.push(OWNER_ATOMS_SIGNED_OUT.to_string());
        }

        let mode_json = serde_json::to_string(SELECTION_MODE_DEFAULT).map_err(|e| e.to_string())?;
        for scope in &scopes {
            let existing_raw: Option<String> = tx
                .query_row(
                    "SELECT value FROM settings WHERE scope = ?1 AND key = ?2 LIMIT 1",
                    params![scope, RECENT_MODELS_KEY],
                    |row| row.get(0),
                )
                .ok();
            let existing_val = existing_raw
                .as_deref()
                .and_then(|raw| serde_json::from_str::<Value>(raw).ok());
            let next_recent = prepend_recent_model(existing_val.as_ref(), selection);
            let next_recent_raw = serde_json::to_string(&next_recent).map_err(|e| e.to_string())?;
            upsert_scoped_setting(
                &tx,
                scope,
                RECENT_MODELS_KEY,
                &next_recent_raw,
                needs_updated_at,
            )?;

            let existing_mode: Option<String> = tx
                .query_row(
                    "SELECT value FROM settings WHERE scope = ?1 AND key = ?2 LIMIT 1",
                    params![scope, SELECTION_MODE_KEY],
                    |row| row.get(0),
                )
                .ok();
            // 仅当未设置或非 default 时写回 JSON 序列化字符串 `"default"`
            if existing_mode.as_deref() != Some(SELECTION_MODE_DEFAULT)
                && existing_mode.as_deref() != Some(mode_json.as_str())
            {
                upsert_scoped_setting(
                    &tx,
                    scope,
                    SELECTION_MODE_KEY,
                    &mode_json,
                    needs_updated_at,
                )?;
            }
            updated_any = true;
        }

        // 同步可能并存的 electron-persisted-atom-state 整包行
        let persisted_rows: Vec<(String, String)> = {
            let mut stmt = tx
                .prepare("SELECT scope, value FROM settings WHERE key = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![PERSISTED_ATOM_STATE_KEY], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                })
                .map_err(|e| e.to_string())?;
            rows.filter_map(Result::ok).collect()
        };
        for (scope, raw) in persisted_rows {
            if let Ok(Value::Object(mut obj)) = serde_json::from_str::<Value>(&raw) {
                update_atom_object(&mut obj, selection);
                let next_raw =
                    serde_json::to_string(&Value::Object(obj)).map_err(|e| e.to_string())?;
                upsert_scoped_setting(
                    &tx,
                    &scope,
                    PERSISTED_ATOM_STATE_KEY,
                    &next_raw,
                    needs_updated_at,
                )?;
                updated_any = true;
            }
        }
    } else {
        // 无 scope 列的简化 KV schema：优先更新对象容器行与直接键
        let container_rows: Vec<(String, String)> = {
            let mut stmt = tx
                .prepare(
                    "SELECT key, value FROM settings WHERE key = ?1 OR key LIKE 'electron-owner-atoms%'",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![PERSISTED_ATOM_STATE_KEY], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                })
                .map_err(|e| e.to_string())?;
            rows.filter_map(Result::ok).collect()
        };

        for (key, raw) in container_rows {
            if let Ok(Value::Object(mut obj)) = serde_json::from_str::<Value>(&raw) {
                update_atom_object(&mut obj, selection);
                let next_raw =
                    serde_json::to_string(&Value::Object(obj)).map_err(|e| e.to_string())?;
                upsert_flat_setting(&tx, &key, &next_raw, needs_updated_at)?;
                updated_any = true;
            }
        }

        let direct_recent: Option<String> = tx
            .query_row(
                "SELECT value FROM settings WHERE key = ?1 LIMIT 1",
                params![RECENT_MODELS_KEY],
                |row| row.get(0),
            )
            .ok();
        if direct_recent.is_some() || !updated_any {
            let existing_val = direct_recent
                .as_deref()
                .and_then(|raw| serde_json::from_str::<Value>(raw).ok());
            let next_recent = prepend_recent_model(existing_val.as_ref(), selection);
            let next_recent_raw = serde_json::to_string(&next_recent).map_err(|e| e.to_string())?;
            upsert_flat_setting(&tx, RECENT_MODELS_KEY, &next_recent_raw, needs_updated_at)?;

            let mode_json =
                serde_json::to_string(SELECTION_MODE_DEFAULT).map_err(|e| e.to_string())?;
            let existing_mode: Option<String> = tx
                .query_row(
                    "SELECT value FROM settings WHERE key = ?1 LIMIT 1",
                    params![SELECTION_MODE_KEY],
                    |row| row.get(0),
                )
                .ok();
            if existing_mode.as_deref() != Some(SELECTION_MODE_DEFAULT)
                && existing_mode.as_deref() != Some(mode_json.as_str())
            {
                upsert_flat_setting(&tx, SELECTION_MODE_KEY, &mode_json, needs_updated_at)?;
            }
            updated_any = true;
        }
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(updated_any)
}

fn sync_json(json_path: &Path, selection: &DesktopModelSelection) -> Result<bool, String> {
    let raw = std::fs::read_to_string(json_path).map_err(|e| e.to_string())?;
    let mut root = match serde_json::from_str::<Value>(&raw).map_err(|e| e.to_string())? {
        Value::Object(map) => map,
        _ => return Err("全局状态 JSON 根结构不是对象".to_string()),
    };

    let mut updated = false;
    let owner_keys: Vec<String> = root
        .iter()
        .filter(|(k, v)| k.starts_with(OWNER_ATOMS_PREFIX) && v.is_object())
        .map(|(k, _)| k.clone())
        .collect();
    for key in owner_keys {
        if let Some(Value::Object(obj)) = root.get_mut(&key) {
            update_atom_object(obj, selection);
            updated = true;
        }
    }

    if let Some(Value::Object(obj)) = root.get_mut(PERSISTED_ATOM_STATE_KEY) {
        update_atom_object(obj, selection);
        updated = true;
    }

    if root.contains_key(RECENT_MODELS_KEY) {
        let next_recent = prepend_recent_model(root.get(RECENT_MODELS_KEY), selection);
        root.insert(RECENT_MODELS_KEY.to_string(), next_recent);
        root.insert(
            SELECTION_MODE_KEY.to_string(),
            Value::String(SELECTION_MODE_DEFAULT.to_string()),
        );
        updated = true;
    }

    if !updated {
        let mut atom_obj = Map::new();
        update_atom_object(&mut atom_obj, selection);
        root.insert(
            PERSISTED_ATOM_STATE_KEY.to_string(),
            Value::Object(atom_obj),
        );
        updated = true;
    }

    write_json_file(json_path, &Value::Object(root)).map_err(|e| e.to_string())?;
    Ok(updated)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn extract_selection_reads_model_and_optional_effort() {
        let with_effort = extract_selection_from_config(
            "model = \"deepseek-flash\"\nmodel_reasoning_effort = \"high\"\n",
        )
        .unwrap();
        assert_eq!(with_effort.model, "deepseek-flash");
        assert_eq!(with_effort.reasoning_effort.as_deref(), Some("high"));

        let without_effort = extract_selection_from_config("model = \"qwen3.8-max\"\n").unwrap();
        assert_eq!(without_effort.model, "qwen3.8-max");
        assert_eq!(without_effort.reasoning_effort, None);

        assert_eq!(extract_selection_from_config("model = \"   \"\n"), None);
        assert_eq!(extract_selection_from_config(""), None);
    }

    #[test]
    fn sync_does_nothing_and_creates_no_files_when_desktop_absent() {
        let dir = tempfile::tempdir().unwrap();
        let selection = DesktopModelSelection {
            model: "deepseek-flash".to_string(),
            reasoning_effort: Some("medium".to_string()),
        };
        let report = sync_global_state_in(dir.path(), &selection, false);
        assert!(!report.desktop_detected);
        assert!(!report.sqlite_updated);
        assert!(!report.json_updated);
        assert!(report.warnings.is_empty());
        assert!(!dir.path().join(GLOBAL_STATE_SQLITE_FILENAME).exists());
        assert!(!dir.path().join(GLOBAL_STATE_JSON_FILENAME).exists());
    }

    #[test]
    fn sync_updates_scoped_sqlite_and_json_mirror_preserving_other_data() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join(GLOBAL_STATE_SQLITE_FILENAME);
        let json_path = dir.path().join(GLOBAL_STATE_JSON_FILENAME);
        let bak_path = dir.path().join(".codex-global-state.json.bak");

        // 1. 构造 Codex Desktop 26.1117+ 的 scoped settings 表（含额外列与既有条目）
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE settings (
                    scope TEXT NOT NULL,
                    key TEXT NOT NULL,
                    value TEXT NOT NULL,
                    updated_at INTEGER NOT NULL,
                    PRIMARY KEY (scope, key)
                );",
            )
            .unwrap();
            conn.execute(
                "INSERT INTO settings (scope, key, value, updated_at) VALUES (?1, ?2, ?3, 1)",
                params![
                    OWNER_ATOMS_SIGNED_OUT,
                    RECENT_MODELS_KEY,
                    r#"[{"model":"gpt-6.2-sol","reasoningEffort":"low","serviceTier":null},{"model":"deepseek-flash","reasoningEffort":"low","serviceTier":null}]"#
                ],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO settings (scope, key, value, updated_at) VALUES (?1, ?2, ?3, 1)",
                params![OWNER_ATOMS_SIGNED_OUT, "unrelated-key", r#"{"keep":true}"#],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO settings (scope, key, value, updated_at) VALUES (?1, ?2, ?3, 1)",
                params![
                    "electron-owner-atoms:acct-1",
                    RECENT_MODELS_KEY,
                    r#"[{"model":"gpt-5.6-sol","reasoningEffort":"medium","serviceTier":null}]"#
                ],
            )
            .unwrap();
        }

        // 2. 构造 JSON 镜像和 .bak（.bak 不得被改写）
        let initial_json = json!({
            "electron-persisted-atom-state": {
                "composer-recent-model-configurations-v1": [
                    { "model": "gpt-6.2-sol", "reasoningEffort": "low", "serviceTier": null }
                ],
                "sidebar-width": 280
            },
            "electron-owner-atoms:signed-out": {
                "composer-recent-model-configurations-v1": [
                    { "model": "gpt-6.2-sol", "reasoningEffort": "low", "serviceTier": null }
                ]
            },
            "unrelatedRoot": "keep-me"
        });
        std::fs::write(&json_path, serde_json::to_string_pretty(&initial_json).unwrap()).unwrap();
        std::fs::write(&bak_path, "original-backup").unwrap();

        let selection = DesktopModelSelection {
            model: "deepseek-flash".to_string(),
            reasoning_effort: Some("high".to_string()),
        };
        let report = sync_global_state_in(dir.path(), &selection, true);
        assert!(report.desktop_detected);
        assert!(report.sqlite_updated);
        assert!(report.json_updated);
        assert!(report.catalog_written);
        assert!(report.warnings.is_empty());

        // 校验 SQLite 两个 scope 都已置顶并去重，无关行完好无损
        let conn = Connection::open(&db_path).unwrap();
        let signed_out_recent: Value = serde_json::from_str(
            &conn
                .query_row::<String, _, _>(
                    "SELECT value FROM settings WHERE scope = ?1 AND key = ?2",
                    params![OWNER_ATOMS_SIGNED_OUT, RECENT_MODELS_KEY],
                    |r| r.get(0),
                )
                .unwrap(),
        )
        .unwrap();
        assert_eq!(
            signed_out_recent,
            json!([
                { "model": "deepseek-flash", "reasoningEffort": "high", "serviceTier": null },
                { "model": "gpt-6.2-sol", "reasoningEffort": "low", "serviceTier": null }
            ])
        );
        let signed_out_mode: String = conn
            .query_row(
                "SELECT value FROM settings WHERE scope = ?1 AND key = ?2",
                params![OWNER_ATOMS_SIGNED_OUT, SELECTION_MODE_KEY],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(signed_out_mode, "\"default\"");
        let unrelated: String = conn
            .query_row(
                "SELECT value FROM settings WHERE scope = ?1 AND key = 'unrelated-key'",
                params![OWNER_ATOMS_SIGNED_OUT],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(unrelated, r#"{"keep":true}"#);

        let acct_recent: Value = serde_json::from_str(
            &conn
                .query_row::<String, _, _>(
                    "SELECT value FROM settings WHERE scope = 'electron-owner-atoms:acct-1' AND key = ?1",
                    params![RECENT_MODELS_KEY],
                    |r| r.get(0),
                )
                .unwrap(),
        )
        .unwrap();
        assert_eq!(acct_recent[0]["model"], "deepseek-flash");
        assert_eq!(acct_recent[1]["model"], "gpt-5.6-sol");

        // 校验 JSON 镜像两个容器都已更新，其他字段和 .bak 完好无损
        let synced_json: Value =
            serde_json::from_str(&std::fs::read_to_string(&json_path).unwrap()).unwrap();
        assert_eq!(synced_json["unrelatedRoot"], "keep-me");
        assert_eq!(
            synced_json["electron-persisted-atom-state"]["sidebar-width"],
            280
        );
        assert_eq!(
            synced_json["electron-persisted-atom-state"][RECENT_MODELS_KEY][0],
            json!({ "model": "deepseek-flash", "reasoningEffort": "high", "serviceTier": null })
        );
        assert_eq!(
            synced_json["electron-owner-atoms:signed-out"][RECENT_MODELS_KEY][0]["model"],
            "deepseek-flash"
        );
        assert_eq!(
            std::fs::read_to_string(&bak_path).unwrap(),
            "original-backup"
        );
    }

    #[test]
    fn sync_supports_flat_kv_sqlite_schema() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join(GLOBAL_STATE_SQLITE_FILENAME);
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
            )
            .unwrap();
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)",
                params![
                    PERSISTED_ATOM_STATE_KEY,
                    r#"{"composer-recent-model-configurations-v1":[{"model":"gpt-6.2-sol","reasoningEffort":"low","serviceTier":null}]}"#
                ],
            )
            .unwrap();
        }

        let selection = DesktopModelSelection {
            model: "qwen3.8-max".to_string(),
            reasoning_effort: None,
        };
        let report = sync_global_state_in(dir.path(), &selection, false);
        assert!(report.sqlite_updated);

        let conn = Connection::open(&db_path).unwrap();
        let raw: String = conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![PERSISTED_ATOM_STATE_KEY],
                |r| r.get(0),
            )
            .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(
            parsed[RECENT_MODELS_KEY][0],
            json!({ "model": "qwen3.8-max", "reasoningEffort": null, "serviceTier": null })
        );
        assert_eq!(parsed[SELECTION_MODE_KEY], "default");
    }

    #[test]
    fn minimal_desktop_catalog_sets_marker_and_registers_model() {
        let catalog = build_minimal_desktop_catalog(
            "deepseek-flash",
            "model = \"deepseek-flash\"\nmodel_provider = \"custom\"\n[model_providers.custom]\nbase_url = \"https://relay.example/v1\"\nwire_api = \"responses\"\n",
            CodexCatalogToolProfile::NativeResponses,
        )
        .unwrap();
        assert_eq!(catalog[AUTO_DESKTOP_CATALOG_MARKER], json!(true));
        assert_eq!(catalog["models"][0]["slug"], "deepseek-flash");
    }
}
