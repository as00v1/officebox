import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { BridgeErrorPayload } from './contracts';

/** 是否运行在 Tauri WebView 内（浏览器直接打开 dist 时为 false） */
export function inTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function safeString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

/** 把 Rust 抛出的字符串 / `{ code, message }` / Error 统一成 Error */
export function normalizeError(err: unknown): Error {
  const text = safeString(err);
  if (text) return new Error(text);

  if (err instanceof Error) return err;

  if (err && typeof err === 'object') {
    const payload = err as BridgeErrorPayload;
    const message = safeString(payload.message) ?? '后端调用失败';
    const code = safeString(payload.code);
    return new Error(code ? `[${code}] ${message}` : message);
  }

  return new Error(String(err));
}

export async function invokeCommand<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (!inTauri()) {
    throw new Error('未连接 Tauri 后端（浏览器预览模式）');
  }
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    throw normalizeError(err);
  }
}

export async function subscribeEvent<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  if (!inTauri()) {
    throw new Error('未连接 Tauri 后端（浏览器预览模式）');
  }
  try {
    return await listen<T>(event, (evt) => handler(evt.payload));
  } catch (err) {
    throw normalizeError(err);
  }
}
