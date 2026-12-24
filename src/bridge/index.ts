import { inTauri, invokeCommand, subscribeEvent } from './client';
import type { AppInfo, Bridge } from './contracts';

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
};

export { inTauri, normalizeError } from './client';
export type {
  AppInfo,
  Bridge,
  BridgeErrorPayload,
  RuntimeMode,
} from './contracts';
