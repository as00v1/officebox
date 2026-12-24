/** 与 Rust 侧 `commands::app::AppInfo` 一一对应的数据结构 */
export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  arch: string;
  debug: boolean;
  uptimeMs: number;
}

/** Rust `AppError` 序列化后的形状 */
export interface BridgeErrorPayload {
  code?: string;
  message?: string;
}

export type RuntimeMode = 'tauri' | 'preview';

/**
 * 前端访问后端的唯一契约。
 * 业务模块只依赖这个接口，不直接 import `@tauri-apps/api`。
 */
export interface Bridge {
  readonly runtime: RuntimeMode;
  appInfo(): Promise<AppInfo>;
  ping(message: string): Promise<string>;
  /** 订阅后端事件，返回取消订阅函数 */
  on<T>(event: string, handler: (payload: T) => void): Promise<() => void>;
}
