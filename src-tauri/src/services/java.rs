//! Java 桥服务（A 方案：一次性子进程）。
//!
//! - **Java 检测**：按 `JAVA_HOME` → `PATH` → 常见安装目录查找 `java.exe`，用
//!   `java -XshowSettings:properties -version` 同时解析版本与位数（`sun.arch.data.model` 64）。
//! - **文件定位**：`bridge.jar` 与 `sdk/hermes`（`swsoft_engine.dll` 或 `lib/*.jar`）
//!   优先用户数据目录，其次安装目录随包资源（`<资源目录>/java-bridge/bridge.jar`、
//!   `<资源目录>/sdk/hermes`），开发期再回退到 `src-tauri/` 下同名路径。
//! - **调用**：每次请求拉起一个短命 JVM，只加载 `bridge.jar`（与 APIP 常驻桥隔离 classpath），
//!   `stdout` 取最后一行 JSON；默认 30 秒超时并杀掉子进程。
//! - 不记录密钥信封与明文到日志，只回传桥接层已经脱敏的结果或错误。

use serde::{Deserialize, Serialize};
use std::env;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const HERMES_TIMEOUT: Duration = Duration::from_secs(30);
const DETECT_TIMEOUT: Duration = Duration::from_secs(8);
const BRIDGE_JAVA_CLASS: &str = "HermesTool";

static JAVA_CACHE: Mutex<Option<(Instant, JavaInfo)>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaInfo {
    pub available: bool,
    pub version: String,
    pub arch: String,
    pub path: String,
    pub source: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HermesStatus {
    pub ready: bool,
    pub java: bool,
    pub java_version: String,
    pub java_path: String,
    pub sdk: bool,
    pub sdk_path: String,
    pub sdk_kind: String,
    pub sdk_candidates: Vec<String>,
    pub bridge_jar: String,
    pub dll: String,
    pub reason: String,
    pub err_type: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HermesRunInput {
    pub action: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub envelope: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HermesRunResult {
    pub ok: bool,
    pub data: String,
    pub algorithm: String,
    pub error: String,
    pub err_type: String,
    pub sdk_path: String,
    pub stdout: String,
    pub stderr: String,
}

struct Candidate {
    exe: PathBuf,
    source: &'static str,
}

struct CmdOutput {
    code: Option<i32>,
    stdout: String,
    stderr: String,
    timed_out: bool,
}

enum BridgeCall {
    Timeout,
    SpawnError(String),
    Output {
        code: Option<i32>,
        line: Option<serde_json::Value>,
        stdout: String,
        stderr: String,
    },
}

struct SdkResolution {
    found: bool,
    dir: PathBuf,
    kind: &'static str,
    candidates: Vec<String>,
}

/* ---------------- 公共命令入口 ---------------- */

pub fn detect_java(force: bool) -> JavaInfo {
    if !force {
        if let Ok(guard) = JAVA_CACHE.lock() {
            if let Some((at, info)) = guard.as_ref() {
                if at.elapsed() < Duration::from_secs(60) {
                    return info.clone();
                }
            }
        }
    }

    let info = detect_java_uncached();
    if let Ok(mut guard) = JAVA_CACHE.lock() {
        if info.available {
            *guard = Some((Instant::now(), info.clone()));
        } else {
            *guard = None;
        }
    }
    info
}

pub fn hermes_status(app: &AppHandle) -> HermesStatus {
    let java = detect_java(false);
    let sdk = resolve_sdk(app);
    let jar = resolve_bridge_jar(app);
    let jar_display = jar
        .as_ref()
        .map(|p| p.display().to_string())
        .unwrap_or_default();

    let mut status = HermesStatus {
        ready: false,
        java: java.available,
        java_version: java.version.clone(),
        java_path: java.path.clone(),
        sdk: sdk.found,
        sdk_path: sdk.dir.display().to_string(),
        sdk_kind: sdk.kind.to_string(),
        sdk_candidates: sdk.candidates.clone(),
        bridge_jar: jar_display,
        dll: String::new(),
        reason: String::new(),
        err_type: String::new(),
    };

    if !java.available {
        status.reason = java.reason.clone();
        status.err_type = "NO_JAVA".to_string();
        return status;
    }
    if !sdk.found {
        status.reason = format!(
            "未部署加密机 SDK：请把 swsoft_engine.dll 放到 {}",
            sdk.dir.display()
        );
        status.err_type = "SDK_NOT_FOUND".to_string();
        return status;
    }
    let Some(jar) = jar else {
        status.reason =
            "缺少 Java 桥 bridge.jar（应随安装包部署在 java-bridge/bridge.jar）".to_string();
        status.err_type = "BRIDGE_NOT_FOUND".to_string();
        return status;
    };

    match invoke_bridge(&java, &jar, &sdk.dir, "status", "", "") {
        BridgeCall::SpawnError(err) => {
            status.reason = err;
            status.err_type = "BRIDGE_ERROR".to_string();
        }
        BridgeCall::Timeout => {
            status.reason = "加密机状态检测超时（30 秒）".to_string();
            status.err_type = "TIMEOUT".to_string();
        }
        BridgeCall::Output {
            line, stderr, code, ..
        } => match line {
            Some(value) if json_bool(&value, "ok") => {
                status.ready = true;
                status.dll = json_str(&value, "dll");
            }
            Some(value) => {
                status.reason = non_empty(json_str(&value, "error"), "加密机不可用");
                status.err_type = non_empty(json_str(&value, "errType"), "BRIDGE_ERROR");
            }
            None => {
                status.reason = format!(
                    "桥接层无有效响应（退出码 {}）{}",
                    code_text(code),
                    tail_suffix(&stderr, 400)
                );
                status.err_type = "BRIDGE_ERROR".to_string();
            }
        },
    }

    status
}

pub fn hermes_run(app: &AppHandle, payload: HermesRunInput) -> HermesRunResult {
    let action = match payload.action.as_str() {
        "encrypt" => "encrypt",
        "decrypt" => "decrypt",
        other => return fail(format!("未知操作：{other}"), "BAD_ACTION", ""),
    };
    if payload.envelope.trim().is_empty() {
        return fail("请粘贴密钥信封 JSON".to_string(), "NO_ENVELOPE", "");
    }
    if payload.text.trim().is_empty() {
        return fail("请填写要处理的内容".to_string(), "NO_TEXT", "");
    }

    let java = detect_java(false);
    if !java.available {
        return fail(java.reason, "NO_JAVA", "");
    }

    let sdk = resolve_sdk(app);
    let sdk_path = sdk.dir.display().to_string();
    if !sdk.found {
        return fail(
            format!("未部署加密机 SDK：请把 swsoft_engine.dll 放到 {sdk_path}"),
            "SDK_NOT_FOUND",
            &sdk_path,
        );
    }
    let Some(jar) = resolve_bridge_jar(app) else {
        return fail(
            "缺少 Java 桥 bridge.jar（应随安装包部署在 java-bridge/bridge.jar）".to_string(),
            "BRIDGE_NOT_FOUND",
            &sdk_path,
        );
    };

    match invoke_bridge(
        &java,
        &jar,
        &sdk.dir,
        action,
        &payload.text,
        &payload.envelope,
    ) {
        BridgeCall::SpawnError(err) => fail(err, "NO_JAVA", &sdk_path),
        BridgeCall::Timeout => fail(
            "加密机调用超时（30 秒）".to_string(),
            "TIMEOUT",
            &sdk_path,
        ),
        BridgeCall::Output {
            line,
            stdout,
            stderr,
            code,
        } => match line {
            Some(value) if json_bool(&value, "ok") => {
                let raw = json_str(&value, "data");
                let data = base64_decode(&raw)
                    .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
                    .unwrap_or(raw);
                HermesRunResult {
                    ok: true,
                    data,
                    algorithm: json_str(&value, "algorithm"),
                    error: String::new(),
                    err_type: String::new(),
                    sdk_path,
                    stdout: String::new(),
                    stderr: String::new(),
                }
            }
            Some(value) => HermesRunResult {
                ok: false,
                data: String::new(),
                algorithm: String::new(),
                error: non_empty(json_str(&value, "error"), "加密机无响应"),
                err_type: non_empty(json_str(&value, "errType"), "BRIDGE_ERROR"),
                sdk_path,
                stdout: truncate_tail(&stdout, 400),
                stderr: truncate_tail(&stderr, 800),
            },
            None => HermesRunResult {
                ok: false,
                data: String::new(),
                algorithm: String::new(),
                error: format!(
                    "桥接层无有效响应（退出码 {}）{}",
                    code_text(code),
                    tail_suffix(&stderr, 400)
                ),
                err_type: "BRIDGE_ERROR".to_string(),
                sdk_path,
                stdout: truncate_tail(&stdout, 400),
                stderr: truncate_tail(&stderr, 800),
            },
        },
    }
}

fn fail(message: String, err_type: &str, sdk_path: &str) -> HermesRunResult {
    HermesRunResult {
        ok: false,
        data: String::new(),
        algorithm: String::new(),
        error: message,
        err_type: err_type.to_string(),
        sdk_path: sdk_path.to_string(),
        stdout: String::new(),
        stderr: String::new(),
    }
}

/* ---------------- Java 检测 ---------------- */

fn java_exe_name() -> &'static str {
    if cfg!(windows) {
        "java.exe"
    } else {
        "java"
    }
}

fn detect_java_uncached() -> JavaInfo {
    let candidates = java_candidates();
    if candidates.is_empty() {
        return unavailable("未检测到 Java：请安装 64 位 JRE 8+ 并加入 PATH 或设置 JAVA_HOME");
    }

    let mut fallback: Option<JavaInfo> = None;
    for candidate in &candidates {
        let info = probe_java(candidate);
        if info.available {
            return info;
        }
        let prefer = match &fallback {
            None => true,
            Some(prev) => !prev.reason.contains("32 位") && info.reason.contains("32 位"),
        };
        if prefer {
            fallback = Some(info);
        }
    }
    fallback.unwrap_or_else(|| {
        unavailable("未检测到 64 位 Java：请安装 64 位 JRE 8+ 并加入 PATH 或设置 JAVA_HOME")
    })
}

fn unavailable(reason: &str) -> JavaInfo {
    JavaInfo {
        available: false,
        version: String::new(),
        arch: String::new(),
        path: String::new(),
        source: String::new(),
        reason: reason.to_string(),
    }
}

fn java_candidates() -> Vec<Candidate> {
    let exe_name = java_exe_name();
    let mut list: Vec<Candidate> = Vec::new();
    let mut seen: Vec<String> = Vec::new();

    if let Ok(home) = env::var("JAVA_HOME") {
        let home = home.trim();
        if !home.is_empty() {
            add_candidate(
                &mut list,
                &mut seen,
                Path::new(home).join("bin").join(exe_name),
                "JAVA_HOME",
            );
        }
    }

    if let Some(paths) = env::var_os("PATH") {
        for dir in env::split_paths(&paths) {
            add_candidate(&mut list, &mut seen, dir.join(exe_name), "PATH");
        }
    }

    #[cfg(windows)]
    {
        let roots = [
            "C:\\Program Files\\Java",
            "C:\\Program Files\\Eclipse Adoptium",
            "C:\\Program Files\\AdoptOpenJDK",
            "C:\\Program Files\\Microsoft",
            "C:\\Program Files\\Zulu",
            "C:\\Program Files\\BellSoft",
        ];
        for root in roots {
            let Ok(entries) = fs::read_dir(root) else {
                continue;
            };
            for entry in entries.flatten() {
                let dir = entry.path();
                if dir.is_dir() {
                    add_candidate(
                        &mut list,
                        &mut seen,
                        dir.join("bin").join(exe_name),
                        "COMMON",
                    );
                }
            }
        }
    }

    list
}

fn add_candidate(
    list: &mut Vec<Candidate>,
    seen: &mut Vec<String>,
    path: PathBuf,
    source: &'static str,
) {
    if !path.is_file() {
        return;
    }
    let key = path.to_string_lossy().to_lowercase();
    if seen.iter().any(|item| item == &key) {
        return;
    }
    seen.push(key);
    list.push(Candidate {
        exe: path,
        source,
    });
}

fn probe_java(candidate: &Candidate) -> JavaInfo {
    let mut cmd = Command::new(&candidate.exe);
    cmd.arg("-XshowSettings:properties").arg("-version");

    let output = match run_with_timeout(cmd, DETECT_TIMEOUT) {
        Ok(out) => out,
        Err(err) => {
            return JavaInfo {
                available: false,
                version: String::new(),
                arch: String::new(),
                path: candidate.exe.display().to_string(),
                source: candidate.source.to_string(),
                reason: format!("执行 java 失败：{err}"),
            };
        }
    };
    if output.timed_out {
        return JavaInfo {
            available: false,
            version: String::new(),
            arch: String::new(),
            path: candidate.exe.display().to_string(),
            source: candidate.source.to_string(),
            reason: "检测 Java 超时".to_string(),
        };
    }

    let text = format!("{}\n{}", output.stdout, output.stderr);
    let version = parse_prop(&text, "java.version")
        .or_else(|| parse_version_line(&text))
        .unwrap_or_default();
    let arch_model = parse_prop(&text, "sun.arch.data.model").unwrap_or_default();
    let os_arch = parse_prop(&text, "os.arch").unwrap_or_default();
    let is64 = arch_model == "64" || os_arch.contains("64");

    if !is64 {
        return JavaInfo {
            available: false,
            version,
            arch: if arch_model.is_empty() {
                String::new()
            } else {
                arch_model
            },
            path: candidate.exe.display().to_string(),
            source: candidate.source.to_string(),
            reason: "仅检测到 32 位 Java，需 64 位 JRE 8+".to_string(),
        };
    }

    JavaInfo {
        available: true,
        version,
        arch: "64".to_string(),
        path: candidate.exe.display().to_string(),
        source: candidate.source.to_string(),
        reason: String::new(),
    }
}

fn parse_prop(text: &str, key: &str) -> Option<String> {
    for line in text.lines() {
        let line = line.trim();
        if let Some((name, value)) = line.split_once('=') {
            if name.trim() == key {
                let value = value.trim();
                if !value.is_empty() {
                    return Some(value.to_string());
                }
            }
        }
    }
    None
}

fn parse_version_line(text: &str) -> Option<String> {
    for line in text.lines() {
        if let Some(start) = line.find("version \"") {
            let rest = &line[start + "version \"".len()..];
            if let Some(end) = rest.find('"') {
                return Some(rest[..end].to_string());
            }
        }
    }
    None
}

/* ---------------- 路径解析 ---------------- */

fn dev_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn exe_dir() -> Option<PathBuf> {
    env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
}

fn bridge_candidates(app: &AppHandle) -> Vec<PathBuf> {
    let mut list: Vec<PathBuf> = Vec::new();

    if let Ok(path) = env::var("OFFICEBOX_BRIDGE_JAR") {
        if !path.trim().is_empty() {
            list.push(PathBuf::from(path.trim()));
        }
    }
    if let Ok(res) = app.path().resource_dir() {
        list.push(res.join("java-bridge").join("bridge.jar"));
        list.push(res.join("bridge.jar"));
    }
    if let Some(dir) = exe_dir() {
        list.push(dir.join("java-bridge").join("bridge.jar"));
        list.push(dir.join("bridge.jar"));
    }
    if let Ok(data) = app.path().app_data_dir() {
        list.push(data.join("java-bridge").join("bridge.jar"));
    }
    list.push(dev_root().join("java-bridge").join("bridge.jar"));
    list
}

fn resolve_bridge_jar(app: &AppHandle) -> Option<PathBuf> {
    bridge_candidates(app).into_iter().find(|path| path.is_file())
}

fn hermes_sdk_candidates(app: &AppHandle) -> Vec<PathBuf> {
    let mut list: Vec<PathBuf> = Vec::new();

    if let Ok(path) = env::var("OFFICEBOX_HERMES_SDK") {
        if !path.trim().is_empty() {
            list.push(PathBuf::from(path.trim()));
        }
    }
    if let Ok(data) = app.path().app_data_dir() {
        list.push(data.join("sdk").join("hermes"));
    }
    if let Ok(res) = app.path().resource_dir() {
        list.push(res.join("sdk").join("hermes"));
        list.push(res.join("resources").join("sdk").join("hermes"));
    }
    if let Some(dir) = exe_dir() {
        list.push(dir.join("sdk").join("hermes"));
        list.push(dir.join("resources").join("sdk").join("hermes"));
    }
    list.push(dev_root().join("sdk").join("hermes"));
    list
}

fn resolve_sdk(app: &AppHandle) -> SdkResolution {
    let candidates = hermes_sdk_candidates(app);
    let display: Vec<String> = candidates
        .iter()
        .map(|path| path.display().to_string())
        .collect();

    for dir in &candidates {
        let kind = dir_has_sdk(dir);
        if !kind.is_empty() {
            return SdkResolution {
                found: true,
                dir: dir.clone(),
                kind,
                candidates: display,
            };
        }
    }

    SdkResolution {
        found: false,
        dir: candidates.first().cloned().unwrap_or_default(),
        kind: "",
        candidates: display,
    }
}

/// 目录下有没有可用的 DLL，或 `lib/` 里有 jar（官方 hermes-crypt jar 原样放置也算）
fn dir_has_sdk(dir: &Path) -> &'static str {
    if !dir.is_dir() {
        return "";
    }
    if has_file_with_ext(dir, "dll") {
        return "dll";
    }
    if has_file_with_ext(&dir.join("lib"), "jar") {
        return "jar";
    }
    ""
}

fn has_file_with_ext(dir: &Path, ext: &str) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            if name.to_lowercase().ends_with(&format!(".{ext}")) {
                return true;
            }
        }
    }
    false
}

/* ---------------- 子进程调用 ---------------- */

fn invoke_bridge(
    java: &JavaInfo,
    jar: &Path,
    sdk_dir: &Path,
    action: &str,
    text: &str,
    envelope: &str,
) -> BridgeCall {
    let text_b64 = base64_encode(text.as_bytes());
    let envelope_b64 = base64_encode(envelope.as_bytes());

    let mut cmd = Command::new(&java.path);
    cmd.arg("-Dfile.encoding=UTF-8")
        .arg("-cp")
        .arg(jar)
        .arg(BRIDGE_JAVA_CLASS)
        .arg(action)
        .arg(&text_b64)
        .arg(&envelope_b64)
        .arg(sdk_dir);

    match run_with_timeout(cmd, HERMES_TIMEOUT) {
        Err(err) => BridgeCall::SpawnError(err),
        Ok(out) if out.timed_out => BridgeCall::Timeout,
        Ok(out) => {
            let last_line = out
                .stdout
                .lines()
                .rev()
                .find(|line| !line.trim().is_empty())
                .and_then(|line| serde_json::from_str::<serde_json::Value>(line.trim()).ok());
            BridgeCall::Output {
                code: out.code,
                line: last_line,
                stdout: out.stdout,
                stderr: out.stderr,
            }
        }
    }
}

fn run_with_timeout(mut cmd: Command, timeout: Duration) -> Result<CmdOutput, String> {
    hide_console(&mut cmd);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd.spawn().map_err(|e| format!("启动进程失败：{e}"))?;
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let out_handle = thread::spawn(move || read_pipe(stdout_pipe));
    let err_handle = thread::spawn(move || read_pipe(stderr_pipe));

    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let stdout = out_handle.join().unwrap_or_default();
                let stderr = err_handle.join().unwrap_or_default();
                return Ok(CmdOutput {
                    code: status.code(),
                    stdout: String::from_utf8_lossy(&stdout).into_owned(),
                    stderr: String::from_utf8_lossy(&stderr).into_owned(),
                    timed_out: false,
                });
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Ok(CmdOutput {
                        code: None,
                        stdout: String::new(),
                        stderr: String::new(),
                        timed_out: true,
                    });
                }
                thread::sleep(Duration::from_millis(20));
            }
            Err(err) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("等待进程失败：{err}"));
            }
        }
    }
}

fn read_pipe<R: Read>(pipe: Option<R>) -> Vec<u8> {
    let mut buf = Vec::new();
    if let Some(mut reader) = pipe {
        let _ = reader.read_to_end(&mut buf);
    }
    buf
}

fn hide_console(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

/* ---------------- 小工具 ---------------- */

fn json_str(value: &serde_json::Value, key: &str) -> String {
    value
        .get(key)
        .and_then(|item| item.as_str())
        .unwrap_or("")
        .to_string()
}

fn json_bool(value: &serde_json::Value, key: &str) -> bool {
    value
        .get(key)
        .and_then(|item| item.as_bool())
        .unwrap_or(false)
}

fn non_empty(value: String, fallback: &str) -> String {
    if value.trim().is_empty() {
        fallback.to_string()
    } else {
        value
    }
}

fn code_text(code: Option<i32>) -> String {
    code.map(|value| value.to_string())
        .unwrap_or_else(|| "未知".to_string())
}

fn truncate_tail(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    let count = trimmed.chars().count();
    if count <= max_chars {
        return trimmed.to_string();
    }
    trimmed.chars().skip(count - max_chars).collect()
}

fn tail_suffix(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        String::new()
    } else {
        format!("：{}", truncate_tail(trimmed, max_chars))
    }
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 63) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 63) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn base64_decode(text: &str) -> Option<Vec<u8>> {
    fn value_of(byte: u8) -> Option<u32> {
        match byte {
            b'A'..=b'Z' => Some((byte - b'A') as u32),
            b'a'..=b'z' => Some((byte - b'a' + 26) as u32),
            b'0'..=b'9' => Some((byte - b'0' + 52) as u32),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }

    let bytes: Vec<u8> = text
        .bytes()
        .filter(|byte| !byte.is_ascii_whitespace())
        .collect();
    if bytes.is_empty() {
        return Some(Vec::new());
    }
    if bytes.len() % 4 != 0 {
        return None;
    }

    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    for chunk in bytes.chunks(4) {
        let c0 = value_of(chunk[0])?;
        let c1 = value_of(chunk[1])?;
        let c2 = if chunk[2] == b'=' {
            0
        } else {
            value_of(chunk[2])?
        };
        let c3 = if chunk[3] == b'=' {
            0
        } else {
            value_of(chunk[3])?
        };
        let n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
        out.push(((n >> 16) & 0xff) as u8);
        if chunk[2] != b'=' {
            out.push(((n >> 8) & 0xff) as u8);
        }
        if chunk[3] != b'=' {
            out.push((n & 0xff) as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_round_trip() {
        for sample in ["", "a", "ab", "abc", "OfficeBox 国密 SM4", "{\"ok\":true}"] {
            let encoded = base64_encode(sample.as_bytes());
            let decoded = base64_decode(&encoded).expect("decode ok");
            assert_eq!(String::from_utf8(decoded).unwrap(), sample);
        }
        assert_eq!(base64_encode(b"hello"), "aGVsbG8=");
        assert_eq!(base64_decode("aGVsbG8=").unwrap(), b"hello");
    }
}
