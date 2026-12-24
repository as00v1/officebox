use crate::services::docker::DockerRuntime;
use crate::services::net::NetCache;
use crate::services::ps::PsHost;
use std::sync::{Arc, Mutex};
use std::time::Instant;

/// 应用级共享状态：后续服务（进程管理、API 模拟器、日志缓冲等）统一挂在这里。
pub struct AppState {
    started_at: Instant,
    pub ps: Arc<PsHost>,
    pub net_cache: Arc<Mutex<NetCache>>,
    pub docker: Arc<DockerRuntime>,
    pub hosts_lock: Arc<Mutex<()>>,
    pub config_lock: Mutex<()>,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            started_at: Instant::now(),
            ps: Arc::new(PsHost::new()),
            net_cache: Arc::new(Mutex::new(NetCache::default())),
            docker: Arc::new(DockerRuntime::new()),
            hosts_lock: Arc::new(Mutex::new(())),
            config_lock: Mutex::new(()),
        }
    }

    pub fn uptime_ms(&self) -> u64 {
        self.started_at.elapsed().as_millis() as u64
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}
