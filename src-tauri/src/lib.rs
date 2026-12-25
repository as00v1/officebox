mod commands;
mod error;
mod services;
mod state;

use crate::commands::{app, config, docker, java, network};
use crate::state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .setup(|app| {
            app.manage(AppState::new());

            // 管理员权限由 app.manifest 的 requireAdministrator 在进程启动时直接申请，
            // 不再先启动普通进程再关闭重启（UAC 由系统在启动瞬间弹出一次）。
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app::app_info,
            app::ping,
            app::app_is_admin,
            app::app_relaunch_as_admin,
            network::network_list_adapters,
            network::network_get_current_config,
            network::network_apply_environment,
            network::network_apply_hosts,
            network::network_restore_hosts,
            network::network_read_hosts,
            network::network_check_connectivity,
            docker::docker_list_services,
            docker::docker_start_services,
            docker::docker_probe_client,
            docker::docker_start_client,
            docker::docker_check_client,
            docker::docker_hosts_info,
            docker::docker_image_run,
            docker::docker_image_cancel,
            config::config_load,
            config::config_save,
            java::java_detect,
            java::hermes_status,
            java::hermes_run,
            java::sdk_import,
            java::sdk_clear
        ]);

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));

    builder
        .run(tauri::generate_context!())
        .expect("OfficeBox 启动失败");
}
