use crate::error::{AppError, AppResult};
use crate::services::docker::{
    self, ClientStatus, HostsInfo, ImageRunResult, ImageTaskInput, ServiceInfo, ServiceStartResult,
    StartClientResult,
};
use crate::state::AppState;
use tauri::{AppHandle, Manager, State};

fn join_error<E: std::fmt::Display>(e: E) -> AppError {
    AppError::internal(format!("任务执行失败：{e}"))
}

#[tauri::command]
pub async fn docker_list_services(state: State<'_, AppState>) -> AppResult<Vec<ServiceInfo>> {
    let ps = state.ps.clone();
    tauri::async_runtime::spawn_blocking(move || docker::list_services(&ps))
        .await
        .map_err(join_error)?
}

#[tauri::command]
pub async fn docker_start_services(
    names: Option<Vec<String>>,
) -> AppResult<Vec<ServiceStartResult>> {
    tauri::async_runtime::spawn_blocking(move || docker::start_services(names))
        .await
        .map_err(join_error)?
}

#[tauri::command]
pub fn docker_probe_client() -> String {
    docker::probe_client_path()
}

#[tauri::command]
pub fn docker_start_client(client_path: String) -> AppResult<StartClientResult> {
    docker::start_client(&client_path)
}

#[tauri::command]
pub async fn docker_check_client(client_path: String) -> AppResult<ClientStatus> {
    tauri::async_runtime::spawn_blocking(move || docker::is_client_running(&client_path))
        .await
        .map_err(join_error)?
}

#[tauri::command]
pub fn docker_hosts_info() -> HostsInfo {
    docker::hosts_mapping()
}

#[tauri::command]
pub async fn docker_image_run(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: ImageTaskInput,
) -> AppResult<ImageRunResult> {
    let backup_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::internal(format!("获取数据目录失败：{e}")))?
        .join("backups")
        .join("docker");
    let ps = state.ps.clone();
    let runtime = state.docker.clone();
    let hosts_lock = state.hosts_lock.clone();

    tauri::async_runtime::spawn_blocking(move || {
        docker::run_image_task(
            &app,
            &ps,
            &runtime,
            &backup_dir,
            hosts_lock.as_ref(),
            payload,
        )
    })
    .await
    .map_err(join_error)
}

#[tauri::command]
pub fn docker_image_cancel(state: State<'_, AppState>) -> bool {
    docker::cancel_image_task(&state.docker)
}
