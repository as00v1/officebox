use std::time::Instant;

/// 应用级共享状态：后续服务（进程管理、API 模拟器、日志缓冲等）统一挂在这里。
pub struct AppState {
    started_at: Instant,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            started_at: Instant::now(),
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
