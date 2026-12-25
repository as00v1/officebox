/** 与 Rust 侧 `commands::app::AppInfo` 一一对应的数据结构 */
export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  arch: string;
  debug: boolean;
  uptimeMs: number;
  buildTime: string;
  gitCommit: string;
  tauriVersion: string;
  rustVersion: string;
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

/* ---------------- Docker ---------------- */

export interface DockerServiceInfo {
  name: string;
  displayName: string;
  status: string;
  startType: string;
  desc: string;
}

export interface DockerServiceResult {
  name: string;
  state: string;
  message?: string;
}

export interface DockerClientStatus {
  running: boolean;
  configured: boolean;
  exe: string;
}

export interface DockerStartClientResult {
  started: boolean;
  path: string;
}

export interface DockerHostsInfo {
  domain: string;
  ip: string;
  file: string;
  error?: string;
}

export interface DockerRegistry {
  id: string;
  label: string;
  ip: string;
}

export interface DockerImageInput {
  action: 'pull' | 'push';
  image: string;
  registry?: DockerRegistry;
}

export interface DockerImageResult {
  ok: boolean;
  cancelled: boolean;
  error: string;
  code: number;
  target: string;
  taskId: string;
  restoreError: string;
}

export interface DockerImageProgressLine {
  line: string;
  replace?: boolean;
}

export interface DockerImageProgress {
  type: 'start' | 'stage' | 'line' | 'lines' | 'done';
  taskId?: string;
  action?: 'pull' | 'push';
  target?: string;
  localRef?: string;
  registry?: string;
  address?: string;
  hosts?: string;
  cli?: string;
  stage?: string;
  label?: string;
  line?: string;
  replace?: boolean;
  lines?: DockerImageProgressLine[];
  ok?: boolean;
  cancelled?: boolean;
  message?: string;
  code?: number;
  restoreError?: string;
}

/* ---------------- Java / 加密机 SDK ---------------- */

export interface JavaInfo {
  available: boolean;
  version: string;
  arch: string;
  path: string;
  source: string;
  reason: string;
}

export interface HermesStatus {
  ready: boolean;
  java: boolean;
  javaVersion: string;
  javaPath: string;
  sdk: boolean;
  sdkPath: string;
  sdkKind: string;
  sdkCandidates: string[];
  bridgeJar: string;
  dll: string;
  reason: string;
  errType: string;
}

export interface HermesRunInput {
  action: 'encrypt' | 'decrypt';
  text: string;
  envelope: string;
}

export interface HermesRunResult {
  ok: boolean;
  data: string;
  algorithm: string;
  error: string;
  errType: string;
  sdkPath: string;
  stdout: string;
  stderr: string;
}

export interface SdkImportResult {
  canceled: boolean;
  ok: boolean;
  source: string;
  target: string;
  files: string[];
  error: string;
}

export interface SdkClearResult {
  ok: boolean;
  removed: boolean;
  target: string;
  error: string;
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

  /* Docker */
  listDockerServices(): Promise<DockerServiceInfo[]>;
  startDockerServices(names?: string[]): Promise<DockerServiceResult[]>;
  probeDockerClient(): Promise<string>;
  startDockerClient(clientPath: string): Promise<DockerStartClientResult>;
  checkDockerClient(clientPath: string): Promise<DockerClientStatus>;
  dockerHostsInfo(): Promise<DockerHostsInfo>;
  runDockerImage(input: DockerImageInput): Promise<DockerImageResult>;
  cancelDockerImage(): Promise<boolean>;

  /* 配置 */
  loadConfig(): Promise<AppConfig>;
  saveConfig(config: AppConfig): Promise<void>;

  /* Java / 加密机 SDK */
  detectJava(force?: boolean): Promise<JavaInfo>;
  hermesStatus(): Promise<HermesStatus>;
  hermesRun(input: HermesRunInput): Promise<HermesRunResult>;
  /** 弹出目录选择框并导入 SDK / java-bridge 到用户数据目录 */
  importSdk(): Promise<SdkImportResult>;
  /** 清除已导入到用户数据目录的 SDK */
  clearSdk(): Promise<SdkClearResult>;
}
