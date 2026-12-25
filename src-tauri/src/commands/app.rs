use crate::error::{AppError, AppResult};
use crate::services::sys;
use crate::state::AppState;
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    name: String,
    version: String,
    platform: &'static str,
    arch: &'static str,
    debug: bool,
    uptime_ms: u64,
    build_time: &'static str,
    git_commit: &'static str,
    tauri_version: &'static str,
    rust_version: &'static str,
}

#[tauri::command]
pub fn app_info(app: AppHandle, state: State<'_, AppState>) -> AppInfo {
    let package = app.package_info();

    AppInfo {
        name: package.name.clone(),
        version: package.version.to_string(),
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        debug: cfg!(debug_assertions),
        uptime_ms: state.uptime_ms(),
        build_time: env!("OFFICEBOX_BUILD_TIME"),
        git_commit: env!("OFFICEBOX_GIT_COMMIT"),
        tauri_version: env!("OFFICEBOX_TAURI_VERSION"),
        rust_version: env!("OFFICEBOX_RUSTC_VERSION"),
    }
}

#[tauri::command]
pub fn ping(message: String) -> AppResult<String> {
    let text = message.trim();
    if text.is_empty() {
        return Err(AppError::invalid("message 不能为空"));
    }
    Ok(format!("pong: {text}"))
}

#[tauri::command]
pub fn app_is_admin() -> bool {
    sys::is_admin()
}

#[tauri::command]
pub fn app_relaunch_as_admin(app: AppHandle) -> AppResult<()> {
    sys::relaunch_as_admin(&app)
}
