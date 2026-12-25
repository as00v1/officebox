use crate::error::{AppError, AppResult};
use crate::services::java::{
    self, HermesRunInput, HermesRunResult, HermesStatus, JavaInfo, SdkClearResult, SdkImportResult,
};
use tauri::AppHandle;

fn join_error<E: std::fmt::Display>(e: E) -> AppError {
    AppError::internal(format!("Java 桥执行失败：{e}"))
}

#[tauri::command]
pub async fn java_detect(force: Option<bool>) -> AppResult<JavaInfo> {
    tauri::async_runtime::spawn_blocking(move || java::detect_java(force.unwrap_or(false)))
        .await
        .map_err(join_error)
}

#[tauri::command]
pub async fn hermes_status(app: AppHandle) -> AppResult<HermesStatus> {
    tauri::async_runtime::spawn_blocking(move || java::hermes_status(&app))
        .await
        .map_err(join_error)
}

#[tauri::command]
pub async fn hermes_run(app: AppHandle, payload: HermesRunInput) -> AppResult<HermesRunResult> {
    tauri::async_runtime::spawn_blocking(move || java::hermes_run(&app, payload))
        .await
        .map_err(join_error)
}

#[tauri::command]
pub async fn sdk_import(app: AppHandle) -> AppResult<SdkImportResult> {
    tauri::async_runtime::spawn_blocking(move || java::sdk_import(&app))
        .await
        .map_err(join_error)
}

#[tauri::command]
pub async fn sdk_clear(app: AppHandle) -> AppResult<SdkClearResult> {
    tauri::async_runtime::spawn_blocking(move || java::sdk_clear(&app))
        .await
        .map_err(join_error)
}
