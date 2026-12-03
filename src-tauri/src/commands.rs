use std::path::Path;

use tauri::State;

use crate::AppState;

use crate::core::{
    CreateProviderInput, ExportProvidersResult, ImportProvidersResult, TargetAgent,
    TargetAgentSnapshot, UpdateProviderInput,
};

#[tauri::command]
pub fn get_target_agent_snapshot(
    state: State<'_, AppState>,
    target_agent: TargetAgent,
) -> Result<TargetAgentSnapshot, String> {
    state
        .service
        .get_snapshot(target_agent)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn add_provider(
    state: State<'_, AppState>,
    input: CreateProviderInput,
) -> Result<TargetAgentSnapshot, String> {
    state
        .service
        .add_provider(input)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn update_provider(
    state: State<'_, AppState>,
    input: UpdateProviderInput,
) -> Result<TargetAgentSnapshot, String> {
    state
        .service
        .update_provider(input)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn duplicate_provider(
    state: State<'_, AppState>,
    target_agent: TargetAgent,
    provider_id: String,
) -> Result<TargetAgentSnapshot, String> {
    state
        .service
        .duplicate_provider(target_agent, &provider_id)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn delete_provider(
    state: State<'_, AppState>,
    target_agent: TargetAgent,
    provider_id: String,
) -> Result<TargetAgentSnapshot, String> {
    state
        .service
        .delete_provider(target_agent, &provider_id)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn switch_provider(
    state: State<'_, AppState>,
    target_agent: TargetAgent,
    provider_id: String,
) -> Result<TargetAgentSnapshot, String> {
    state
        .service
        .switch_provider(target_agent, &provider_id)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn reapply_active_provider(
    state: State<'_, AppState>,
    target_agent: TargetAgent,
) -> Result<TargetAgentSnapshot, String> {
    state
        .service
        .reapply_active_provider(target_agent)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn export_providers(
    state: State<'_, AppState>,
    path: String,
) -> Result<ExportProvidersResult, String> {
    state
        .service
        .export_providers_to_path(Path::new(&path))
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn import_providers(
    state: State<'_, AppState>,
    path: String,
) -> Result<ImportProvidersResult, String> {
    state
        .service
        .import_providers_from_path(Path::new(&path))
        .map_err(|err| err.to_string())
}
