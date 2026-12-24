import { inTauri, invokeCommand, subscribeEvent } from './client';
import type {
  AdapterSnapshot,
  AppConfig,
  AppInfo,
  ApplyResult,
  Bridge,
  Connectivity,
  HostEntry,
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

  loadConfig(): Promise<AppConfig> {
    return invokeCommand<AppConfig>('config_load');
  },

  saveConfig(config: AppConfig): Promise<void> {
    return invokeCommand<void>('config_save', { config });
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
  HostEntry,
  NetConfig,
  NetworkEnv,
  NetworkEnvInput,
  RuntimeMode,
} from './contracts';
