pub mod commands;
pub mod core;
#[cfg(target_os = "windows")]
mod webview2_guard;

use crate::core::{EnvironmentPaths, SwitchService};

pub struct AppState {
    pub service: SwitchService,
}

pub fn run() {
    #[cfg(target_os = "windows")]
    {
        if !webview2_guard::ensure_webview2_runtime() {
            return;
        }
    }

    let paths = EnvironmentPaths::from_system().expect("无法解析用户主目录路径");
    let state = AppState {
        service: SwitchService::new(paths),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::get_target_agent_snapshot,
            commands::add_provider,
            commands::update_provider,
            commands::duplicate_provider,
            commands::delete_provider,
            commands::switch_provider,
            commands::reapply_active_provider,
            commands::export_providers,
            commands::import_providers,
        ])
        .run(tauri::generate_context!())
        .expect("启动 CC Switch Pure 失败");
}
