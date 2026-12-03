use super::run_db_task;
use crate::services::pi_state::{PiCurrentState, PiStateService};
use crate::store::AppState;
use tauri::State;

#[tauri::command]
pub async fn get_pi_current_state(state: State<'_, AppState>) -> Result<PiCurrentState, String> {
    run_db_task(&state, |state| {
        PiStateService::current(state).map_err(|error| error.to_string())
    })
    .await
}
