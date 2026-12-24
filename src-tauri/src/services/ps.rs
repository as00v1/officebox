//! 常驻 PowerShell 宿主。
//!
//! 背景：在低端 4 核机器上，每次拉起 `powershell.exe`（CLR 初始化 + NetTCPIP 模块加载）
//! 实测要 5.7~16 秒 CPU；改为复用一个常驻进程后，预热后单次查询约 70~200ms。
//!
//! 约束：
//! - 脚本以 UTF-8 Base64 写入 stdin，规避中文网卡名/输出乱码；
//! - 顺序执行，每条脚本尾部输出哨兵 `@@PS_EOF@@`，读到哨兵即返回；
//! - 超时直接杀掉并丢弃会话，下次调用自动重建；
//! - 脚本内异常被外层 try/catch 捕获，输出 `__PS_ERR__` + 消息，统一转成 AppError。

use crate::error::{AppError, AppResult};
use std::io::{Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

const EOF_MARK: &str = "@@PS_EOF@@";
const ERR_MARK: &str = "__PS_ERR__";

pub struct PsHost {
    run_lock: Mutex<()>,
    session: Mutex<Option<Session>>,
}

struct Session {
    child: Child,
    stdin: ChildStdin,
    rx: Receiver<String>,
    stderr: Arc<Mutex<String>>,
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Session {
    fn spawn() -> AppResult<Self> {
        let mut cmd = Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-NoLogo",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            "-",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
        hide_window(&mut cmd);

        let mut child = cmd.spawn().map_err(|e| {
            AppError::new("PS_UNAVAILABLE", format!("PowerShell 常驻进程启动失败：{e}"))
        })?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| AppError::internal("PowerShell stdin 不可用"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::internal("PowerShell stdout 不可用"))?;
        let mut stderr_pipe = child
            .stderr
            .take()
            .ok_or_else(|| AppError::internal("PowerShell stderr 不可用"))?;

        let stderr = Arc::new(Mutex::new(String::new()));
        let stderr_writer = stderr.clone();
        thread::spawn(move || {
            let mut buf = [0u8; 1024];
            loop {
                match stderr_pipe.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if let Ok(mut guard) = stderr_writer.lock() {
                            guard.push_str(&String::from_utf8_lossy(&buf[..n]));
                            if guard.len() > 4000 {
                                let mut cut = guard.len() - 4000;
                                while cut < guard.len() && !guard.is_char_boundary(cut) {
                                    cut += 1;
                                }
                                guard.drain(..cut);
                            }
                        }
                    }
                }
            }
        });

        let (tx, rx) = mpsc::channel::<String>();
        thread::spawn(move || {
            let mut reader = stdout;
            let mut buf = [0u8; 8192];
            let mut acc = String::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        acc.push_str(&String::from_utf8_lossy(&buf[..n]));
                        while let Some(idx) = acc.find(EOF_MARK) {
                            let out = acc[..idx].to_string();
                            acc.drain(..idx + EOF_MARK.len());
                            if tx.send(out).is_err() {
                                return;
                            }
                        }
                    }
                }
            }
        });

        Ok(Self {
            child,
            stdin,
            rx,
            stderr,
        })
    }
}

impl PsHost {
    pub fn new() -> Self {
        Self {
            run_lock: Mutex::new(()),
            session: Mutex::new(None),
        }
    }

    /// 执行 PowerShell 脚本并返回 stdout 原文（哨兵之前的内容）。
    pub fn run(&self, script: &str, env: &[(&str, &str)], timeout: Duration) -> AppResult<String> {
        let _run_guard = self
            .run_lock
            .lock()
            .map_err(|_| AppError::internal("PowerShell 执行锁异常"))?;

        let mut guard = self
            .session
            .lock()
            .map_err(|_| AppError::internal("PowerShell 会话锁异常"))?;

        if guard.is_none() {
            *guard = Some(Session::spawn()?);
        }

        let full_script = build_script(script, env);
        let encoded = b64_encode(full_script.as_bytes());
        let line = format!(
            "try {{ iex([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{encoded}'))) }} catch {{ Write-Output ('{ERR_MARK}' + $_.Exception.Message) }}\nWrite-Output '{EOF_MARK}'\n"
        );

        let write_result = {
            let session = guard
                .as_mut()
                .ok_or_else(|| AppError::internal("PowerShell 会话初始化失败"))?;
            session
                .stdin
                .write_all(line.as_bytes())
                .and_then(|_| session.stdin.flush())
        };
        if let Err(e) = write_result {
            if let Some(mut broken) = guard.take() {
                let _ = broken.child.kill();
                let _ = broken.child.wait();
            }
            return Err(AppError::internal(format!("PowerShell 输入通道错误：{e}")));
        }

        let received = {
            let session = guard
                .as_ref()
                .ok_or_else(|| AppError::internal("PowerShell 会话丢失"))?;
            session.rx.recv_timeout(timeout)
        };

        match received {
            Ok(out) => {
                if let Some(pos) = out.find(ERR_MARK) {
                    let msg = out[pos + ERR_MARK.len()..].trim().to_string();
                    return Err(AppError::internal(if msg.is_empty() {
                        "PowerShell 脚本执行失败".to_string()
                    } else {
                        msg
                    }));
                }
                Ok(out)
            }
            Err(RecvTimeoutError::Timeout) => {
                if let Some(mut timed_out) = guard.take() {
                    let _ = timed_out.child.kill();
                    let _ = timed_out.child.wait();
                }
                Err(AppError::new(
                    "TIMEOUT",
                    format!("脚本执行超时（{}ms）", timeout.as_millis()),
                ))
            }
            Err(RecvTimeoutError::Disconnected) => {
                let stderr = guard
                    .as_ref()
                    .and_then(|s| s.stderr.lock().ok().map(|g| g.trim().to_string()))
                    .unwrap_or_default();
                if let Some(mut gone) = guard.take() {
                    let _ = gone.child.kill();
                    let _ = gone.child.wait();
                }
                let suffix = if stderr.is_empty() {
                    String::new()
                } else {
                    format!("：{stderr}")
                };
                Err(AppError::internal(format!(
                    "PowerShell 常驻进程已退出{suffix}"
                )))
            }
        }
    }
}

fn ps_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn build_script(script: &str, env: &[(&str, &str)]) -> String {
    let mut full = String::from(
        "[Console]::InputEncoding=[Text.Encoding]::UTF8\n\
         [Console]::OutputEncoding=[Text.Encoding]::UTF8\n\
         $OutputEncoding=[Text.Encoding]::UTF8\n\
         $ErrorActionPreference='Stop'\n",
    );
    for (key, value) in env {
        full.push_str(&format!("$env:{key}={}\n", ps_quote(value)));
    }
    full.push_str(script);
    full.push('\n');
    full
}

fn b64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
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

#[cfg(windows)]
pub fn hide_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
pub fn hide_window(_cmd: &mut Command) {}
