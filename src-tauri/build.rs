use std::process::Command;

fn cmd_output(program: &str, args: &[&str]) -> Option<String> {
    Command::new(program)
        .args(args)
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .filter(|text| !text.is_empty())
}

fn git_commit() -> String {
    if let Ok(sha) = std::env::var("GITHUB_SHA") {
        let trimmed = sha.trim();
        if trimmed.len() >= 7 {
            return trimmed.chars().take(7).collect();
        }
    }
    cmd_output("git", &["rev-parse", "--short", "HEAD"]).unwrap_or_else(|| "unknown".to_string())
}

fn rust_version() -> String {
    cmd_output("rustc", &["--version"])
        .map(|text| text.split_whitespace().take(2).collect::<Vec<_>>().join(" "))
        .filter(|text| !text.is_empty())
        .unwrap_or_else(|| "unknown".to_string())
}

fn tauri_version() -> String {
    let lock = std::fs::read_to_string("Cargo.lock").unwrap_or_default();
    let mut matched = false;
    for line in lock.lines() {
        let text = line.trim();
        if text.starts_with("name = ") {
            matched = text == "name = \"tauri\"";
            continue;
        }
        if matched && text.starts_with("version = ") {
            return text
                .trim_start_matches("version = ")
                .trim_matches('"')
                .to_string();
        }
    }
    "unknown".to_string()
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=app.manifest");
    println!("cargo:rerun-if-changed=Cargo.lock");
    println!("cargo:rerun-if-env-changed=GITHUB_SHA");

    let offset = chrono::FixedOffset::east_opt(8 * 3600).expect("utc+8 偏移合法");
    let build_time = chrono::Utc::now()
        .with_timezone(&offset)
        .format("%Y-%m-%d %H:%M:%S +08:00")
        .to_string();

    println!("cargo:rustc-env=OFFICEBOX_BUILD_TIME={build_time}");
    println!("cargo:rustc-env=OFFICEBOX_GIT_COMMIT={}", git_commit());
    println!("cargo:rustc-env=OFFICEBOX_RUSTC_VERSION={}", rust_version());
    println!("cargo:rustc-env=OFFICEBOX_TAURI_VERSION={}", tauri_version());

    // 嵌入 requireAdministrator 清单：双击或重启时由 Windows 直接弹出一次 UAC，
    // 不再启动后再关闭进程重新提权。
    let windows = tauri_build::WindowsAttributes::new()
        .app_manifest(include_str!("app.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("tauri-build 执行失败");
}
