use crate::error::{AppError, AppResult};
use crate::services::net::{
    self, AdapterSnapshot, ApplyResult, Connectivity, HostEntry, NetConfig, NetworkEnvInput,
};
use crate::state::AppState;
use tauri::{AppHandle, Manager, State};

fn join_error<E: std::fmt::Display>(e: E) -> AppError {
    AppError::internal(format!("任务执行失败：{e}"))
}

#[tauri::command]
pub async fn network_list_adapters(
    state: State<'_, AppState>,
    adapter: Option<String>,
    force: Option<bool>,
) -> AppResult<AdapterSnapshot> {
    let ps = state.ps.clone();
    let cache = state.net_cache.clone();
    let force = force.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        net::list_adapters(&ps, &cache, adapter.as_deref(), force)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
pub async fn network_get_current_config(
    state: State<'_, AppState>,
    adapter: String,
    force: Option<bool>,
) -> AppResult<Option<NetConfig>> {
    let ps = state.ps.clone();
    let cache = state.net_cache.clone();
    let force = force.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        net::get_current_config(&ps, &cache, &adapter, force)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
pub async fn network_apply_environment(
    state: State<'_, AppState>,
    env: NetworkEnvInput,
) -> AppResult<ApplyResult> {
    let ps = state.ps.clone();
    let cache = state.net_cache.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        net::apply_environment(&ps, &cache, &env)
    })
    .await
    .map_err(join_error)?;
    Ok(result)
}

#[tauri::command]
pub fn network_apply_hosts(
    app: AppHandle,
    state: State<'_, AppState>,
    entries: Vec<HostEntry>,
) -> AppResult<usize> {
    let backup_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::internal(format!("获取数据目录失败：{e}")))?
        .join("backups");
    net::apply_hosts(&backup_dir, state.hosts_lock.as_ref(), &entries)
}

#[tauri::command]
pub fn network_restore_hosts(app: AppHandle, state: State<'_, AppState>) -> AppResult<String> {
    let backup_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::internal(format!("获取数据目录失败：{e}")))?
        .join("backups");
    net::restore_hosts(&backup_dir, state.hosts_lock.as_ref())
}

#[tauri::command]
pub fn network_read_hosts() -> AppResult<String> {
    net::read_hosts()
}

#[tauri::command]
pub async fn network_check_connectivity(target: String) -> AppResult<Connectivity> {
    let result = tauri::async_runtime::spawn_blocking(move || net::check_connectivity(&target))
        .await
        .map_err(join_error)?;
    result
}
