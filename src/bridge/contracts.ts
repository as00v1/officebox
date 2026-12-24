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

/* ---------------- 网络切换 ---------------- */

export interface AdapterInfo {
  name: string;
  description: string;
  status: string;
  ifIndex: number;
  mac: string;
  speed: string;
}

export interface NetConfig {
  ip: string;
  prefixLength: number;
  isDhcp: boolean;
  gateway: string;
  dns: string[];
}

export interface AdapterSnapshot {
  adapters: AdapterInfo[];
  current: NetConfig | null;
}

export interface NetworkEnvInput {
  adapter: string;
  ip: string;
  mask: string;
  prefixLength?: number;
  gateway: string;
  dns1: string;
  dns2: string;
}

export interface ApplyResult {
  ok: boolean;
  step: string;
  ipSet?: boolean;
  dnsSet?: boolean;
  error?: string;
  uncertain?: boolean;
  timedOut?: boolean;
  verified?: boolean;
  warning?: string;
}

export interface HostEntry {
  ip: string;
  host: string;
}

export interface Connectivity {
  reachable: boolean | null;
  latencyMs: number | null;
  target: string;
}

export interface NetworkEnv {
  id: string;
  name: string;
  adapter: string;
  ip: string;
  mask: string;
  prefixLength?: number;
  gateway: string;
  dns1: string;
  dns2: string;
  boxLabel?: string;
  hosts?: HostEntry[];
}

export interface AppConfig {
  schemaVersion?: number;
  version?: number;
  currentEnvId?: string | null;
  settings?: {
    lastAdapter?: string;
    [key: string]: unknown;
  };
  environments?: NetworkEnv[];
  [key: string]: unknown;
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

  /* 系统权限 */
  isAdmin(): Promise<boolean>;
  relaunchAsAdmin(): Promise<void>;

  /* 网络切换 */
  listAdapters(adapter?: string | null, force?: boolean): Promise<AdapterSnapshot>;
  getCurrentConfig(adapter: string, force?: boolean): Promise<NetConfig | null>;
  applyEnvironment(env: NetworkEnvInput): Promise<ApplyResult>;
  applyHosts(entries: HostEntry[]): Promise<number>;
  restoreHosts(): Promise<string>;
  readHosts(): Promise<string>;
  checkConnectivity(target: string): Promise<Connectivity>;

  /* 配置 */
  loadConfig(): Promise<AppConfig>;
  saveConfig(config: AppConfig): Promise<void>;
}
