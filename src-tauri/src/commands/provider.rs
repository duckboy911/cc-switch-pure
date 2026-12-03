use indexmap::IndexMap;
use std::str::FromStr;
use tauri::{Manager, State};

use super::run_db_task;
use crate::app_config::AppType;
use crate::error::AppError;
use crate::provider::{Provider, ProviderMeta};
use crate::services::provider::{EditorSave, EditorView};
use crate::services::{ProviderService, ProviderSortUpdate, SwitchResult};
use crate::store::AppState;

#[tauri::command]
pub async fn get_providers(
    state: State<'_, AppState>,
    app: String,
) -> Result<IndexMap<String, Provider>, String> {
    let app_type = AppType::from_str(&app)?;
    let state = state.inner().clone();
    Ok(
        tauri::async_runtime::spawn_blocking(move || ProviderService::list(&state, app_type))
            .await
            .map_err(|e| format!("读取供应商列表任务失败: {e}"))??,
    )
}

/// 库里读不出来的供应商（只给界面展示、删除）。
#[tauri::command]
pub async fn get_unreadable_providers(
    state: State<'_, AppState>,
    app: String,
) -> Result<Vec<crate::database::UnreadableEntry>, String> {
    let app_type = AppType::from_str(&app)?;
    let state = state.inner().clone();
    Ok(tauri::async_runtime::spawn_blocking(move || {
        ProviderService::list_unreadable(&state, app_type)
    })
    .await
    .map_err(|e| format!("读取供应商列表任务失败: {e}"))??)
}

#[tauri::command]
pub async fn get_current_provider(
    state: State<'_, AppState>,
    app: String,
) -> Result<String, String> {
    let app_type = AppType::from_str(&app)?;
    let state = state.inner().clone();
    Ok(
        tauri::async_runtime::spawn_blocking(move || ProviderService::current(&state, app_type))
            .await
            .map_err(|e| format!("读取当前供应商任务失败: {e}"))??,
    )
}

#[tauri::command]
pub async fn add_provider(
    app_handle: tauri::AppHandle,
    app: String,
    provider: Provider,
    #[allow(non_snake_case)] addToLive: Option<bool>,
    #[allow(non_snake_case)] editorSave: Option<EditorSave>,
) -> Result<bool, String> {
    let app_type = AppType::from_str(&app)?;
    let add_to_live = addToLive.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app_handle
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态不可用".to_string())?;
        ProviderService::add_from_editor(state.inner(), app_type, provider, add_to_live, editorSave)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("供应商添加任务执行失败: {e}"))?
}

#[tauri::command]
pub async fn update_provider(
    app_handle: tauri::AppHandle,
    app: String,
    provider: Provider,
    #[allow(non_snake_case)] originalId: Option<String>,
    #[allow(non_snake_case)] editorSave: Option<EditorSave>,
) -> Result<bool, String> {
    let app_type = AppType::from_str(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app_handle
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态不可用".to_string())?;
        ProviderService::update_from_editor(
            state.inner(),
            app_type,
            originalId.as_deref(),
            provider,
            editorSave,
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("供应商更新任务执行失败: {e}"))?
}

/// 供应商编辑器底部 JSON 的显示内容：切到这个供应商之后配置文件会是什么样。
/// `settingsConfig` 是供应商的行（新增时传空对象）。
/// Codex draft metadata wins over the stored provider's metadata when supplied.
#[tauri::command]
pub async fn get_provider_editor_view(
    app_handle: tauri::AppHandle,
    app: String,
    #[allow(non_snake_case)] settingsConfig: serde_json::Value,
    category: Option<String>,
    #[allow(non_snake_case)] providerId: Option<String>,
    meta: Option<ProviderMeta>,
) -> Result<EditorView, String> {
    let app_type = AppType::from_str(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app_handle
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态不可用".to_string())?;
        let category = ProviderService::editor_category(
            state.inner(),
            &app_type,
            providerId.as_deref(),
            category,
        )?;
        ProviderService::editor_view_with_meta(
            state.inner(),
            app_type,
            &settingsConfig,
            category.as_deref(),
            providerId.as_deref(),
            meta.as_ref(),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("读取编辑器内容失败: {e}"))?
}

#[tauri::command]
pub async fn delete_provider(
    state: State<'_, AppState>,
    app: String,
    id: String,
) -> Result<bool, String> {
    let app_type = AppType::from_str(&app)?;
    let state = state.inner().clone();
    Ok(tauri::async_runtime::spawn_blocking(move || {
        ProviderService::delete(&state, app_type, &id).map(|_| true)
    })
    .await
    .map_err(|e| format!("供应商删除任务失败: {e}"))??)
}

#[tauri::command]
pub async fn add_provider_to_live_config(
    state: tauri::State<'_, AppState>,
    app: String,
    id: String,
) -> Result<bool, String> {
    let app_type = AppType::from_str(&app)?;
    let state = state.inner().clone();
    Ok(tauri::async_runtime::spawn_blocking(move || {
        ProviderService::add_to_live_config(&state, app_type, &id).map(|_| true)
    })
    .await
    .map_err(|e| format!("供应商添加到应用任务失败: {e}"))??)
}

#[tauri::command]
pub async fn remove_provider_from_live_config(
    state: tauri::State<'_, AppState>,
    app: String,
    id: String,
) -> Result<bool, String> {
    let app_type = AppType::from_str(&app)?;
    let state = state.inner().clone();
    Ok(tauri::async_runtime::spawn_blocking(move || {
        ProviderService::remove_from_live_config(&state, app_type, &id).map(|_| true)
    })
    .await
    .map_err(|e| format!("供应商从应用移除任务失败: {e}"))??)
}

fn switch_provider_internal(
    state: &AppState,
    app_type: AppType,
    id: &str,
) -> Result<SwitchResult, AppError> {
    ProviderService::switch(state, app_type, id)
}

#[cfg_attr(not(feature = "test-hooks"), doc(hidden))]
pub fn switch_provider_test_hook(
    state: &AppState,
    app_type: AppType,
    id: &str,
) -> Result<SwitchResult, AppError> {
    switch_provider_internal(state, app_type, id)
}

#[tauri::command]
pub async fn switch_provider(
    app_handle: tauri::AppHandle,
    app: String,
    id: String,
) -> Result<SwitchResult, String> {
    let app_type = AppType::from_str(&app)?;
    let handle = app_handle.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let state = handle
            .try_state::<AppState>()
            .ok_or_else(|| "应用状态不可用".to_string())?;
        switch_provider_internal(state.inner(), app_type, &id).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("供应商切换任务执行失败: {e}"))??;
    Ok(result)
}

fn import_default_config_internal(state: &AppState, app_type: AppType) -> Result<bool, AppError> {
    let imported = ProviderService::import_default_config(state, app_type.clone())?;

    if imported {
        // Extract common config snippet (mirrors startup logic in lib.rs)
        if state.db.should_auto_extract_config_snippet(&app_type)? {
            match ProviderService::extract_common_config_snippet(state, app_type.clone()) {
                Ok(snippet) if !snippet.is_empty() && snippet != "{}" => {
                    let _ = state.db.set_config_snippet(&app_type, Some(snippet));
                    let _ = state.db.set_config_snippet_cleared(&app_type, false);
                }
                _ => {}
            }
        }

        ProviderService::migrate_legacy_common_config_usage_if_needed(state, app_type)?;
    }

    Ok(imported)
}

#[cfg_attr(not(feature = "test-hooks"), doc(hidden))]
pub fn import_default_config_test_hook(
    state: &AppState,
    app_type: AppType,
) -> Result<bool, AppError> {
    import_default_config_internal(state, app_type)
}

#[tauri::command]
pub async fn import_default_config(
    state: State<'_, AppState>,
    app: String,
) -> Result<bool, String> {
    let app_type = AppType::from_str(&app)?;
    run_db_task(&state, move |state| {
        import_default_config_internal(state, app_type)
    })
    .await
}

#[tauri::command]
pub fn read_live_provider_settings(app: String) -> Result<serde_json::Value, AppError> {
    let app_type = AppType::from_str(&app)?;
    ProviderService::read_live_settings(app_type)
}

#[tauri::command]
pub async fn get_custom_endpoints(
    state: State<'_, AppState>,
    app: String,
    #[allow(non_snake_case)] providerId: String,
) -> Result<Vec<crate::settings::CustomEndpoint>, String> {
    let app_type = AppType::from_str(&app)?;
    run_db_task(&state, move |state| {
        ProviderService::get_custom_endpoints(state, app_type, &providerId)
    })
    .await
}

#[tauri::command]
pub async fn add_custom_endpoint(
    state: State<'_, AppState>,
    app: String,
    #[allow(non_snake_case)] providerId: String,
    url: String,
) -> Result<(), String> {
    let app_type = AppType::from_str(&app)?;
    run_db_task(&state, move |state| {
        ProviderService::add_custom_endpoint(state, app_type, &providerId, url)
    })
    .await
}

#[tauri::command]
pub async fn remove_custom_endpoint(
    state: State<'_, AppState>,
    app: String,
    #[allow(non_snake_case)] providerId: String,
    url: String,
) -> Result<(), String> {
    let app_type = AppType::from_str(&app)?;
    run_db_task(&state, move |state| {
        ProviderService::remove_custom_endpoint(state, app_type, &providerId, url)
    })
    .await
}

/// 排序就是故障转移队列的优先级，聚合名单也跟着重排，
/// 客户端看到的聚合模型顺序才和界面一致。
///
/// 整段串行：异步命令不再在主线程排队，两次拖动的逐行写入会交错成哪次都不是的顺序。
/// 聚合名单发布失败时报错（排序已经存下），再拖一次就会重试发布。
#[tauri::command]
pub async fn update_providers_sort_order(
    state: State<'_, AppState>,
    app: String,
    updates: Vec<ProviderSortUpdate>,
) -> Result<bool, String> {
    static SORT_ORDER_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let app_type = AppType::from_str(&app)?;
    let _serial = SORT_ORDER_LOCK.lock().await;
    let changed = ProviderService::update_sort_order(state.inner(), app_type.clone(), updates)?;
    let synced = crate::mode::controller::sync_stack_order(state.inner(), &app_type).await;
    synced.map_err(|error| {
        format!("排序已保存，但聚合模型顺序没能更新: {error} (Sort order saved, but the aggregated model order could not be updated)")
    })?;
    Ok(changed)
}
