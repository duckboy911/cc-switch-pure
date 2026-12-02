use tauri::State;

use crate::AppState;

use crate::core::{CreateProviderInput, TargetAgent, TargetAgentSnapshot};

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
