//! 网络相关系统服务：网卡查询、静态地址切换、Hosts 应用/恢复、连通性检测。
//! 所有 PowerShell 脚本经由 `PsHost` 常驻进程执行，避免低端 CPU 上反复拉起进程。

use crate::error::{AppError, AppResult};
use crate::services::ps::{hide_window, PsHost};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const NET_CACHE_TTL: Duration = Duration::from_secs(60);
const APPLY_TIMEOUT: Duration = Duration::from_secs(90);
const HOSTS_MARK_BEGIN: &str = "# ===== OfficeToolbox-Begin =====";
const HOSTS_MARK_END: &str = "# ===== OfficeToolbox-End =====";
const MAX_HOSTS_BACKUPS: usize = 10;

/* ---------------- 数据结构 ---------------- */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdapterInfo {
    pub name: String,
    pub description: String,
    pub status: String,
    pub if_index: i64,
    pub mac: String,
    pub speed: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetConfig {
    pub ip: String,
    pub prefix_length: u32,
    pub is_dhcp: bool,
    pub gateway: String,
    pub dns: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdapterSnapshot {
    pub adapters: Vec<AdapterInfo>,
    pub current: Option<NetConfig>,
}

#[derive(Debug, Default)]
pub struct NetCache {
    pub key: String,
    pub at: Option<Instant>,
    pub data: Option<AdapterSnapshot>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkEnvInput {
    pub adapter: String,
    #[serde(default)]
    pub ip: String,
    #[serde(default)]
    pub mask: String,
    #[serde(default)]
    pub prefix_length: Option<u32>,
    #[serde(default)]
    pub gateway: String,
    #[serde(default)]
    pub dns1: String,
    #[serde(default)]
    pub dns2: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct HostEntry {
    #[serde(default)]
    pub ip: String,
    #[serde(default)]
    pub host: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyResult {
    pub ok: bool,
    pub step: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ip_set: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dns_set: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uncertain: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timed_out: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verified: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connectivity {
    pub reachable: Option<bool>,
    pub latency_ms: Option<u64>,
    pub target: String,
}

/* ---------------- PowerShell 脚本 ---------------- */

const LIST_SCRIPT: &str = r#"
$adapterName = $env:NT_ADAPTER
$items = @(Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object {
  $_.Status -in @('Up', 'Disconnected') -and $_.Virtual -eq $false
} | Select-Object Name, InterfaceDescription, Status, InterfaceIndex, MacAddress, LinkSpeed)
$cfg = $null
if ($adapterName) {
  $adapter = Get-NetAdapter -Name $adapterName -ErrorAction SilentlyContinue
  if ($adapter) {
    $ipv4 = Get-NetIPAddress -InterfaceIndex $adapter.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
      Where-Object { $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -ne '127.0.0.1' } | Select-Object -First 1
    $gw = Get-NetRoute -InterfaceIndex $adapter.InterfaceIndex -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Select-Object -First 1
    $dns = @(Get-DnsClientServerAddress -InterfaceIndex $adapter.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
      Select-Object -ExpandProperty ServerAddresses)
    $cfg = [pscustomobject]@{
      ip           = if ($ipv4) { $ipv4.IPAddress } else { '' }
      prefixLength = if ($ipv4) { [int]$ipv4.PrefixLength } else { 24 }
      isDhcp       = [bool]($ipv4 -and ($ipv4.PrefixOrigin -eq 'Dhcp'))
      gateway      = if ($gw) { $gw.NextHop } else { '' }
      dns          = @($dns)
    }
  }
}
Write-Output '__JSON__'
[pscustomobject]@{ adapters = $items; current = $cfg } | ConvertTo-Json -Compress -Depth 5
"#;

const APPLY_SCRIPT: &str = r#"
$adapter = $env:NT_ADAPTER
$ip = $env:NT_IP
$mask = $env:NT_MASK
$gw = $env:NT_GATEWAY
$dns1 = $env:NT_DNS1
$dns2 = $env:NT_DNS2
$args1 = @('interface','ip','set','address',"name=$adapter",'source=static',"addr=$ip","mask=$mask")
if ($gw) { $args1 += "gateway=$gw" }
& netsh @args1
if ($LASTEXITCODE -ne 0) { throw "netsh 设置地址失败，退出码 $LASTEXITCODE" }
if (-not $gw) {
  & netsh interface ip delete address name=$adapter gateway=all | Out-Null
}
if ($dns1) {
  & netsh interface ip delete dns name=$adapter all | Out-Null
  & netsh interface ip set dns name=$adapter source=static addr=$dns1
  if ($LASTEXITCODE -ne 0) { throw "netsh 设置 DNS 失败，退出码 $LASTEXITCODE" }
  if ($dns2) {
    & netsh interface ip add dns name=$adapter addr=$dns2 index=2
  }
}
Write-Output 'IP_DNS_OK'
"#;

/* ---------------- 辅助函数 ---------------- */

fn trim_bom(text: &str) -> &str {
    text.trim_start_matches('\u{feff}')
}

fn extract_json(output: &str) -> Option<Value> {
    let text = trim_bom(output);
    let mut lines = text.lines();
    while let Some(line) = lines.next() {
        if line.trim() == "__JSON__" {
            let rest: Vec<&str> = lines.collect();
            let joined = rest.join("\n");
            let payload = joined.trim();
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

fn parse_adapter(value: &Value) -> AdapterInfo {
    AdapterInfo {
        name: as_string(value, "Name"),
        description: as_string(value, "InterfaceDescription"),
        status: as_string(value, "Status"),
        if_index: value
            .get("InterfaceIndex")
            .and_then(|v| v.as_i64())
            .unwrap_or(0),
        mac: as_string(value, "MacAddress"),
        speed: as_string(value, "LinkSpeed"),
    }
}

fn parse_snapshot(value: &Value) -> AdapterSnapshot {
    let adapters = match value.get("adapters") {
        Some(Value::Array(items)) => items.iter().map(parse_adapter).collect(),
        Some(Value::Object(_)) => value
            .get("adapters")
            .map(|item| vec![parse_adapter(item)])
            .unwrap_or_default(),
        _ => Vec::new(),
    };

    let current = match value.get("current") {
        Some(Value::Object(_)) => value.get("current").map(|cfg| NetConfig {
            ip: as_string(cfg, "ip"),
            prefix_length: cfg
                .get("prefixLength")
                .and_then(|v| v.as_i64())
                .map(|n| n.clamp(0, 32) as u32)
                .unwrap_or(24),
            is_dhcp: cfg.get("isDhcp").and_then(|v| v.as_bool()).unwrap_or(false),
            gateway: as_string(cfg, "gateway"),
            dns: cfg
                .get("dns")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|item| item.as_str().map(|s| s.to_string()))
                        .filter(|s| !s.is_empty())
                        .collect()
                })
                .unwrap_or_default(),
        }),
        _ => None,
    };

    AdapterSnapshot { adapters, current }
}

pub fn mask_to_prefix(mask: &str) -> u32 {
    let parts: Vec<Option<u32>> = mask
        .split('.')
        .map(|p| p.trim().parse::<u32>().ok().filter(|n| *n <= 255))
        .collect();
    if parts.len() != 4 || parts.iter().any(|p| p.is_none()) {
        return 24;
    }
    let mut bits = 0u32;
    let mut seen_zero = false;
    for n in parts.into_iter().flatten() {
        for i in (0..8).rev() {
            let bit = (n >> i) & 1;
            if bit == 0 {
                seen_zero = true;
            } else if seen_zero {
                return 24;
            } else {
                bits += 1;
            }
        }
    }
    bits
}

pub fn prefix_to_mask(prefix: u32) -> String {
    let p = prefix.min(32);
    let bin: u32 = if p == 0 { 0 } else { u32::MAX << (32 - p) };
    format!(
        "{}.{}.{}.{}",
        (bin >> 24) & 0xff,
        (bin >> 16) & 0xff,
        (bin >> 8) & 0xff,
        bin & 0xff
    )
}

fn config_matches(current: &NetConfig, env: &NetworkEnvInput) -> bool {
    let ip = env.ip.trim();
    if ip.is_empty() || current.ip != ip {
        return false;
    }
    let expected_prefix = env
        .prefix_length
        .unwrap_or_else(|| mask_to_prefix(env.mask.trim()));
    if expected_prefix != 0 && current.prefix_length != expected_prefix {
        return false;
    }
    let gateway = env.gateway.trim();
    if !gateway.is_empty() && current.gateway != gateway {
        return false;
    }
    let dns1 = env.dns1.trim();
    if !dns1.is_empty() && !current.dns.iter().any(|d| d == dns1) {
        return false;
    }
    let dns2 = env.dns2.trim();
    if !dns2.is_empty() && !current.dns.iter().any(|d| d == dns2) {
        return false;
    }
    true
}

/* ---------------- 缓存 ---------------- */

pub fn invalidate_cache(cache: &Mutex<NetCache>) {
    if let Ok(mut guard) = cache.lock() {
        *guard = NetCache::default();
    }
}

fn cache_get(cache: &Mutex<NetCache>, key: &str) -> Option<AdapterSnapshot> {
    let guard = cache.lock().ok()?;
    if guard.key != key {
        return None;
    }
    let at = guard.at?;
    if at.elapsed() >= NET_CACHE_TTL {
        return None;
    }
    guard.data.clone()
}

fn cache_set(cache: &Mutex<NetCache>, key: &str, data: &AdapterSnapshot) {
    if let Ok(mut guard) = cache.lock() {
        guard.key = key.to_string();
        guard.at = Some(Instant::now());
        guard.data = Some(data.clone());
    }
}

/* ---------------- 网卡查询 ---------------- */

pub fn list_adapters(
    ps: &PsHost,
    cache: &Mutex<NetCache>,
    adapter: Option<&str>,
    force: bool,
) -> AppResult<AdapterSnapshot> {
    let key = adapter.unwrap_or("").to_string();
    if !force {
        if let Some(cached) = cache_get(cache, &key) {
            return Ok(cached);
        }
    }

    let output = ps.run(
        LIST_SCRIPT,
        &[("NT_ADAPTER", adapter.unwrap_or(""))],
        Duration::from_secs(20),
    )?;
    let value = extract_json(&output)
        .ok_or_else(|| AppError::internal("网卡信息解析失败（未找到 JSON 输出）"))?;
    let snapshot = parse_snapshot(&value);
    cache_set(cache, &key, &snapshot);
    Ok(snapshot)
}

pub fn get_current_config(
    ps: &PsHost,
    cache: &Mutex<NetCache>,
    adapter: &str,
    force: bool,
) -> AppResult<Option<NetConfig>> {
    let snapshot = list_adapters(ps, cache, Some(adapter), force)?;
    Ok(snapshot.current)
}

/* ---------------- 应用网络环境 ---------------- */

fn apply_ok(step: &str, env: &NetworkEnvInput) -> ApplyResult {
    ApplyResult {
        ok: true,
        step: step.to_string(),
        ip_set: Some(!env.ip.trim().is_empty()),
        dns_set: Some(!env.dns1.trim().is_empty()),
        error: None,
        uncertain: None,
        timed_out: None,
        verified: None,
        warning: None,
    }
}

fn apply_fail(step: &str, error: impl Into<String>) -> ApplyResult {
    ApplyResult {
        ok: false,
        step: step.to_string(),
        ip_set: None,
        dns_set: None,
        error: Some(error.into()),
        uncertain: None,
        timed_out: None,
        verified: None,
        warning: None,
    }
}

pub fn apply_environment(
    ps: &PsHost,
    cache: &Mutex<NetCache>,
    env: &NetworkEnvInput,
) -> ApplyResult {
    let adapter = env.adapter.trim().to_string();
    if adapter.is_empty() {
        return apply_fail("", "未选择网卡");
    }

    let ip = env.ip.trim();
    if ip.is_empty() {
        return apply_ok("", env);
    }

    let step = "设置 IP / 网关 / DNS";
    let mask = if env.mask.trim().is_empty() {
        prefix_to_mask(env.prefix_length.unwrap_or(24))
    } else {
        env.mask.trim().to_string()
    };

    let result = ps.run(
        APPLY_SCRIPT,
        &[
            ("NT_ADAPTER", &adapter),
            ("NT_IP", ip),
            ("NT_MASK", &mask),
            ("NT_GATEWAY", env.gateway.trim()),
            ("NT_DNS1", env.dns1.trim()),
            ("NT_DNS2", env.dns2.trim()),
        ],
        APPLY_TIMEOUT,
    );

    match result {
        Ok(output) => {
            if !output.contains("IP_DNS_OK") {
                return apply_fail(step, "设置 IP/网关/DNS 未返回成功标志");
            }
            invalidate_cache(cache);
            apply_ok(step, env)
        }
        Err(err) => {
            if err.code() == "TIMEOUT" {
                // 超时不等于失败：回读实际网卡配置确认
                invalidate_cache(cache);
                match list_adapters(ps, cache, Some(&adapter), true) {
                    Ok(snapshot) => {
                        if let Some(current) = snapshot.current.as_ref() {
                            if config_matches(current, env) {
                                let mut res = apply_ok(step, env);
                                res.timed_out = Some(true);
                                res.verified = Some(true);
                                res.warning = Some(
                                    "网络配置命令执行超时，但已回读确认目标配置生效".to_string(),
                                );
                                return res;
                            }
                        }
                    }
                    Err(verify_err) => {
                        eprintln!(
                            "[network] 切换超时后回读网卡配置失败：{}",
                            verify_err.message()
                        );
                    }
                }
                return ApplyResult {
                    ok: false,
                    step: step.to_string(),
                    ip_set: None,
                    dns_set: None,
                    error: Some(
                        "网络切换命令执行超时，暂未检测到目标配置；系统可能仍在后台应用，请稍后刷新确认"
                            .to_string(),
                    ),
                    uncertain: Some(true),
                    timed_out: None,
                    verified: None,
                    warning: None,
                };
            }
            apply_fail(step, err.message().to_string())
        }
    }
}

/* ---------------- Hosts ---------------- */

fn hosts_path() -> PathBuf {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
    PathBuf::from(root)
        .join("System32")
        .join("drivers")
        .join("etc")
        .join("hosts")
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn trim_backups(dir: &Path, keep: usize) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<String> = entries
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("hosts-") && name.ends_with(".bak") {
                Some(name)
            } else {
                None
            }
        })
        .collect();
    files.sort();
    if files.len() > keep {
        for name in files.iter().take(files.len() - keep) {
            let _ = fs::remove_file(dir.join(name));
        }
    }
}

pub fn read_hosts() -> AppResult<String> {
    let path = hosts_path();
    match fs::read(&path) {
        Ok(bytes) => Ok(String::from_utf8_lossy(&bytes).into_owned()),
        Err(e) => Err(AppError::new(
            "HOSTS_READ",
            format!("读取 hosts 文件失败：{e}"),
        )),
    }
}

pub fn apply_hosts(
    backup_dir: &Path,
    lock: &Mutex<()>,
    entries: &[HostEntry],
) -> AppResult<usize> {
    let _guard = lock.lock().map_err(|_| AppError::internal("Hosts 锁异常"))?;
    fs::create_dir_all(backup_dir)
        .map_err(|e| AppError::internal(format!("创建备份目录失败：{e}")))?;

    let hosts_file = hosts_path();
    let content = match fs::read(&hosts_file) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => {
            return Err(AppError::new(
                "HOSTS_READ",
                format!("读取 hosts 文件失败（可能需要管理员权限）：{e}"),
            ))
        }
    };

    // 备份（保留最近 10 份）
    let backup_name = format!("hosts-{}.bak", now_millis());
    fs::write(backup_dir.join(&backup_name), content.as_bytes())
        .map_err(|e| AppError::internal(format!("备份 hosts 失败：{e}")))?;
    trim_backups(backup_dir, MAX_HOSTS_BACKUPS);

    // 移除旧的受管区段
    let mut base = content.clone();
    if let (Some(begin), Some(end)) = (
        content.find(HOSTS_MARK_BEGIN),
        content.find(HOSTS_MARK_END),
    ) {
        if end > begin {
            let mut rebuilt = String::with_capacity(content.len());
            rebuilt.push_str(&content[..begin]);
            rebuilt.push_str(&content[end + HOSTS_MARK_END.len()..]);
            base = rebuilt;
        }
    }

    let lines: Vec<String> = entries
        .iter()
        .filter_map(|entry| {
            let ip = entry.ip.trim();
            let host = entry.host.trim();
            if ip.is_empty() || host.is_empty() || ip.starts_with('#') || host.starts_with('#') {
                None
            } else {
                Some(format!("{ip}\t{host}"))
            }
        })
        .collect();

    let section = if lines.is_empty() {
        String::new()
    } else {
        format!(
            "\n{HOSTS_MARK_BEGIN}\n{}\n{HOSTS_MARK_END}\n",
            lines.join("\n")
        )
    };

    let new_content = format!("{}\n{section}", base.trim_end());
    fs::write(&hosts_file, new_content.as_bytes()).map_err(|e| {
        AppError::new(
            "HOSTS_WRITE",
            format!("写入 hosts 文件失败（可能需要管理员权限）：{e}"),
        )
    })?;

    Ok(lines.len())
}

pub fn restore_hosts(backup_dir: &Path, lock: &Mutex<()>) -> AppResult<String> {
    let _guard = lock.lock().map_err(|_| AppError::internal("Hosts 锁异常"))?;
    let entries = fs::read_dir(backup_dir)
        .map_err(|_| AppError::invalid("没有可恢复的备份"))?;

    let mut files: Vec<String> = entries
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("hosts-") && name.ends_with(".bak") {
                Some(name)
            } else {
                None
            }
        })
        .collect();
    files.sort();

    let Some(latest) = files.last() else {
        return Err(AppError::invalid("没有可恢复的备份"));
    };
    let content = fs::read(backup_dir.join(latest))
        .map_err(|e| AppError::internal(format!("读取备份失败：{e}")))?;
    fs::write(hosts_path(), content)
        .map_err(|e| AppError::new("HOSTS_WRITE", format!("恢复 hosts 失败（可能需要管理员权限）：{e}")))?;
    Ok(latest.clone())
}

/* ---------------- 连通性 ---------------- */

pub fn check_connectivity(target: &str) -> AppResult<Connectivity> {
    let target = target.trim().to_string();
    if target.is_empty() {
        return Ok(Connectivity {
            reachable: None,
            latency_ms: None,
            target: String::new(),
        });
    }

    let started = Instant::now();
    let mut cmd = Command::new("ping");
    cmd.args(["-n", "1", "-w", "1000", &target])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped());
    hide_window(&mut cmd);

    match cmd.output() {
        Ok(output) => {
            let text = String::from_utf8_lossy(&output.stdout);
            let reachable = text.to_ascii_uppercase().contains("TTL=");
            Ok(Connectivity {
                reachable: Some(reachable),
                latency_ms: if reachable {
                    Some(started.elapsed().as_millis() as u64)
                } else {
                    None
                },
                target,
            })
        }
        Err(_) => Ok(Connectivity {
            reachable: Some(false),
            latency_ms: None,
            target,
        }),
    }
}
