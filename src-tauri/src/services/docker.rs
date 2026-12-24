//! Docker 工具服务：系统服务启停、客户端探测/启动、镜像仓库拉取/推送。
//!
//! 设计要点：
//! - 短查询复用常驻 `PsHost`；启动服务耗时较长，使用独立的临时 `PsHost`，避免阻塞共享队列；
//! - 镜像任务同一时间只允许一个，进度通过 `docker-image-progress` 事件流式推送给前端；
//! - 镜像地址完全由用户输入；仓库地址为域名且选择了站点时，临时把该域名解析到站点 IP，任务结束（含取消/失败）自动还原；
//! - 仓库内不预置任何内网地址，站点列表由前端配置并保存在本机，随任务参数传入 IP。

use crate::error::{AppError, AppResult};
use crate::services::ps::{hide_window, PsHost};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::env;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const EVENT_PROGRESS: &str = "docker-image-progress";

/// Docker 相关系统服务。vmms 是 HvHost/hidserv/vmcompute 的依赖根，排最前；
/// 启动脚本仍会按真实依赖拓扑排序，此处顺序用于展示与默认列表。
const DOCKER_SERVICES: &[(&str, &str, &str)] = &[
    (
        "vmms",
        "Hyper-V Virtual Machine Management",
        "Hyper-V 虚拟机管理（依赖根）",
    ),
    ("HvHost", "Hyper-V Host Service", "Hyper-V 宿主服务"),
    ("hidserv", "Hyper-V Host Info Service", "Hyper-V 主机信息服务"),
    ("vmcompute", "Host Compute Service", "主机计算服务（Docker 依赖）"),
    (
        "com.docker.service",
        "Docker Desktop Service",
        "Docker Desktop 后台服务",
    ),
];

const LIST_SERVICES_SCRIPT: &str = r#"
$names = @($env:NT_SERVICES -split ',')
$out = foreach ($n in $names) {
  $svc = Get-Service -Name $n -ErrorAction SilentlyContinue
  if ($svc) {
    [pscustomobject]@{ name = $svc.Name; displayName = $svc.DisplayName; status = $svc.Status.ToString(); startType = $svc.StartType.ToString() }
  } else {
    [pscustomobject]@{ name = $n; displayName = ''; status = 'Missing'; startType = '' }
  }
}
Write-Output '__JSON__'
ConvertTo-Json -InputObject @($out) -Compress -Depth 3
"#;

const START_SERVICES_SCRIPT: &str = r#"
$names = @($env:NT_SERVICES -split ',')
# 1) 解析列表内服务的真实依赖，做拓扑排序（依赖根先启动）。
#    关键：vmms 是 HvHost / hidserv / vmcompute 的依赖，若按旧顺序（HvHost 先启动），
#    Windows 会因依赖先自动拉起 vmms（冷启动可达数十秒），随后脚本显式启动 vmms 时
#    仍在 StartPending，短轮询等不到 Running。
$dep = @{}
foreach ($n in $names) {
  $svc = Get-Service -Name $n -ErrorAction SilentlyContinue
  if ($svc) {
    $dep[$n] = @($svc.RequiredServices | Where-Object { $_.Name -in $names } | Select-Object -ExpandProperty Name)
  } else {
    $dep[$n] = @()
  }
}
$sorted = @()
$done = @{}
while ($sorted.Count -lt $names.Count) {
  $progress = $false
  foreach ($n in $names) {
    if ($done[$n]) { continue }
    $reqs = @($dep[$n] | Where-Object { -not $done[$_] })
    if ($reqs.Count -eq 0) { $sorted += $n; $done[$n] = $true; $progress = $true }
  }
  if (-not $progress) { break }
}
foreach ($n in $names) { if (-not $done[$n]) { $sorted += $n } }

$results = @()
foreach ($n in $sorted) {
  $svc = Get-Service -Name $n -ErrorAction SilentlyContinue
  if (-not $svc) { $results += "$n:MISSING"; continue }
  if ($svc.Status -eq 'Running') { $results += "$n:RUNNING"; continue }
  # 被禁用的服务无法 Start-Service，先改回手动启动（Docker 相关服务被禁用是常见原因）
  if ($svc.StartType -eq 'Disabled') {
    try {
      Set-Service -Name $n -StartupType Manual -ErrorAction Stop
      $results += "$n:ENABLED"
    } catch {
      $results += "$n:FAIL:启用被禁用的服务失败 - " + $_.Exception.Message
      continue
    }
  }
  try {
    Start-Service -Name $n -ErrorAction Stop
    # 轮询等待真正进入 Running（最多 25 秒；Hyper-V 相关服务冷启动较慢）
    $started = $false
    for ($i = 0; $i -lt 25; $i++) {
      Start-Sleep -Seconds 1
      $s = Get-Service -Name $n -ErrorAction SilentlyContinue
      if ($s -and $s.Status -eq 'Running') { $started = $true; break }
    }
    if ($started) { $results += "$n:STARTED" } else { $results += "$n:STARTING" }
  } catch {
    $results += "$n:FAIL:" + $_.Exception.Message
  }
}
Write-Output $results
"#;

/* ---------------- 数据结构 ---------------- */

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceInfo {
    pub name: String,
    pub display_name: String,
    pub status: String,
    pub start_type: String,
    pub desc: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceStartResult {
    pub name: String,
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartClientResult {
    pub started: bool,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientStatus {
    pub running: bool,
    pub configured: bool,
    pub exe: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostsInfo {
    pub domain: String,
    pub ip: String,
    pub file: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyHostsResult {
    pub ip: String,
    pub pinned: usize,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RegistryChoice {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub ip: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageTaskInput {
    #[serde(default)]
    pub action: String,
    #[serde(default)]
    pub image: String,
    #[serde(default)]
    pub registry: Option<RegistryChoice>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageRunResult {
    pub ok: bool,
    pub cancelled: bool,
    pub error: String,
    pub code: i32,
    pub target: String,
    pub task_id: String,
    pub restore_error: String,
}

/* ---------------- 任务运行时（取消/子进程句柄/CLI 缓存） ---------------- */

struct ActiveTask {
    id: String,
    cancel: Arc<AtomicBool>,
    child: Arc<Mutex<Option<Child>>>,
}

#[derive(Default)]
pub struct DockerRuntime {
    cli_cache: Mutex<Option<String>>,
    current: Mutex<Option<ActiveTask>>,
}

impl DockerRuntime {
    pub fn new() -> Self {
        Self::default()
    }
}

struct TaskReset<'a> {
    runtime: &'a DockerRuntime,
    id: String,
}

impl Drop for TaskReset<'_> {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.runtime.current.lock() {
            if guard.as_ref().map(|t| t.id == self.id).unwrap_or(false) {
                *guard = None;
            }
        }
    }
}

/* ---------------- 小工具 ---------------- */

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn trim_bom(text: &str) -> &str {
    text.trim_start_matches('\u{feff}')
}

fn extract_json(output: &str) -> Option<Value> {
    let text = trim_bom(output);
    let mut lines = text.lines();
    while let Some(line) = lines.next() {
        if line.trim() == "__JSON__" {
            let rest: Vec<&str> = lines.collect();
            let payload = rest.join("\n");
            let payload = payload.trim();
            if payload.is_empty() {
                return None;
            }
            return serde_json::from_str::<Value>(payload).ok();
        }
    }
    None
}

fn as_string(value: &Value, key: &str) -> String {
    match value.get(key) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

/* ---------------- 服务 ---------------- */

fn services_csv() -> String {
    DOCKER_SERVICES
        .iter()
        .map(|(name, _, _)| *name)
        .collect::<Vec<_>>()
        .join(",")
}

fn service_meta(name: &str) -> Option<(&'static str, &'static str)> {
    DOCKER_SERVICES
        .iter()
        .find(|(n, _, _)| *n == name)
        .map(|(_, label, desc)| (*label, *desc))
}

pub fn list_services(ps: &PsHost) -> AppResult<Vec<ServiceInfo>> {
    let csv = services_csv();
    let output = ps.run(
        LIST_SERVICES_SCRIPT,
        &[("NT_SERVICES", &csv)],
        Duration::from_secs(20),
    )?;

    let value = extract_json(&output).unwrap_or(Value::Null);
    let mut parsed: Vec<Value> = if value.is_array() {
        value.as_array().cloned().unwrap_or_default()
    } else if value.is_object() {
        vec![value]
    } else {
        Vec::new()
    };

    let mut out = Vec::new();
    for (name, label, desc) in DOCKER_SERVICES {
        let item = parsed
            .iter()
            .position(|v| as_string(v, "name").eq_ignore_ascii_case(name))
            .map(|idx| parsed.remove(idx));
        let (display_name, status, start_type) = match item {
            Some(v) => {
                let display = as_string(&v, "displayName");
                (
                    if display.is_empty() {
                        label.to_string()
                    } else {
                        display
                    },
                    {
                        let s = as_string(&v, "status");
                        if s.is_empty() {
                            "Missing".to_string()
                        } else {
                            s
                        }
                    },
                    as_string(&v, "startType"),
                )
            }
            None => (label.to_string(), "Missing".to_string(), String::new()),
        };
        out.push(ServiceInfo {
            name: name.to_string(),
            display_name,
            status,
            start_type,
            desc: desc.to_string(),
        });
    }
    Ok(out)
}

pub fn start_services(names: Option<Vec<String>>) -> AppResult<Vec<ServiceStartResult>> {
    let list: Vec<String> = match names {
        Some(items) if !items.is_empty() => items
            .into_iter()
            .filter_map(|n| service_meta(n.trim()).map(|_| n.trim().to_string()))
            .collect(),
        _ => DOCKER_SERVICES
            .iter()
            .map(|(name, _, _)| name.to_string())
            .collect(),
    };
    if list.is_empty() {
        return Err(AppError::invalid("未指定有效的服务名"));
    }
    let csv = list.join(",");

    // 单独起一个 PowerShell 宿主，避免长时间等待阻塞共享宿主上的网卡/连通性查询
    let host = PsHost::new();
    let output = host.run(
        START_SERVICES_SCRIPT,
        &[("NT_SERVICES", &csv)],
        Duration::from_secs(180),
    )?;

    let mut results = Vec::new();
    for line in output.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let mut parts = line.splitn(3, ':');
        let Some(name) = parts.next() else { continue };
        let state = parts.next().unwrap_or("FAIL").trim().to_string();
        let message = parts.next().map(|s| s.trim().to_string()).unwrap_or_default();
        results.push(ServiceStartResult {
            name: name.trim().to_string(),
            state: if state.is_empty() {
                "FAIL".to_string()
            } else {
                state
            },
            message: if message.is_empty() { None } else { Some(message) },
        });
    }
    Ok(results)
}

/* ---------------- 客户端 ---------------- */

pub fn probe_client_path() -> String {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(local) = env::var("LOCALAPPDATA") {
        candidates.push(
            Path::new(&local)
                .join("Docker")
                .join("Docker Desktop.exe"),
        );
    }
    candidates.push(PathBuf::from(
        r"C:\Program Files\Docker\Docker\Docker Desktop.exe",
    ));
    candidates.push(PathBuf::from(
        r"C:\Program Files\Docker\Docker\resources\bin\docker.exe",
    ));
    candidates
        .into_iter()
        .find(|p| p.exists())
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default()
}

pub fn start_client(client_path: &str) -> AppResult<StartClientResult> {
    let path = client_path.trim();
    if path.is_empty() {
        return Err(AppError::invalid("未配置 Docker 客户端路径"));
    }
    if !Path::new(path).exists() {
        return Err(AppError::invalid(format!("客户端文件不存在：{path}")));
    }
    Command::new(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| AppError::internal(format!("启动 Docker 客户端失败：{e}")))?;
    Ok(StartClientResult {
        started: true,
        path: path.to_string(),
    })
}

pub fn is_client_running(client_path: &str) -> AppResult<ClientStatus> {
    let path = client_path.trim();
    let exe = if path.is_empty() {
        String::new()
    } else {
        Path::new(path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    };
    if exe.is_empty() {
        return Ok(ClientStatus {
            running: false,
            configured: false,
            exe,
        });
    }

    let filter = format!("imagename eq {exe}");
    let mut cmd = Command::new("tasklist");
    cmd.args(["/fi", filter.as_str(), "/nh"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped());
    hide_window(&mut cmd);

    let running = match cmd.output() {
        Ok(output) => {
            let text = String::from_utf8_lossy(&output.stdout).to_lowercase();
            let exe_lower = exe.to_lowercase();
            text.lines()
                .any(|line| line.contains(&exe_lower) && line.chars().any(|c| c.is_ascii_digit()))
        }
        Err(_) => false,
    };
    Ok(ClientStatus {
        running,
        configured: true,
        exe,
    })
}

/* ---------------- 镜像地址解析 ---------------- */

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HostKind {
    Ip,
    Domain,
}

#[derive(Debug, Clone)]
struct ImageRef {
    raw: String,
    host: String,
    repo: String,
    host_kind: HostKind,
}

fn is_ipv4(value: &str) -> bool {
    let parts: Vec<&str> = value.split('.').collect();
    if parts.len() != 4 {
        return false;
    }
    parts.iter().all(|part| {
        !part.is_empty()
            && part.len() <= 3
            && part.chars().all(|c| c.is_ascii_digit())
            && part.parse::<u32>().map(|n| n <= 255).unwrap_or(false)
    })
}

fn host_like(segment: &str) -> bool {
    if segment == "localhost" {
        return true;
    }
    if segment.contains('.') {
        return true;
    }
    if let Some((_, port)) = segment.rsplit_once(':') {
        return !port.is_empty() && port.chars().all(|c| c.is_ascii_digit());
    }
    false
}

fn is_valid_host_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 253 {
        return false;
    }
    if name.starts_with('-') || name.ends_with('-') || name.contains("..") {
        return false;
    }
    name.chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.'))
}

fn validate_repo(repo: &str) -> bool {
    if repo.is_empty() || repo.contains("..") || repo.ends_with('/') {
        return false;
    }
    let first = repo.chars().next().unwrap_or(' ');
    if !first.is_ascii_alphanumeric() {
        return false;
    }
    let (name, tag) = match repo.split_once(':') {
        Some((n, t)) => (n, Some(t)),
        None => (repo, None),
    };
    if name.is_empty() {
        return false;
    }
    let name_ok = name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/'));
    if !name_ok {
        return false;
    }
    if let Some(tag) = tag {
        if tag.is_empty()
            || !tag
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        {
            return false;
        }
    }
    true
}

fn parse_image_ref(raw_input: &str) -> AppResult<ImageRef> {
    let s = raw_input.trim();
    if s.is_empty() {
        return Err(AppError::invalid("请填写镜像地址"));
    }
    if s.chars().any(|c| c.is_whitespace()) {
        return Err(AppError::invalid("镜像地址不能包含空格"));
    }
    let lowered = s.to_ascii_lowercase();
    let stripped = if lowered.starts_with("http://") {
        &s[7..]
    } else if lowered.starts_with("https://") {
        &s[8..]
    } else {
        s
    };
    let stripped = stripped.trim_start_matches('/');
    if stripped.ends_with('/') {
        return Err(AppError::invalid("镜像名不完整：末尾不能是 /（如 nginx:1.1.1）"));
    }
    let cleaned = stripped.trim_end_matches('/');
    if cleaned.is_empty() {
        return Err(AppError::invalid("请填写镜像地址"));
    }

    let (host, repo) = match cleaned.split_once('/') {
        Some((first, rest)) if !rest.is_empty() && host_like(first) => {
            (first.to_string(), rest.to_string())
        }
        _ => {
            return Err(AppError::invalid(
                "请填写完整镜像地址（包含仓库地址，如 registry.example.com/ns/nginx:1.1.1）",
            ))
        }
    };
    if repo.is_empty() {
        return Err(AppError::invalid("请填写镜像名（如 ns/nginx:1.1.1）"));
    }
    if !validate_repo(&repo) {
        return Err(AppError::invalid(format!("镜像地址不合法：{repo}")));
    }

    let host_name = host.split(':').next().unwrap_or("");
    if !is_valid_host_name(host_name) {
        return Err(AppError::invalid(format!("仓库地址不合法：{host}")));
    }
    let host_kind = if is_ipv4(host_name) {
        HostKind::Ip
    } else {
        HostKind::Domain
    };

    Ok(ImageRef {
        raw: cleaned.to_string(),
        host,
        repo,
        host_kind,
    })
}

/* ---------------- Hosts 映射（与网络切换的区段互不干扰） ---------------- */

const HOSTS_BEGIN: &str = "# ===== OfficeBox Docker Registry Begin =====";
const HOSTS_END: &str = "# ===== OfficeBox Docker Registry End =====";
const HOSTS_PINNED: &str = "#OB-DOCKER# ";
const MAX_HOSTS_BACKUPS: usize = 5;

fn hosts_path() -> PathBuf {
    let root = env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
    PathBuf::from(root)
        .join("System32")
        .join("drivers")
        .join("etc")
        .join("hosts")
}

fn read_hosts_text() -> AppResult<String> {
    match fs::read_to_string(hosts_path()) {
        Ok(text) => Ok(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(AppError::new(
            "HOSTS_READ",
            format!("读取 hosts 失败：{e}"),
        )),
    }
}

fn strip_hosts_block(text: &str) -> String {
    let (Some(begin), Some(end)) = (text.find(HOSTS_BEGIN), text.find(HOSTS_END)) else {
        return text.to_string();
    };
    if end < begin {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    out.push_str(&text[..begin]);
    let mut rest = &text[end + HOSTS_END.len()..];
    if let Some(r) = rest.strip_prefix("\r\n") {
        rest = r;
    } else if let Some(r) = rest.strip_prefix('\n') {
        rest = r;
    }
    out.push_str(rest);
    out
}

fn unpin_hosts_lines(text: &str) -> String {
    text.split('\n')
        .map(|raw| {
            let line = raw.strip_suffix('\r').unwrap_or(raw);
            if let Some(rest) = line.strip_prefix(HOSTS_PINNED) {
                rest.to_string()
            } else {
                line.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("\r\n")
}

fn line_mentions_domain(line: &str, domain: &str) -> bool {
    line.split_whitespace()
        .any(|token| token.eq_ignore_ascii_case(domain))
}

fn trim_hosts_backups(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<String> = entries
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("hosts-docker-") && name.ends_with(".bak") {
                Some(name)
            } else {
                None
            }
        })
        .collect();
    files.sort();
    if files.len() > MAX_HOSTS_BACKUPS {
        for name in files.iter().take(files.len() - MAX_HOSTS_BACKUPS) {
            let _ = fs::remove_file(dir.join(name));
        }
    }
}

fn write_hosts_text(backup_dir: &Path, text: &str) -> AppResult<()> {
    let path = hosts_path();
    // 备份失败不阻塞主流程
    let _ = fs::create_dir_all(backup_dir);
    let original = read_hosts_text().unwrap_or_default();
    let backup = backup_dir.join(format!("hosts-docker-{}.bak", now_millis()));
    if fs::write(&backup, original.as_bytes()).is_ok() {
        trim_hosts_backups(backup_dir);
    }

    // hosts 常带只读属性，先清掉
    if let Ok(meta) = fs::metadata(&path) {
        let mut perms = meta.permissions();
        if perms.readonly() {
            perms.set_readonly(false);
            let _ = fs::set_permissions(&path, perms);
        }
    }
    fs::write(&path, text.as_bytes()).map_err(|e| {
        AppError::new(
            "HOSTS_WRITE",
            format!("写入 hosts 失败：{e}（该操作需要管理员权限）"),
        )
    })
}

fn flush_dns() {
    let mut cmd = Command::new("ipconfig");
    cmd.arg("/flushdns")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    hide_window(&mut cmd);
    let _ = cmd.spawn();
}

/// 临时把指定域名解析到站点 IP：写入托管区段，并临时注释既有映射（结束后还原）。
pub fn apply_hosts_mapping(
    backup_dir: &Path,
    lock: &Mutex<()>,
    domain: &str,
    ip: &str,
) -> AppResult<ApplyHostsResult> {
    let target = ip.trim();
    if !is_ipv4(target) {
        return Err(AppError::invalid(format!("站点 IP 不合法：{target}")));
    }
    let domain = domain.trim();
    if is_ipv4(domain) || !is_valid_host_name(domain) {
        return Err(AppError::invalid(format!("域名不合法：{domain}")));
    }
    let _guard = lock.lock().map_err(|_| AppError::internal("Hosts 锁异常"))?;

    let mut text = unpin_hosts_lines(&strip_hosts_block(&read_hosts_text()?));
    let mut pinned = 0usize;
    let mut lines: Vec<String> = Vec::new();
    for raw in text.split('\n') {
        let line = raw.strip_suffix('\r').unwrap_or(raw).to_string();
        let trimmed = line.trim_start();
        if trimmed.is_empty() || trimmed.starts_with('#') || !line_mentions_domain(&line, domain) {
            lines.push(line);
            continue;
        }
        pinned += 1;
        lines.push(format!("{HOSTS_PINNED}{line}"));
    }
    text = lines.join("\r\n");

    let block = format!("{HOSTS_BEGIN}\r\n{target}\t{domain}\r\n{HOSTS_END}\r\n");
    let rest = text.strip_prefix("\r\n").or_else(|| text.strip_prefix('\n')).unwrap_or(&text);
    write_hosts_text(backup_dir, &format!("{block}{rest}"))?;
    flush_dns();
    Ok(ApplyHostsResult {
        ip: target.to_string(),
        pinned,
    })
}

/// 清除托管区段并还原被注释的映射（幂等；无变化时不写盘）。
pub fn clear_hosts_mapping(backup_dir: &Path, lock: &Mutex<()>) -> AppResult<bool> {
    let _guard = lock.lock().map_err(|_| AppError::internal("Hosts 锁异常"))?;
    let before = read_hosts_text()?;
    let after = unpin_hosts_lines(&strip_hosts_block(&before));
    if after == before {
        return Ok(false);
    }
    write_hosts_text(backup_dir, &after)?;
    flush_dns();
    Ok(true)
}

pub fn hosts_mapping() -> HostsInfo {
    let file = hosts_path().to_string_lossy().into_owned();
    match read_hosts_text() {
        Ok(text) => {
            let mut ip = String::new();
            let mut domain = String::new();
            if let (Some(begin), Some(end)) = (text.find(HOSTS_BEGIN), text.find(HOSTS_END)) {
                if end > begin + HOSTS_BEGIN.len() {
                    let body = &text[begin + HOSTS_BEGIN.len()..end];
                    for line in body.lines() {
                        let mut parts = line.split_whitespace();
                        if let (Some(candidate), Some(host)) = (parts.next(), parts.next()) {
                            if is_ipv4(candidate) && is_valid_host_name(host) {
                                ip = candidate.to_string();
                                domain = host.to_string();
                                break;
                            }
                        }
                    }
                }
            }
            HostsInfo {
                domain,
                ip,
                file,
                error: None,
            }
        }
        Err(err) => HostsInfo {
            domain: String::new(),
            ip: String::new(),
            file,
            error: Some(err.message().to_string()),
        },
    }
}

fn resolve_domain(ps: &PsHost, domain: &str) -> String {
    if !is_valid_host_name(domain) {
        return String::new();
    }
    let script = format!(
        "try {{ [System.Net.Dns]::GetHostAddresses('{domain}') | ForEach-Object {{ $_.IPAddressToString }} }} catch {{ }}"
    );
    match ps.run(&script, &[], Duration::from_secs(8)) {
        Ok(out) => out
            .lines()
            .map(|s| s.trim())
            .find(|s| !s.is_empty())
            .unwrap_or("")
            .to_string(),
        Err(_) => String::new(),
    }
}

/* ---------------- Docker CLI ---------------- */

fn cli_works(cmd: &str) -> bool {
    let mut command = Command::new(cmd);
    command
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    hide_window(&mut command);
    command.status().map(|s| s.success()).unwrap_or(false)
}

fn resolve_docker_cli(runtime: &DockerRuntime) -> AppResult<String> {
    if let Ok(guard) = runtime.cli_cache.lock() {
        if let Some(cli) = guard.as_ref() {
            return Ok(cli.clone());
        }
    }
    if cli_works("docker") {
        if let Ok(mut guard) = runtime.cli_cache.lock() {
            *guard = Some("docker".to_string());
        }
        return Ok("docker".to_string());
    }
    let mut candidates: Vec<String> = Vec::new();
    if let Ok(local) = env::var("LOCALAPPDATA") {
        candidates.push(
            Path::new(&local)
                .join("Docker")
                .join("Docker")
                .join("resources")
                .join("bin")
                .join("docker.exe")
                .to_string_lossy()
                .into_owned(),
        );
    }
    if let Ok(pf) = env::var("ProgramFiles") {
        candidates.push(
            Path::new(&pf)
                .join("Docker")
                .join("Docker")
                .join("resources")
                .join("bin")
                .join("docker.exe")
                .to_string_lossy()
                .into_owned(),
        );
    }
    candidates.push(r"C:\Program Files\Docker\Docker\resources\bin\docker.exe".to_string());
    candidates.push(r"C:\ProgramData\DockerDesktop\cli-bin\docker.exe".to_string());

    for path in candidates {
        if Path::new(&path).exists() && cli_works(&path) {
            if let Ok(mut guard) = runtime.cli_cache.lock() {
                *guard = Some(path.clone());
            }
            return Ok(path);
        }
    }
    Err(AppError::new(
        "DOCKER_CLI_MISSING",
        "未找到 docker 命令：请先安装 / 启动 Docker Desktop，或把 docker.exe 加入 PATH",
    ))
}

/* ---------------- 进度事件 ---------------- */

fn emit_progress(app: &AppHandle, payload: Value) {
    let _ = app.emit(EVENT_PROGRESS, payload);
}

fn emit_line(app: &AppHandle, line: impl Into<String>) {
    emit_progress(app, json!({ "type": "line", "line": line.into() }));
}

fn emit_stage(app: &AppHandle, stage: &str, label: &str) {
    emit_progress(
        app,
        json!({ "type": "stage", "stage": stage, "label": label }),
    );
}

fn emit_done(
    app: &AppHandle,
    ok: bool,
    cancelled: bool,
    message: &str,
    code: i32,
    restore_error: &str,
) {
    emit_progress(
        app,
        json!({
            "type": "done",
            "ok": ok,
            "cancelled": cancelled,
            "message": message,
            "code": code,
            "restoreError": restore_error
        }),
    );
}

/* ---------------- 镜像任务 ---------------- */

fn layer_progress(line: &str) -> Option<String> {
    // 形如 `a1b2c3d4e5f6: Downloading [==>  ] 1.2MB/5MB`
    let trimmed = line.trim_start();
    let bytes = trimmed.as_bytes();
    let mut idx = 0;
    while idx < bytes.len() && bytes[idx].is_ascii_hexdigit() {
        idx += 1;
    }
    if idx < 4 || idx >= bytes.len() || bytes[idx] != b':' {
        return None;
    }
    let layer = trimmed[..idx].to_string();
    let rest = trimmed[idx + 1..].trim_start().to_ascii_lowercase();
    const STATUSES: &[&str] = &[
        "downloading",
        "extracting",
        "pulling",
        "pushing",
        "pushed",
        "waiting",
        "verifying",
        "already exists",
        "layer already exists",
        "mounted from",
        "preparing",
        "retrying",
        "download complete",
    ];
    if STATUSES.iter().any(|st| {
        rest.as_str() == *st
            || rest.starts_with(format!("{st} ").as_str())
            || rest.starts_with(format!("{st}[").as_str())
    }) {
        Some(layer)
    } else {
        None
    }
}

struct StepOutput {
    code: i32,
    lines: Vec<String>,
}

fn run_docker_step(
    app: &AppHandle,
    cli: &str,
    args: &[String],
    cancel: &AtomicBool,
    child_slot: &Mutex<Option<Child>>,
) -> AppResult<StepOutput> {
    let mut command = Command::new(cli);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_window(&mut command);

    let mut child = command
        .spawn()
        .map_err(|e| AppError::internal(format!("启动 docker 失败：{e}")))?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    if let Ok(mut slot) = child_slot.lock() {
        *slot = Some(child);
    }

    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    let spawn_reader = |pipe: Option<Box<dyn Read + Send>>,
                        tx: mpsc::Sender<Vec<u8>>| {
        thread::spawn(move || {
            let Some(mut pipe) = pipe else { return };
            let mut buf = [0u8; 4096];
            loop {
                match pipe.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if tx.send(buf[..n].to_vec()).is_err() {
                            break;
                        }
                    }
                }
            }
        });
    };
    spawn_reader(
        stdout.map(|s| Box::new(s) as Box<dyn Read + Send>),
        tx.clone(),
    );
    spawn_reader(
        stderr.map(|s| Box::new(s) as Box<dyn Read + Send>),
        tx.clone(),
    );
    drop(tx);

    let mut lines: Vec<String> = Vec::new();
    let mut pending: Vec<(String, bool)> = Vec::new();
    let mut last_layer = String::new();
    let mut buf: Vec<u8> = Vec::new();
    let mut last_flush = Instant::now();

    let flush_pending = |app: &AppHandle, pending: &mut Vec<(String, bool)>| {
        if pending.is_empty() {
            return;
        }
        let batch = std::mem::take(pending);
        let items: Vec<Value> = batch
            .into_iter()
            .map(|(line, replace)| json!({ "line": line, "replace": replace }))
            .collect();
        emit_progress(app, json!({ "type": "lines", "lines": items }));
    };

    let handle_line = |raw: &str,
                           lines: &mut Vec<String>,
                           pending: &mut Vec<(String, bool)>,
                           last_layer: &mut String| {
        let text = raw.trim_end().to_string();
        if text.trim().is_empty() {
            return;
        }
        let layer = layer_progress(&text);
        let replace = match layer.as_ref() {
            Some(current) => current.as_str() == last_layer.as_str(),
            None => false,
        };
        match layer {
            Some(current) => *last_layer = current,
            None => last_layer.clear(),
        }
        if replace && !lines.is_empty() {
            if let Some(last) = lines.last_mut() {
                *last = text.clone();
            }
        } else {
            lines.push(text.clone());
            if lines.len() > 4000 {
                let cut = lines.len() - 4000;
                lines.drain(..cut);
            }
        }
        if replace {
            if let Some(prev) = pending.last_mut() {
                if prev.1 {
                    prev.0 = text;
                    return;
                }
            }
        }
        pending.push((text, replace));
    };

    loop {
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(chunk) => {
                buf.extend_from_slice(&chunk);
                let mut start = 0usize;
                for (i, b) in buf.iter().enumerate() {
                    if *b == b'\r' || *b == b'\n' {
                        if i > start {
                            let seg = String::from_utf8_lossy(&buf[start..i]).into_owned();
                            handle_line(&seg, &mut lines, &mut pending, &mut last_layer);
                        }
                        start = i + 1;
                    }
                }
                if start > 0 {
                    buf.drain(..start);
                }
                if last_flush.elapsed() >= Duration::from_millis(100) {
                    flush_pending(app, &mut pending);
                    last_flush = Instant::now();
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                flush_pending(app, &mut pending);
                last_flush = Instant::now();
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    if !buf.is_empty() {
        let tail = String::from_utf8_lossy(&buf).into_owned();
        handle_line(&tail, &mut lines, &mut pending, &mut last_layer);
    }
    flush_pending(app, &mut pending);

    // 等待进程退出；取消时子进程已被 kill
    let mut code = -1i32;
    loop {
        let mut finished = false;
        if let Ok(mut slot) = child_slot.lock() {
            if let Some(child) = slot.as_mut() {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        code = status.code().unwrap_or(-1);
                        finished = true;
                    }
                    Ok(None) => {}
                    Err(_) => {
                        finished = true;
                    }
                }
            } else {
                finished = true;
            }
            if finished {
                *slot = None;
            }
        }
        if finished {
            break;
        }
        if cancel.load(Ordering::SeqCst) {
            if let Ok(mut slot) = child_slot.lock() {
                if let Some(child) = slot.as_mut() {
                    let _ = child.kill();
                }
            }
        }
        thread::sleep(Duration::from_millis(50));
    }

    Ok(StepOutput { code, lines })
}

fn build_failure(
    app: &AppHandle,
    task_id: &str,
    target: &str,
    message: &str,
    code: i32,
    restore_error: &str,
) -> ImageRunResult {
    emit_done(app, false, false, message, code, restore_error);
    ImageRunResult {
        ok: false,
        cancelled: false,
        error: message.to_string(),
        code,
        target: target.to_string(),
        task_id: task_id.to_string(),
        restore_error: restore_error.to_string(),
    }
}

pub fn cancel_image_task(runtime: &DockerRuntime) -> bool {
    let Ok(guard) = runtime.current.lock() else {
        return false;
    };
    let Some(task) = guard.as_ref() else {
        return false;
    };
    task.cancel.store(true, Ordering::SeqCst);
    if let Ok(mut slot) = task.child.lock() {
        if let Some(child) = slot.as_mut() {
            let _ = child.kill();
        }
    }
    true
}

pub fn run_image_task(
    app: &AppHandle,
    ps: &PsHost,
    runtime: &DockerRuntime,
    backup_dir: &Path,
    hosts_lock: &Mutex<()>,
    input: ImageTaskInput,
) -> ImageRunResult {
    let action = if input.action == "push" { "push" } else { "pull" };
    let target_placeholder = "";
    let task_id = format!("img{}", now_millis());

    let parsed = match parse_image_ref(&input.image) {
        Ok(r) => r,
        Err(err) => {
            return build_failure(app, &task_id, target_placeholder, err.message(), -1, "");
        }
    };

    let domain = parsed.host.split(':').next().unwrap_or("").to_string();
    let target = format!("{}/{}", parsed.host, parsed.repo);
    let registry = input.registry.clone();
    if matches!(parsed.host_kind, HostKind::Domain) {
        if let Some(reg) = registry.as_ref() {
            let ip = reg.ip.trim();
            if !is_ipv4(ip) {
                return build_failure(
                    app,
                    &task_id,
                    &target,
                    "所选站点 IP 未配置或格式不正确",
                    -1,
                    "",
                );
            }
        }
    }
    let registry_ip = registry
        .as_ref()
        .map(|r| r.ip.trim().to_string())
        .filter(|ip| is_ipv4(ip));
    let need_hosts = matches!(parsed.host_kind, HostKind::Domain) && registry_ip.is_some();
    let local_ref = parsed.raw.clone();

    // 占位，防止并发任务
    let cancel_flag = Arc::new(AtomicBool::new(false));
    let child_slot: Arc<Mutex<Option<Child>>> = Arc::new(Mutex::new(None));
    {
        let Ok(mut guard) = runtime.current.lock() else {
            return build_failure(app, &task_id, &target, "任务锁异常", -1, "");
        };
        if guard.is_some() {
            return build_failure(
                app,
                &task_id,
                &target,
                "已有镜像任务在执行，请先等待完成或点击取消",
                -1,
                "",
            );
        }
        *guard = Some(ActiveTask {
            id: task_id.clone(),
            cancel: cancel_flag.clone(),
            child: child_slot.clone(),
        });
    }
    let _reset = TaskReset {
        runtime,
        id: task_id.clone(),
    };

    let cli = match resolve_docker_cli(runtime) {
        Ok(cli) => cli,
        Err(err) => {
            return build_failure(app, &task_id, &target, err.message(), -1, "");
        }
    };

    emit_progress(
        app,
        json!({
            "type": "start",
            "taskId": task_id.clone(),
            "action": action,
            "target": target.clone(),
            "localRef": if action == "push" { local_ref.clone() } else { String::new() },
            "registry": registry
                .as_ref()
                .map(|r| if r.label.trim().is_empty() { r.ip.clone() } else { format!("{}（{}）", r.label.trim(), r.ip.trim()) })
                .unwrap_or_else(|| "按输入地址直连".to_string()),
            "address": registry.as_ref().map(|r| r.ip.trim().to_string()).unwrap_or_default(),
            "hosts": match parsed.host_kind {
                HostKind::Domain if need_hosts => {
                    format!("{domain} → {}", registry_ip.clone().unwrap_or_default())
                }
                HostKind::Domain => format!("不改（未选择站点，按 DNS 解析 {domain}）"),
                HostKind::Ip => format!("不改（输入为 IP {}，直连）", parsed.host),
            },
            "cli": if cli == "docker" { "docker（PATH）".to_string() } else { cli.clone() }
        }),
    );

    let mut hosts_applied = false;
    let mut restore_error = String::new();

    // 统一收尾：恢复 hosts → 上报 done
    let cleanup_hosts = |hosts_applied: bool,
                         restore_error: &mut String,
                         app: &AppHandle| {
        if !hosts_applied {
            return;
        }
        match clear_hosts_mapping(backup_dir, hosts_lock) {
            Ok(_) => emit_line(app, format!("↩ hosts 已恢复（{domain} 还原为原配置）")),
            Err(err) => {
                *restore_error = err.message().to_string();
                emit_line(app, format!("⚠ 恢复 hosts 失败：{}", err.message()));
            }
        }
    };

    // 1) hosts
    if !need_hosts {
        emit_stage(app, "hosts", "跳过 hosts 映射");
        match parsed.host_kind {
            HostKind::Ip => emit_line(app, format!("   目标为 IP {}，直接连接，未修改 hosts", parsed.host)),
            HostKind::Domain => emit_line(
                app,
                format!(
                    "   未选择站点，未修改 hosts，将通过系统 DNS 解析 {domain}（需确保可解析到目标仓库）"
                ),
            ),
        }
    } else {
        let reg_ip = registry_ip.clone().unwrap_or_default();
        emit_stage(
            app,
            "hosts",
            &format!("写入 hosts 映射 {domain} → {reg_ip}"),
        );
        match apply_hosts_mapping(backup_dir, hosts_lock, &domain, &reg_ip) {
            Ok(applied) => {
                hosts_applied = true;
                if applied.pinned > 0 {
                    emit_line(
                        app,
                        format!(
                            "   hosts 里原有的 {} 条 {domain} 映射已临时注释，结束自动还原",
                            applied.pinned
                        ),
                    );
                }
                let resolved = resolve_domain(ps, &domain);
                emit_line(
                    app,
                    format!(
                        "   {domain} 当前解析：{}{}",
                        if resolved.is_empty() { "未取到" } else { resolved.as_str() },
                        if !resolved.is_empty() && resolved != reg_ip {
                            format!("（⚠ 与目标 {reg_ip} 不一致）")
                        } else {
                            String::new()
                        }
                    ),
                );
            }
            Err(err) => {
                let msg = err.message().to_string();
                let resolved = resolve_domain(ps, &domain);
                if !resolved.is_empty() && resolved == reg_ip {
                    emit_line(app, format!("⚠ {msg}"));
                    emit_line(
                        app,
                        format!("   但 {domain} 已解析到 {reg_ip}，继续执行"),
                    );
                } else {
                    return build_failure(app, &task_id, &target, &msg, -1, "");
                }
            }
        }
    }

    // 2) docker 命令
    let mut steps: Vec<(String, Vec<String>, String)> = Vec::new();
    if action == "push" && local_ref != target {
        steps.push((
            "tag".to_string(),
            vec!["tag".to_string(), local_ref.clone(), target.clone()],
            format!("标记镜像 {local_ref} → {target}"),
        ));
    }
    if action == "push" {
        steps.push((
            "push".to_string(),
            vec!["push".to_string(), target.clone()],
            format!("推送 {target}"),
        ));
    } else {
        steps.push((
            "pull".to_string(),
            vec!["pull".to_string(), target.clone()],
            format!("拉取 {target}"),
        ));
    }

    for (stage, args, label) in &steps {
        emit_stage(app, stage, label);
        let step_result = run_docker_step(app, &cli, args, &cancel_flag, child_slot.as_ref());
        match step_result {
            Ok(output) => {
                if output.code != 0 {
                    let cancelled = cancel_flag.load(Ordering::SeqCst);
                    let last_err = output
                        .lines
                        .iter()
                        .rev()
                        .find(|line| {
                            let lower = line.to_lowercase();
                            ["error", "denied", "not found", "unauthorized", "refused", "timeout"]
                                .iter()
                                .any(|kw| lower.contains(*kw))
                        })
                        .cloned();
                    let mut msg = if cancelled {
                        "已取消".to_string()
                    } else {
                        last_err.unwrap_or_else(|| format!("docker {} 退出码 {}", args[0], output.code))
                    };
                    if !cancelled {
                        let lower = msg.to_lowercase();
                        if ["no such host", "dial tcp", "lookup "]
                            .iter()
                            .any(|kw| lower.contains(*kw))
                        {
                            msg.push_str(if need_hosts {
                                "（域名解析未生效：Docker 守护进程可能运行在虚拟机/WSL 中，不读 Windows hosts，需在其中同样配置映射）"
                            } else {
                                "（目标仓库地址解析失败：请确认该地址可访问）"
                            });
                        }
                    }
                    cleanup_hosts(hosts_applied, &mut restore_error, app);
                    emit_done(app, false, cancelled, &msg, output.code, &restore_error);
                    return ImageRunResult {
                        ok: false,
                        cancelled,
                        error: msg,
                        code: output.code,
                        target,
                        task_id,
                        restore_error,
                    };
                }
            }
            Err(err) => {
                let msg = err.message().to_string();
                cleanup_hosts(hosts_applied, &mut restore_error, app);
                emit_done(app, false, false, &msg, -1, &restore_error);
                return ImageRunResult {
                    ok: false,
                    cancelled: false,
                    error: msg,
                    code: -1,
                    target,
                    task_id,
                    restore_error,
                };
            }
        }
    }

    cleanup_hosts(hosts_applied, &mut restore_error, app);
    let ok_msg = if action == "push" { "推送完成" } else { "拉取完成" };
    emit_done(app, true, false, ok_msg, 0, &restore_error);
    ImageRunResult {
        ok: true,
        cancelled: false,
        error: String::new(),
        code: 0,
        target,
        task_id,
        restore_error,
    }
}
