mod commands;
mod error;
mod services;
mod state;

use crate::commands::{app, config, docker, network};
use crate::services::sys;
use crate::state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .setup(|app| {
            app.manage(AppState::new());

            // 正式版每次启动自动请求管理员权限；开发构建跳过，避免重启打断 tauri dev。
            #[cfg(all(desktop, not(debug_assertions)))]
            {
                if !sys::is_admin() {
                    let _ = sys::relaunch_as_admin(app.handle());
                }
            }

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
            config::config_save
        ]);

    #[cfg(desktop)]
    let builder = builder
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
