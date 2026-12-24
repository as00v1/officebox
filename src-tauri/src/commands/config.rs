use crate::error::AppResult;
use crate::services::config as config_store;
use crate::state::AppState;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

#[tauri::command]
pub fn config_load(app: AppHandle, state: State<'_, AppState>) -> AppResult<Value> {
    config_store::load(&app, &state.config_lock)
}

#[tauri::command]
pub fn config_save(app: AppHandle, state: State<'_, AppState>, config: Value) -> AppResult<()> {
    config_store::save(&app, &state.config_lock, &config)
}
