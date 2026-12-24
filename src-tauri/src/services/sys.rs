use crate::error::{AppError, AppResult};
use crate::services::ps::hide_window;
use std::process::{Command, Stdio};
use std::thread;
use std::time::Duration;
use tauri::AppHandle;

/// 判断当前进程是否以管理员（高完整性级别）运行。
/// 通过 `whoami /groups` 输出中是否包含高完整性 SID 判断，不依赖 Server 服务是否启用。
pub fn is_admin() -> bool {
    let mut cmd = Command::new("whoami");
    cmd.args(["/groups", "/fo", "csv", "/nh"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped());
    hide_window(&mut cmd);

    match cmd.output() {
        Ok(output) => {
            let text = String::from_utf8_lossy(&output.stdout);
            text.contains("S-1-16-12288") || text.contains("S-1-16-16384")
        }
        Err(_) => false,
    }
}

/// 以管理员身份重启当前程序。
///
/// 单实例插件会拦截“旧实例仍存活时启动的新实例”，因此这里先拉起一个延迟 1.2 秒的
/// 隐藏 PowerShell 助手，再让当前进程退出释放单实例锁；助手延时后触发 UAC 并启动新实例。
pub fn relaunch_as_admin(app: &AppHandle) -> AppResult<()> {
    if is_admin() {
        return Ok(());
    }

    let exe = std::env::current_exe()
        .map_err(|e| AppError::internal(format!("获取程序路径失败：{e}")))?;
    let exe_arg = exe.to_string_lossy().replace('\'', "''");
    let script = format!(
        "Start-Sleep -Milliseconds 1200; Start-Process -FilePath '{exe_arg}' -Verb RunAs"
    );

    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        &script,
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null());
    hide_window(&mut cmd);

    cmd.spawn()
        .map_err(|e| AppError::new("ELEVATION_FAILED", format!("未能启动管理员进程：{e}")))?;

    let handle = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(300));
        handle.exit(0);
    });

    Ok(())
}
