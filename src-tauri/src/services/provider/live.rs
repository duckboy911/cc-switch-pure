//! Live 配置的读取、首次导入和按模式分发的写入。
//!
//! 切换式应用（Claude Code、Codex）的客户端文件只经写入引擎写（`*_direct.rs`），
//! 这里负责分发；累加式应用（Pi、DeepSeek Harness、ZCode）按各自规则读写。

use serde_json::{json, Value};
use toml_edit::{DocumentMut, Item, TableLike};

use crate::app_config::AppType;
use crate::config::{get_claude_settings_path, read_json_file};
use crate::error::AppError;
use crate::provider::Provider;
use crate::store::AppState;

use super::normalize_claude_models_in_value;

pub(crate) fn provider_exists_in_live_config(
    app_type: &AppType,
    provider_id: &str,
) -> Result<bool, AppError> {
    match app_type {
        AppType::Pi => crate::pi_config::pi_provider_exists(provider_id),
        AppType::Dsh => {
            crate::dsh_config::get_providers().map(|providers| providers.contains_key(provider_id))
        }
        AppType::ZCode => crate::zcode_config::get_providers()
            .map(|providers| providers.contains_key(provider_id)),
        // 切换式应用的 live 只有当前那一家，没有按标识存的条目。
        AppType::Claude | AppType::Codex => Ok(false),
    }
}

/// 只从累加式应用的 live 配置里删掉这家供应商的条目，不动 DB。
///
/// Pi 与 DSH 的条目和 DB 由各自的服务在同一个操作里提交，调用方在走到
/// 这里之前就分流了；切换式应用没有按标识存的条目。这些应用都报错，不静默跳过。
pub(crate) fn remove_provider_from_live(
    app_type: &AppType,
    provider_id: &str,
) -> Result<(), AppError> {
    match app_type {
        AppType::ZCode => crate::zcode_config::remove_provider(provider_id),
        AppType::Claude | AppType::Codex | AppType::Pi | AppType::Dsh => {
            Err(AppError::Message(format!(
                "App {} does not support remove from live config",
                app_type.as_str()
            )))
        }
    }
}

fn json_is_subset(target: &Value, source: &Value) -> bool {
    match source {
        Value::Object(source_map) => {
            let Some(target_map) = target.as_object() else {
                return false;
            };
            source_map.iter().all(|(key, source_value)| {
                target_map
                    .get(key)
                    .is_some_and(|target_value| json_is_subset(target_value, source_value))
            })
        }
        Value::Array(source_arr) => {
            let Some(target_arr) = target.as_array() else {
                return false;
            };
            json_array_contains_subset(target_arr, source_arr)
        }
        _ => target == source,
    }
}

fn json_array_contains_subset(target_arr: &[Value], source_arr: &[Value]) -> bool {
    let mut matched = vec![false; target_arr.len()];

    source_arr.iter().all(|source_item| {
        if let Some((index, _)) = target_arr.iter().enumerate().find(|(index, target_item)| {
            !matched[*index] && json_is_subset(target_item, source_item)
        }) {
            matched[index] = true;
            true
        } else {
            false
        }
    })
}

fn json_remove_array_items(target_arr: &mut Vec<Value>, source_arr: &[Value]) {
    for source_item in source_arr {
        if let Some(index) = target_arr
            .iter()
            .position(|target_item| json_is_subset(target_item, source_item))
        {
            target_arr.remove(index);
        }
    }
}

fn json_deep_remove(target: &mut Value, source: &Value) {
    let (Some(target_map), Some(source_map)) = (target.as_object_mut(), source.as_object()) else {
        return;
    };

    for (key, source_value) in source_map {
        let mut remove_key = false;

        if let Some(target_value) = target_map.get_mut(key) {
            if source_value.is_object() && target_value.is_object() {
                json_deep_remove(target_value, source_value);
                remove_key = target_value.as_object().is_some_and(|obj| obj.is_empty());
            } else if let (Some(target_arr), Some(source_arr)) =
                (target_value.as_array_mut(), source_value.as_array())
            {
                json_remove_array_items(target_arr, source_arr);
                remove_key = target_arr.is_empty();
            } else if json_is_subset(target_value, source_value) {
                remove_key = true;
            }
        }

        if remove_key {
            target_map.remove(key);
        }
    }
}

fn toml_value_is_subset(target: &toml_edit::Value, source: &toml_edit::Value) -> bool {
    match (target, source) {
        (toml_edit::Value::String(target), toml_edit::Value::String(source)) => {
            target.value() == source.value()
        }
        (toml_edit::Value::Integer(target), toml_edit::Value::Integer(source)) => {
            target.value() == source.value()
        }
        (toml_edit::Value::Float(target), toml_edit::Value::Float(source)) => {
            target.value() == source.value()
        }
        (toml_edit::Value::Boolean(target), toml_edit::Value::Boolean(source)) => {
            target.value() == source.value()
        }
        (toml_edit::Value::Datetime(target), toml_edit::Value::Datetime(source)) => {
            target.value() == source.value()
        }
        (toml_edit::Value::Array(target), toml_edit::Value::Array(source)) => {
            toml_array_contains_subset(target, source)
        }
        (toml_edit::Value::InlineTable(target), toml_edit::Value::InlineTable(source)) => {
            source.iter().all(|(key, source_item)| {
                target
                    .get(key)
                    .is_some_and(|target_item| toml_value_is_subset(target_item, source_item))
            })
        }
        _ => false,
    }
}

fn toml_array_contains_subset(target: &toml_edit::Array, source: &toml_edit::Array) -> bool {
    let mut matched = vec![false; target.len()];
    let target_items: Vec<&toml_edit::Value> = target.iter().collect();

    source.iter().all(|source_item| {
        if let Some((index, _)) = target_items
            .iter()
            .enumerate()
            .find(|(index, target_item)| {
                !matched[*index] && toml_value_is_subset(target_item, source_item)
            })
        {
            matched[index] = true;
            true
        } else {
            false
        }
    })
}

fn toml_remove_array_items(target: &mut toml_edit::Array, source: &toml_edit::Array) {
    for source_item in source.iter() {
        let index = {
            let target_items: Vec<&toml_edit::Value> = target.iter().collect();
            target_items
                .iter()
                .enumerate()
                .find(|(_, target_item)| toml_value_is_subset(target_item, source_item))
                .map(|(index, _)| index)
        };

        if let Some(index) = index {
            target.remove(index);
        }
    }
}

fn toml_item_is_subset(target: &Item, source: &Item) -> bool {
    if let Some(source_table) = source.as_table_like() {
        let Some(target_table) = target.as_table_like() else {
            return false;
        };
        return source_table.iter().all(|(key, source_item)| {
            target_table
                .get(key)
                .is_some_and(|target_item| toml_item_is_subset(target_item, source_item))
        });
    }

    match (target.as_value(), source.as_value()) {
        (Some(target_value), Some(source_value)) => {
            toml_value_is_subset(target_value, source_value)
        }
        _ => false,
    }
}

fn remove_toml_item(target: &mut Item, source: &Item) {
    if let Some(source_table) = source.as_table_like() {
        if let Some(target_table) = target.as_table_like_mut() {
            remove_toml_table_like(target_table, source_table);
            if target_table.is_empty() {
                *target = Item::None;
            }
            return;
        }
    }

    if let Some(source_value) = source.as_value() {
        let mut remove_item = false;

        if let Some(target_value) = target.as_value_mut() {
            match (target_value, source_value) {
                (toml_edit::Value::Array(target_arr), toml_edit::Value::Array(source_arr)) => {
                    toml_remove_array_items(target_arr, source_arr);
                    remove_item = target_arr.is_empty();
                }
                (target_value, source_value)
                    if toml_value_is_subset(target_value, source_value) =>
                {
                    remove_item = true;
                }
                _ => {}
            }
        }

        if remove_item {
            *target = Item::None;
        }
    }
}

fn remove_toml_table_like(target: &mut dyn TableLike, source: &dyn TableLike) {
    let keys: Vec<String> = source.iter().map(|(key, _)| key.to_string()).collect();

    for key in keys {
        let mut remove_key = false;
        if let (Some(target_item), Some(source_item)) = (target.get_mut(&key), source.get(&key)) {
            remove_toml_item(target_item, source_item);
            remove_key = target_item.is_none()
                || target_item
                    .as_table_like()
                    .is_some_and(|table_like| table_like.is_empty());
        }

        if remove_key {
            target.remove(&key);
        }
    }
}

fn settings_contain_common_config(app_type: &AppType, settings: &Value, snippet: &str) -> bool {
    let trimmed = snippet.trim();
    if trimmed.is_empty() {
        return false;
    }

    match app_type {
        AppType::Claude => match serde_json::from_str::<Value>(trimmed) {
            Ok(source) if source.is_object() => json_is_subset(settings, &source),
            _ => false,
        },
        AppType::Codex => {
            let config_toml = settings.get("config").and_then(Value::as_str).unwrap_or("");
            if config_toml.trim().is_empty() {
                return false;
            }

            let target_doc = match config_toml.parse::<DocumentMut>() {
                Ok(doc) => doc,
                Err(_) => return false,
            };
            let source_doc = match trimmed.parse::<DocumentMut>() {
                Ok(doc) => doc,
                Err(_) => return false,
            };

            toml_item_is_subset(target_doc.as_item(), source_doc.as_item())
        }
        AppType::Pi | AppType::Dsh | AppType::ZCode => false,
    }
}

pub(crate) fn provider_uses_common_config(
    app_type: &AppType,
    provider: &Provider,
    snippet: Option<&str>,
) -> bool {
    match provider
        .meta
        .as_ref()
        .and_then(|meta| meta.common_config_enabled)
    {
        Some(explicit) => explicit && snippet.is_some_and(|value| !value.trim().is_empty()),
        None => snippet.is_some_and(|value| {
            settings_contain_common_config(app_type, &provider.settings_config, value)
        }),
    }
}

pub(crate) fn remove_common_config_from_settings(
    app_type: &AppType,
    settings: &Value,
    snippet: &str,
) -> Result<Value, AppError> {
    let trimmed = snippet.trim();
    if trimmed.is_empty() {
        return Ok(settings.clone());
    }

    match app_type {
        AppType::Claude => {
            let source = serde_json::from_str::<Value>(trimmed)
                .map_err(|e| AppError::Message(format!("Invalid Claude common config: {e}")))?;
            let mut result = settings.clone();
            json_deep_remove(&mut result, &source);
            Ok(result)
        }
        AppType::Codex => {
            let mut result = settings.clone();
            let config_toml = settings.get("config").and_then(Value::as_str).unwrap_or("");
            let mut target_doc = if config_toml.trim().is_empty() {
                DocumentMut::new()
            } else {
                config_toml.parse::<DocumentMut>().map_err(|e| {
                    AppError::Message(format!(
                        "Invalid Codex config.toml while removing common config: {e}"
                    ))
                })?
            };
            let source_doc = trimmed.parse::<DocumentMut>().map_err(|e| {
                AppError::Message(format!("Invalid Codex common config snippet: {e}"))
            })?;

            remove_toml_table_like(target_doc.as_table_mut(), source_doc.as_table());
            if let Some(obj) = result.as_object_mut() {
                obj.insert("config".to_string(), Value::String(target_doc.to_string()));
            }
            Ok(result)
        }
        AppType::Pi | AppType::Dsh | AppType::ZCode => Ok(settings.clone()),
    }
}

/// 把 `provider` 写进 live（live 当前对应的就是它：同步、退出代理写回）。切换式应用只
/// 替换关键字段；通用配置片段冻结在库里只给旧版读，这里不再合并。
pub(crate) fn write_live_for_state(
    state: &AppState,
    app_type: &AppType,
    provider: &Provider,
) -> Result<(), AppError> {
    let db = state.db.as_ref();
    match app_type {
        AppType::Claude => {
            super::claude_direct::reapply(db, Some(provider), provider)?;
            Ok(())
        }
        AppType::Codex => {
            super::codex_direct::write_direct(
                db,
                crate::mode::state::op::APPLY,
                super::codex_direct::Owner::Provider(provider),
                Some(provider),
                crate::mode::state::PendingTarget::default(),
            )?;
            Ok(())
        }
        AppType::Dsh => {
            crate::dsh_config::set_provider(&provider.id, provider.settings_config.clone())?;
            Ok(())
        }
        AppType::ZCode => {
            use crate::provider::ZCodeProviderConfig;
            match serde_json::from_value::<ZCodeProviderConfig>(provider.settings_config.clone()) {
                Ok(config) => crate::zcode_config::set_typed_provider(&provider.id, &config)?,
                Err(e) => {
                    log::warn!(
                        "Failed to parse ZCode provider config for '{}': {}",
                        provider.id,
                        e
                    );
                    // 结构不完整时按原样写入：ZCode 侧仍是合法的个人规则片段，
                    // 用户可以在原生界面里继续编辑。
                    crate::zcode_config::set_provider(
                        &provider.id,
                        provider.settings_config.clone(),
                    )?;
                }
            }
            Ok(())
        }
        AppType::Pi => Err(AppError::InvalidInput(
            "Pi providers use the Pi provider service".to_string(),
        )),
    }
}

/// Sync all providers to live configuration (for additive mode apps such as ZCode)
fn sync_all_providers_to_live(state: &AppState, app_type: &AppType) -> Result<(), AppError> {
    let providers = state.db.get_all_providers(app_type)?;
    let mut synced_count = 0usize;
    let mut failures = Vec::new();

    for provider in providers.values() {
        if provider
            .meta
            .as_ref()
            .and_then(|meta| meta.live_config_managed)
            == Some(false)
        {
            continue;
        }

        if let Err(e) = write_live_for_state(state, app_type, provider) {
            log::warn!(
                "Failed to sync {:?} provider '{}' to live: {e}",
                app_type,
                provider.id
            );
            failures.push(format!("{}: {e}", provider.id));
            continue;
        }
        synced_count += 1;
    }

    log::info!("Synced {synced_count} {app_type:?} providers to live config");
    if failures.is_empty() {
        Ok(())
    } else {
        Err(AppError::Message(failures.join("; ")))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LiveSyncOutcome {
    /// 按直连投影写了 live。
    WroteLive,
    /// 应用在代理模式：live 是代理契约，没有按直连写。
    ProxyMode,
}

/// 把 `provider` 同步到 live，按应用的模式处理：
/// - 直连模式：按直连投影写 live；
/// - 代理模式：live 是代理契约。`provider` 是代理路由的那家、或在 Stack 名单里时按新契约
///   重写（契约没变就不动）；其余供应商（包括直连指针那家）只在退出代理时写回，这里不碰
///   live。
pub(crate) fn sync_live_for_provider_respecting_mode(
    state: &AppState,
    app_type: &AppType,
    provider: &Provider,
    prev: Option<&Provider>,
) -> Result<LiveSyncOutcome, AppError> {
    if crate::mode::current::is_proxy(app_type) {
        futures::executor::block_on(crate::mode::controller::resync_saved_row_locked(
            state, app_type, provider,
        ))
        .map_err(AppError::Message)?;
        return Ok(LiveSyncOutcome::ProxyMode);
    }
    match app_type {
        AppType::Claude => {
            super::claude_direct::reapply(state.db.as_ref(), prev.or(Some(provider)), provider)?;
        }
        AppType::Codex | AppType::Pi | AppType::Dsh | AppType::ZCode => {
            write_live_for_state(state, app_type, provider)?;
        }
    }
    Ok(LiveSyncOutcome::WroteLive)
}

/// 把正在用的那家（代理模式下是代理路由）同步到 live；没有正在用的那家时返回 `None`。
/// 返回时已经放开切换锁。
pub(crate) fn sync_current_provider_for_app_respecting_mode(
    state: &AppState,
    app_type: &AppType,
) -> Result<Option<LiveSyncOutcome>, AppError> {
    let _switch_guard = crate::mode::controller::lock_settled_blocking(state, app_type)?;
    let current_id = match crate::mode::current::provider_for(
        &state.db,
        app_type,
        crate::mode::current::Purpose::InUse,
    )? {
        Some(id) => id,
        None => return Ok(None),
    };

    let providers = state.db.get_provider_rows(app_type)?;
    let Some(provider) = providers.get(&current_id)? else {
        return Ok(None);
    };

    sync_live_for_provider_respecting_mode(state, app_type, provider, None).map(Some)
}

/// Populate newly encountered DSH profiles with managed providers.
/// The native writer records completion locally so later native deletions remain intentional.
///
/// An unreadable DSH provider defers seeding without writing the receipt while some profile is
/// waiting, so skipping it would not leave it out of the new profile permanently.
pub(crate) fn initialize_dsh_profiles(state: &AppState) -> Result<(), AppError> {
    let provider_rows = state.db.get_provider_rows(&AppType::Dsh)?;
    if let Some(entry) = provider_rows.unreadable.first() {
        if crate::dsh_config::has_uninitialized_profiles()? {
            return Err(AppError::Database(entry.error.clone()));
        }
        return Ok(());
    }

    let providers = provider_rows
        .readable
        .into_iter()
        .filter(|(_, provider)| {
            provider
                .meta
                .as_ref()
                .and_then(|meta| meta.live_config_managed)
                == Some(true)
        })
        .map(|(id, provider)| (id, provider.settings_config))
        .collect();
    crate::dsh_config::initialize_profiles(&providers)
}

/// Sync current provider to live configuration (switch-mode apps sync current; additive apps sync all).
pub fn sync_current_to_live(state: &AppState) -> Result<(), AppError> {
    let mut failures = Vec::new();
    if let Err(error) = initialize_dsh_profiles(state) {
        failures.push(format!("provider/dsh: {error}"));
    }

    for app_type in AppType::all() {
        if matches!(app_type, AppType::Pi | AppType::Dsh) {
            continue;
        }
        let result = if app_type.spec().additive {
            sync_all_providers_to_live(state, &app_type)
        } else {
            sync_current_provider_for_app_respecting_mode(state, &app_type).map(|_| ())
        };
        if let Err(error) = result {
            log::warn!("同步 Provider 到 {app_type:?} 失败: {error}");
            failures.push(format!("provider/{}: {error}", app_type.as_str()));
        }
    }

    if failures.is_empty() {
        Ok(())
    } else {
        Err(AppError::Message(format!(
            "部分 live 配置同步失败: {}",
            failures.join("; ")
        )))
    }
}

/// Read current live settings for an app type
pub fn read_live_settings(app_type: AppType) -> Result<Value, AppError> {
    match app_type {
        AppType::Codex => {
            let mut result = crate::codex_config::read_codex_live_settings()?;
            if let Ok(Some(model_catalog)) =
                crate::codex_config::read_codex_model_catalog_simplified_from_live()
            {
                if let Some(obj) = result.as_object_mut() {
                    obj.insert("modelCatalog".to_string(), model_catalog);
                }
            }
            Ok(result)
        }
        AppType::Claude => {
            let path = get_claude_settings_path();
            if !path.exists() {
                return Err(AppError::localized(
                    "claude.live.missing",
                    "Claude Code 配置文件不存在",
                    "Claude settings file is missing",
                ));
            }
            read_json_file(&path)
        }
        AppType::ZCode => Ok(json!(crate::zcode_config::get_providers()?)),
        AppType::Dsh => Ok(json!(crate::dsh_config::get_providers()?)),
        AppType::Pi => Err(AppError::InvalidInput(
            "Pi providers are read from Pi's native models file".to_string(),
        )),
    }
}

/// Import default configuration from live files
///
/// Returns `Ok(true)` if a provider was actually imported,
/// `Ok(false)` if skipped (providers already exist for this app).
pub fn import_default_config(state: &AppState, app_type: AppType) -> Result<bool, AppError> {
    if !imports_default_config(&app_type) {
        return Ok(false);
    }

    if state.db.has_non_official_seed_provider(&app_type)? {
        return Ok(false);
    }

    if state.proxy_service.live_has_proxy_placeholder(&app_type) {
        return Err(AppError::localized(
            "provider.import.live_taken_over",
            "Live 配置当前处于代理接管状态（包含占位符），不能导入为供应商。请先关闭代理接管或恢复 Live 配置后重试。",
            "The live config is currently taken over by the proxy (contains placeholders) and cannot be imported as a provider. Disable proxy takeover or restore the live config first.",
        ));
    }

    let settings_config = match app_type {
        AppType::Codex => crate::codex_config::read_codex_live_settings()?,
        AppType::Claude => {
            let settings_path = get_claude_settings_path();
            if !settings_path.exists() {
                return Err(AppError::localized(
                    "claude.live.missing",
                    "Claude Code 配置文件不存在",
                    "Claude settings file is missing",
                ));
            }
            let mut v = read_json_file::<Value>(&settings_path)?;
            let _ = normalize_claude_models_in_value(&mut v);
            v
        }
        AppType::Pi | AppType::Dsh | AppType::ZCode => {
            unreachable!("additive mode apps are handled by early return")
        }
    };

    let mut provider = Provider::with_id(
        "default".to_string(),
        "default".to_string(),
        settings_config,
        None,
    );
    provider.category = Some(
        if matches!(app_type, AppType::Codex) {
            let config_text = provider
                .settings_config
                .get("config")
                .and_then(Value::as_str);
            let has_provider_key = crate::codex_config::extract_codex_api_key(
                provider.settings_config.get("auth"),
                config_text,
            )
            .is_some();
            let has_login_material = provider
                .settings_config
                .get("auth")
                .is_some_and(crate::codex_config::codex_auth_has_login_material);

            if has_login_material && !has_provider_key {
                "official"
            } else {
                "custom"
            }
        } else {
            "custom"
        }
        .to_string(),
    );

    state.db.save_provider(&app_type, &provider)?;
    state.db.set_current_provider(&app_type, &provider.id)?;
    crate::settings::set_current_provider(&app_type, Some(provider.id.as_str()))?;

    Ok(true)
}

/// 这个应用是否从 live 导入 `default` 供应商：Claude Code 与 Codex 均支持。
pub(crate) fn imports_default_config(app_type: &AppType) -> bool {
    !app_type.spec().additive
}

/// Decide whether startup should auto-import the current live config as `default`.
pub fn should_import_default_config_on_startup(
    state: &AppState,
    app_type: &AppType,
) -> Result<bool, AppError> {
    if !imports_default_config(app_type) {
        return Ok(false);
    }

    Ok(!state.db.has_any_provider_for_app(app_type)?)
}

/// 从 ZCode 的个人规则文件导入供应商到数据库。
///
/// 用户在 ZCode 里自己建的规则（内置 / 账号连接、从模板新建的、新建空白的）归 ZCode 管，
/// 导入时跳过（见 [`crate::zcode_config::is_zcode_user_owned_rule`]）：CC Switch 表达不全
/// 它们的模板和端点，导入后一回写就会丢字段。
pub fn import_zcode_providers_from_live(state: &AppState) -> Result<usize, AppError> {
    let providers = crate::zcode_config::get_providers()?;
    if providers.is_empty() {
        return Ok(0);
    }

    let mut imported = 0;
    let mut updated = 0;
    let existing_ids = state.db.get_provider_ids(&AppType::ZCode)?;
    let zcode_owned = crate::zcode_config::zcode_user_owned_provider_ids()?;

    for (id, settings_config) in providers {
        if zcode_owned.contains(&id) {
            continue;
        }

        let name = settings_config
            .get("name")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| id.clone());

        if existing_ids.contains(&id) {
            match state.db.get_provider_by_id(&id, &AppType::ZCode) {
                Ok(Some(existing)) => {
                    // 字段级合并：只覆盖 ZCode 原生配置里真正存在的字段，
                    // 保留用户在 CC Switch 里改过的其余内容（如 notes、category）。
                    let merged = merge_zcode_settings(&existing.settings_config, &settings_config);
                    if existing.settings_config != merged || existing.name != name {
                        let mut provider = existing;
                        provider.name = name;
                        provider.settings_config = merged;
                        if let Err(e) = state.db.save_provider(&AppType::ZCode, &provider) {
                            log::warn!(
                                "Failed to update ZCode provider '{id}' from live config: {e}"
                            );
                        } else {
                            updated += 1;
                            log::info!("Updated ZCode provider '{id}' from live config");
                        }
                    }
                }
                Ok(None) => {
                    log::warn!("ZCode provider '{id}' disappeared while importing live config")
                }
                Err(e) => log::warn!("Failed to look up ZCode provider '{id}': {e}"),
            }
            continue;
        }

        let mut provider = Provider::with_id(id.clone(), name, settings_config, None);
        provider.meta = Some(crate::provider::ProviderMeta {
            live_config_managed: Some(true),
            ..Default::default()
        });

        if let Err(e) = state.db.save_provider(&AppType::ZCode, &provider) {
            log::warn!("Failed to import ZCode provider '{id}': {e}");
            continue;
        }

        imported += 1;
        log::info!("Imported ZCode provider '{id}' from live config");
    }

    Ok(imported + updated)
}

/// 把 live 里的字段合并进已有配置：live 有的一律以 live 为准，
/// live 没有的保留数据库里的原值。顶层做浅合并即可——ZCode 的
/// 一条规则就是一层已知字段加一层 `extra`。
fn merge_zcode_settings(current: &Value, live: &Value) -> Value {
    let (Some(current_obj), Some(live_obj)) = (current.as_object(), live.as_object()) else {
        return live.clone();
    };
    let mut merged = current_obj.clone();
    for (key, value) in live_obj {
        let merged_value = match (key.as_str(), current_obj.get(key)) {
            // options：live 只还原得出 baseURL / apiKey，其余键（请求头、超时等）留 DB 的
            ("options", Some(Value::Object(db_options))) => match value.as_object() {
                Some(live_options) => {
                    let mut options = db_options.clone();
                    for (k, v) in live_options {
                        options.insert(k.clone(), v.clone());
                    }
                    Value::Object(options)
                }
                None => value.clone(),
            },
            // models：哪些模型、什么顺序以 live 为准；同 id 的模型逐键合并，live 带的键
            // （上下文 / 输出上限 `limit`，读回时总会带上）以 live 为准，名称等 live 表达不了的留 DB 的
            ("models", Some(Value::Object(db_models))) => match value.as_object() {
                Some(live_models) => Value::Object(
                    live_models
                        .iter()
                        .map(|(id, live_model)| {
                            let model = match (db_models.get(id), live_model) {
                                (Some(Value::Object(db_model)), Value::Object(lm)) => {
                                    let mut m = db_model.clone();
                                    for (k, v) in lm {
                                        m.insert(k.clone(), v.clone());
                                    }
                                    Value::Object(m)
                                }
                                (Some(db_model), _) => db_model.clone(),
                                (None, _) => live_model.clone(),
                            };
                            (id.clone(), model)
                        })
                        .collect(),
                ),
                None => value.clone(),
            },
            _ => value.clone(),
        };
        merged.insert(key.clone(), merged_value);
    }
    Value::Object(merged)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn claude_common_config_remove_strips_what_old_versions_merged() {
        let settings = json!({
            "env": {
                "ANTHROPIC_API_KEY": "sk-test"
            }
        });
        let snippet = r#"{
  "includeCoAuthoredBy": false,
  "env": {
    "CLAUDE_CODE_USE_BEDROCK": "1"
  }
}"#;

        let applied = json!({
            "env": {
                "ANTHROPIC_API_KEY": "sk-test",
                "CLAUDE_CODE_USE_BEDROCK": "1"
            },
            "includeCoAuthoredBy": false
        });

        let stripped =
            remove_common_config_from_settings(&AppType::Claude, &applied, snippet).unwrap();
        assert_eq!(stripped, settings);
    }

    #[test]
    fn codex_common_config_remove_strips_what_old_versions_merged() {
        let settings = json!({
            "auth": {
                "OPENAI_API_KEY": "sk-test"
            },
            "config": "model_provider = \"openai\"\n[general]\nmodel = \"gpt-5\"\n"
        });
        let snippet = "[shared]\nreasoning = \"medium\"\n";

        let applied = json!({
            "auth": {
                "OPENAI_API_KEY": "sk-test"
            },
            "config": "model_provider = \"openai\"\n[general]\nmodel = \"gpt-5\"\n\n[shared]\nreasoning = \"medium\"\n"
        });

        let stripped =
            remove_common_config_from_settings(&AppType::Codex, &applied, snippet).unwrap();
        assert_eq!(stripped, settings);
    }

    #[test]
    fn explicit_common_config_flag_overrides_legacy_subset_detection() {
        let mut provider = Provider::with_id(
            "claude-test".to_string(),
            "Claude Test".to_string(),
            json!({
                "includeCoAuthoredBy": false
            }),
            None,
        );
        provider.meta = Some(crate::provider::ProviderMeta {
            common_config_enabled: Some(false),
            ..Default::default()
        });

        assert!(
            !provider_uses_common_config(
                &AppType::Claude,
                &provider,
                Some(r#"{ "includeCoAuthoredBy": false }"#),
            ),
            "explicit false should win over legacy subset detection"
        );
    }

    #[test]
    fn claude_common_config_array_subset_detection_and_strip_preserve_extra_items() {
        let settings = json!({
            "allowedTools": ["tool1", "tool2"]
        });
        let snippet = r#"{
  "allowedTools": ["tool1"]
}"#;

        assert!(
            settings_contain_common_config(&AppType::Claude, &settings, snippet),
            "array subset should be detected for legacy providers"
        );

        let stripped =
            remove_common_config_from_settings(&AppType::Claude, &settings, snippet).unwrap();
        assert_eq!(
            stripped,
            json!({
                "allowedTools": ["tool2"]
            })
        );
    }

    #[test]
    fn codex_common_config_array_subset_detection_and_strip_preserve_extra_items() {
        let settings = json!({
            "auth": {},
            "config": "allowed_tools = [\"tool1\", \"tool2\"]\n"
        });
        let snippet = "allowed_tools = [\"tool1\"]\n";

        assert!(
            settings_contain_common_config(&AppType::Codex, &settings, snippet),
            "TOML array subset should be detected for legacy providers"
        );

        let stripped =
            remove_common_config_from_settings(&AppType::Codex, &settings, snippet).unwrap();
        assert_eq!(stripped["auth"], json!({}));
        let stripped_config = stripped["config"].as_str().unwrap_or_default();
        let parsed = stripped_config
            .parse::<DocumentMut>()
            .expect("stripped codex config should remain valid TOML");
        let allowed_tools = parsed["allowed_tools"]
            .as_array()
            .expect("allowed_tools should remain an array");
        let values: Vec<&str> = allowed_tools
            .iter()
            .map(|value| value.as_str().expect("tool id should be string"))
            .collect();
        assert_eq!(values, vec!["tool2"]);
    }
}
