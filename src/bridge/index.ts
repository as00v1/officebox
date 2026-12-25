import { inTauri, invokeCommand, subscribeEvent } from './client';
import type {
  AdapterSnapshot,
  AppConfig,
  AppInfo,
  ApplyResult,
  Bridge,
  Connectivity,
  DockerClientStatus,
  DockerHostsInfo,
  DockerImageInput,
  DockerImageResult,
  DockerServiceInfo,
  DockerServiceResult,
  DockerStartClientResult,
  HermesRunInput,
  HermesRunResult,
  HermesStatus,
  HostEntry,
  JavaInfo,
  SdkClearResult,
  SdkImportResult,
  NetConfig,
  NetworkEnvInput,
} from './contracts';

export const bridge: Bridge = {
  runtime: inTauri() ? 'tauri' : 'preview',

  appInfo(): Promise<AppInfo> {
    return invokeCommand<AppInfo>('app_info');
  },

  ping(message: string): Promise<string> {
    return invokeCommand<string>('ping', { message });
  },

  on<T>(event: string, handler: (payload: T) => void): Promise<() => void> {
    return subscribeEvent<T>(event, handler);
  },

  isAdmin(): Promise<boolean> {
    return invokeCommand<boolean>('app_is_admin');
  },

  relaunchAsAdmin(): Promise<void> {
    return invokeCommand<void>('app_relaunch_as_admin');
  },

  listAdapters(adapter?: string | null, force?: boolean): Promise<AdapterSnapshot> {
    return invokeCommand<AdapterSnapshot>('network_list_adapters', {
      adapter: adapter ?? null,
      force: force ?? false,
    });
  },

  getCurrentConfig(adapter: string, force?: boolean): Promise<NetConfig | null> {
    return invokeCommand<NetConfig | null>('network_get_current_config', {
      adapter,
      force: force ?? false,
    });
  },

  applyEnvironment(env: NetworkEnvInput): Promise<ApplyResult> {
    return invokeCommand<ApplyResult>('network_apply_environment', { env });
  },

  applyHosts(entries: HostEntry[]): Promise<number> {
    return invokeCommand<number>('network_apply_hosts', { entries });
  },

  restoreHosts(): Promise<string> {
    return invokeCommand<string>('network_restore_hosts');
  },

  readHosts(): Promise<string> {
    return invokeCommand<string>('network_read_hosts');
  },

  checkConnectivity(target: string): Promise<Connectivity> {
    return invokeCommand<Connectivity>('network_check_connectivity', { target });
  },

  listDockerServices(): Promise<DockerServiceInfo[]> {
    return invokeCommand<DockerServiceInfo[]>('docker_list_services');
  },

  startDockerServices(names?: string[]): Promise<DockerServiceResult[]> {
    return invokeCommand<DockerServiceResult[]>('docker_start_services', {
      names: names ?? null,
    });
  },

  probeDockerClient(): Promise<string> {
    return invokeCommand<string>('docker_probe_client');
  },

  startDockerClient(clientPath: string): Promise<DockerStartClientResult> {
    return invokeCommand<DockerStartClientResult>('docker_start_client', { clientPath });
  },

  checkDockerClient(clientPath: string): Promise<DockerClientStatus> {
    return invokeCommand<DockerClientStatus>('docker_check_client', { clientPath });
  },

  dockerHostsInfo(): Promise<DockerHostsInfo> {
    return invokeCommand<DockerHostsInfo>('docker_hosts_info');
  },

  runDockerImage(input: DockerImageInput): Promise<DockerImageResult> {
    return invokeCommand<DockerImageResult>('docker_image_run', { payload: input });
  },

  cancelDockerImage(): Promise<boolean> {
    return invokeCommand<boolean>('docker_image_cancel');
  },

  loadConfig(): Promise<AppConfig> {
    return invokeCommand<AppConfig>('config_load');
  },

  saveConfig(config: AppConfig): Promise<void> {
    return invokeCommand<void>('config_save', { config });
  },

  detectJava(force?: boolean): Promise<JavaInfo> {
    return invokeCommand<JavaInfo>('java_detect', { force: force ?? false });
  },

  hermesStatus(): Promise<HermesStatus> {
    return invokeCommand<HermesStatus>('hermes_status');
  },

  hermesRun(input: HermesRunInput): Promise<HermesRunResult> {
    return invokeCommand<HermesRunResult>('hermes_run', { payload: input });
  },

  importSdk(): Promise<SdkImportResult> {
    return invokeCommand<SdkImportResult>('sdk_import');
  },

  clearSdk(): Promise<SdkClearResult> {
    return invokeCommand<SdkClearResult>('sdk_clear');
  },
};

export { inTauri, normalizeError } from './client';
export type {
  AdapterInfo,
  AdapterSnapshot,
  AppConfig,
  AppInfo,
  ApplyResult,
  Bridge,
  BridgeErrorPayload,
  Connectivity,
  DockerClientStatus,
  DockerHostsInfo,
  DockerImageInput,
  DockerImageProgress,
  DockerImageProgressLine,
  DockerImageResult,
  DockerRegistry,
  DockerServiceInfo,
  DockerServiceResult,
  DockerStartClientResult,
  HermesRunInput,
  HermesRunResult,
  HermesStatus,
  HostEntry,
  JavaInfo,
  NetConfig,
  NetworkEnv,
  NetworkEnvInput,
  RuntimeMode,
  SdkClearResult,
  SdkImportResult,
} from './contracts';
