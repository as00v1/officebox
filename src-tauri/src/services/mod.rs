//! 系统服务层。
//!
//! 约定：
//! - `commands/` 保持薄，只做参数校验与结果转换；
//! - 所有 OS 能力（进程管理、Java 检测、Docker、Hosts、网络切换、本地 HTTP 模拟等）落在这里；
//! - 需要管理员权限的操作按模块走提权，不让主进程常驻管理员。
//!
//! 已迁入：`net`（网卡/切换/Hosts/连通性）、`docker`（Docker 服务/客户端/镜像仓库）、`java`（Java 检测 / 加密机 SDK 桥）、`ps`（常驻 PowerShell 宿主）、`config`（配置存储）、`sys`（管理员检测/提权重启）。

pub mod config;
pub mod docker;
pub mod java;
pub mod net;
pub mod ps;
pub mod sys;
