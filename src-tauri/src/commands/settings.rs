use crate::error::AppError;
use tauri::AppHandle;

fn merge_settings_for_save(
    mut incoming: crate::settings::AppSettings,
    existing: &crate::settings::AppSettings,
) -> crate::settings::AppSettings {
    // local_migrations 是纯后端状态（迁移完成标记），前端没有合法的修改场景，无条件取现有值。
    incoming.local_migrations = existing.local_migrations.clone();
    // 客户端地址只经 set_proxy_client_host 保存（它还要重写客户端）；全量保存带的是前端
    // 缓存里的旧值，透传会把刚保存的地址冲掉。
    incoming.proxy_client_host = existing.proxy_client_host.clone();
    incoming
}

#[tauri::command]
pub async fn get_settings() -> Result<crate::settings::AppSettings, String> {
    Ok(crate::settings::get_settings_for_frontend())
}

#[tauri::command]
pub async fn codex_forces_multi_agent_v2() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let text = crate::codex_config::read_codex_config_text().unwrap_or_default();
        crate::codex_config::codex_config_forces_multi_agent_v2(&text)
    })
    .await
    .map_err(|error| format!("读取 Codex 配置失败: {error}"))
}

#[tauri::command]
pub async fn sync_codex_desktop_model_state(
    state: tauri::State<'_, crate::store::AppState>,
) -> Result<crate::services::provider::codex_desktop::DesktopSyncReport, String> {
    super::run_db_task(&state, |state| {
        crate::services::provider::sync_codex_desktop_model_now(state)
    })
    .await
}

#[tauri::command]
pub async fn save_settings(
    state: tauri::State<'_, crate::store::AppState>,
    settings: crate::settings::AppSettings,
) -> Result<bool, String> {
    let existing = crate::settings::get_settings();
    let merged = merge_settings_for_save(settings, &existing);
    let unify_codex_changed =
        merged.unify_codex_session_history != existing.unify_codex_session_history;
    // 经典子 agent 开关、聚合子 agent 模型/强度和聚合自动审批模型都只影响 Stack 模式下
    // 写给 Codex 的内容。
    let stack_settings_changed = merged.codex_stack_classic_tools
        != existing.codex_stack_classic_tools
        || merged.codex_stack_subagent_model != existing.codex_stack_subagent_model
        || merged.codex_stack_subagent_reasoning_effort
            != existing.codex_stack_subagent_reasoning_effort
        || merged.codex_stack_auto_review_model != existing.codex_stack_auto_review_model;
    let without_login_changed =
        merged.codex_proxy_without_official_login != existing.codex_proxy_without_official_login;
    let preserve_login_changed = merged.preserve_codex_official_auth_on_switch
        != existing.preserve_codex_official_auth_on_switch;
    let sync_desktop_model_changed =
        merged.sync_codex_desktop_model != existing.sync_codex_desktop_model;

    tauri::async_runtime::spawn_blocking(move || crate::settings::update_settings(merged))
        .await
        .map_err(|error| format!("Settings save task failed: {error}"))??;

    // 立即重写，失败时回滚设置，免得界面显示已改好、客户端还是旧的。
    if stack_settings_changed {
        if let Err(err) = crate::mode::controller::resync_codex_stack_catalog(state.inner()).await {
            log::warn!("Codex 聚合设置变更后重写客户端配置失败，回滚设置: {err}");
            let mut rollback = crate::settings::get_settings();
            rollback.codex_stack_classic_tools = existing.codex_stack_classic_tools;
            rollback.codex_stack_subagent_model = existing.codex_stack_subagent_model.clone();
            rollback.codex_stack_subagent_reasoning_effort =
                existing.codex_stack_subagent_reasoning_effort.clone();
            rollback.codex_stack_auto_review_model = existing.codex_stack_auto_review_model.clone();
            if let Err(rollback_err) = crate::settings::update_settings(rollback) {
                log::error!("回滚 Codex 聚合设置失败: {rollback_err}");
            }
            return Err(format!(
                "聚合设置未生效（Codex 配置重写失败） (The aggregation setting did not take effect: rewriting the Codex config failed): {err}"
            ));
        }
    }

    // 「暂停使用官方登录」只影响路由 / 聚合模式下写给 Codex 的内容：立即重写，失败回滚。
    if without_login_changed {
        if let Err(err) = crate::mode::controller::resync_codex_proxy(state.inner()).await {
            log::warn!("「暂停使用官方登录」变更后重写 Codex 配置失败，回滚设置: {err}");
            let mut rollback = crate::settings::get_settings();
            rollback.codex_proxy_without_official_login =
                existing.codex_proxy_without_official_login;
            if let Err(rollback_err) = crate::settings::update_settings(rollback) {
                log::error!("回滚「暂停使用官方登录」设置失败: {rollback_err}");
            }
            return Err(format!(
                "「暂停使用官方登录」未生效（Codex 配置重写失败） (\"Pause the official login\" did not take effect: rewriting the Codex config failed): {err}"
            ));
        }
    }

    // 「非接管切换时保留官方登录」只影响直连切到第三方：当前就是直连第三方时立即重写，
    // 不必先切回官方卡再切回来；失败回滚。
    if preserve_login_changed {
        if let Err(err) =
            crate::services::provider::reapply_current_codex_third_party_live(state.inner())
        {
            log::warn!("「非接管切换时保留官方登录」变更后重写 Codex 配置失败，回滚设置: {err}");
            let mut rollback = crate::settings::get_settings();
            rollback.preserve_codex_official_auth_on_switch =
                existing.preserve_codex_official_auth_on_switch;
            if let Err(rollback_err) = crate::settings::update_settings(rollback) {
                log::error!("回滚「非接管切换时保留官方登录」设置失败: {rollback_err}");
            }
            return Err(format!(
                "「非接管切换时保留官方登录」未生效（Codex 配置重写失败） (\"Keep official login for direct switches\" did not take effect: rewriting the Codex config failed): {err}"
            ));
        }
    }

    // 「同步 Codex 桌面端默认模型」变更后，立即按当前模式重写正在使用的 Codex 供应商，
    // 补齐或撤销最小模型目录并刷新桌面端状态；失败回滚。
    if sync_desktop_model_changed {
        let state_clone = state.inner().clone();
        let reapply_res = tauri::async_runtime::spawn_blocking(move || {
            crate::services::provider::reapply_current_codex_for_desktop_sync(&state_clone)
        })
        .await
        .map_err(|error| format!("Codex 桌面端同步任务失败: {error}"))?;
        if let Err(err) = reapply_res {
            log::warn!("「同步 Codex 桌面端默认模型」变更后重写 Codex 配置失败，回滚设置: {err}");
            let mut rollback = crate::settings::get_settings();
            rollback.sync_codex_desktop_model = existing.sync_codex_desktop_model;
            if let Err(rollback_err) = crate::settings::update_settings(rollback) {
                log::error!("回滚「同步 Codex 桌面端默认模型」设置失败: {rollback_err}");
            }
            return Err(format!(
                "「同步 Codex 桌面端默认模型」未生效（Codex 配置重写失败） (\"Sync Codex Desktop default model\" did not take effect: rewriting the Codex config failed): {err}"
            ));
        }
    }

    // 统一会话开关变更时立即重写当前官方 Codex 供应商的 live 配置，
    // 不必等下一次切换才生效。
    if unify_codex_changed {
        if let Err(err) =
            crate::services::provider::reapply_current_codex_official_live(state.inner())
        {
            log::warn!("统一 Codex 会话历史开关变更后重写 live 配置失败，回滚设置: {err}");
            if let Err(rollback_err) = crate::settings::update_settings(existing) {
                log::error!("回滚统一会话开关设置失败: {rollback_err}");
            }
            return Err(format!(
                "统一 Codex 会话历史开关未生效（live 配置重写失败）: {err}"
            ));
        }
    }

    Ok(true)
}

/// 重启应用程序（当 app_config_dir 变更后使用）
#[tauri::command]
pub async fn restart_app(app: AppHandle) -> Result<bool, String> {
    crate::save_window_state_before_exit(&app);

    // 在后台延迟重启，让函数有时间返回响应
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(tokio::time::Duration::from_millis(100)).await;
        // 本命令用于 app_config_dir 变更后的重启：新实例会切到新数据库，拿不到
        // 旧库里的 Live 备份，无法恢复被接管的 Live 配置。因此必须趁旧实例的
        // 事件循环仍存活，在这里同步完成恢复（保留代理状态，新实例启动时自动
        // 重新接管）。
        crate::cleanup_before_exit(&app).await;
        crate::restart_process(&app);
    });
    Ok(true)
}

/// 获取 app_config_dir 覆盖配置
#[tauri::command]
pub async fn get_app_config_dir_override(app: AppHandle) -> Result<Option<String>, String> {
    Ok(crate::app_store::refresh_app_config_dir_override(&app)
        .map(|p| p.to_string_lossy().to_string()))
}

/// 设置 app_config_dir 覆盖配置
#[tauri::command]
pub async fn set_app_config_dir_override(
    app: AppHandle,
    path: Option<String>,
) -> Result<bool, String> {
    crate::app_store::set_app_config_dir_to_store(&app, path.as_deref())?;
    Ok(true)
}

#[tauri::command]
pub async fn get_rectifier_config(
    state: tauri::State<'_, crate::AppState>,
) -> Result<crate::proxy::types::RectifierConfig, AppError> {
    state.db.get_rectifier_config()
}

#[tauri::command]
pub async fn set_rectifier_config(
    state: tauri::State<'_, crate::AppState>,
    config: crate::proxy::types::RectifierConfig,
) -> Result<bool, String> {
    state.db.set_rectifier_config(&config)?;
    Ok(true)
}

#[tauri::command]
pub async fn get_optimizer_config(
    state: tauri::State<'_, crate::AppState>,
) -> Result<crate::proxy::types::OptimizerConfig, AppError> {
    state.db.get_optimizer_config()
}

#[tauri::command]
pub async fn set_optimizer_config(
    state: tauri::State<'_, crate::AppState>,
    config: crate::proxy::types::OptimizerConfig,
) -> Result<bool, String> {
    state.db.set_optimizer_config(&config)?;
    Ok(true)
}

#[tauri::command]
pub async fn get_privacy_filter_config(
    state: tauri::State<'_, crate::AppState>,
) -> Result<crate::proxy::types::PrivacyFilterConfig, AppError> {
    state.db.get_privacy_filter_config()
}

#[tauri::command]
pub async fn set_privacy_filter_config(
    state: tauri::State<'_, crate::AppState>,
    config: crate::proxy::types::PrivacyFilterConfig,
) -> Result<bool, String> {
    state.db.set_privacy_filter_config(&config)?;
    if config.enabled {
        // 规则编译有一次性耗时，开关打开时在后台预热，不压到第一个请求上
        std::thread::spawn(crate::proxy::privacy_filter::warm_up);
    }
    Ok(true)
}

#[tauri::command]
pub async fn get_log_config(
    state: tauri::State<'_, crate::AppState>,
) -> Result<crate::proxy::types::LogConfig, AppError> {
    state.db.get_log_config()
}

#[tauri::command]
pub async fn set_log_config(
    state: tauri::State<'_, crate::AppState>,
    config: crate::proxy::types::LogConfig,
) -> Result<bool, String> {
    state.db.set_log_config(&config)?;
    log::set_max_level(config.to_level_filter());
    log::info!(
        "日志配置已更新: enabled={}, level={}",
        config.enabled,
        config.level
    );
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::merge_settings_for_save;
    use crate::settings::{AppSettings, LocalMigrations};

    #[test]
    fn save_settings_preserves_backend_owned_fields() {
        let existing = AppSettings {
            proxy_client_host: Some("172.25.144.1".to_string()),
            local_migrations: Some(LocalMigrations {
                codex_quota_protection_default_on_v1: Some(true),
            }),
            ..AppSettings::default()
        };

        let merged = merge_settings_for_save(AppSettings::default(), &existing);
        assert_eq!(merged.proxy_client_host.as_deref(), Some("172.25.144.1"));
        assert_eq!(
            merged
                .local_migrations
                .as_ref()
                .and_then(|m| m.codex_quota_protection_default_on_v1),
            Some(true)
        );

        // Stale incoming markers cannot resurrect cleared backend markers.
        let stale_incoming = AppSettings {
            local_migrations: Some(LocalMigrations {
                codex_quota_protection_default_on_v1: Some(true),
            }),
            ..AppSettings::default()
        };
        assert!(
            merge_settings_for_save(stale_incoming, &AppSettings::default())
                .local_migrations
                .is_none()
        );
    }
}
