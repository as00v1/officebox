import { bridge } from '../bridge';
import { modules } from '../modules';
import type { RuntimeSnapshot } from './contracts';
import { createLayout } from './layout';
import { createRouter } from './router';
import { createSettingsDialog } from './settings';

async function detectRuntime(): Promise<{
  snapshot: RuntimeSnapshot;
  versionLabel: string | null;
}> {
  if (bridge.runtime === 'preview') {
    return {
      snapshot: { mode: 'preview', label: '浏览器预览', backendReachable: false },
      versionLabel: '浏览器预览',
    };
  }

  try {
    const info = await bridge.appInfo();
    return {
      snapshot: { mode: 'tauri', label: 'Tauri 后端已连接', backendReachable: true },
      versionLabel: `v${info.version} · Tauri 2`,
    };
  } catch (err) {
    console.error('[shell] 后端探测失败', err);
    return {
      snapshot: { mode: 'tauri', label: '后端未响应', backendReachable: false },
      versionLabel: null,
    };
  }
}

export async function bootstrap(root: HTMLElement): Promise<void> {
  let openSettings: () => void = () => undefined;
  const layout = createLayout(root, modules, {
    onOpenSettings: () => openSettings(),
  });
  // 必须晚于 createLayout：后者会清空 root 并重建壳层
  const settings = createSettingsDialog(root, bridge);
  openSettings = () => settings.open();
  document.addEventListener('officebox:open-settings', () => settings.open());

  const { snapshot, versionLabel } = await detectRuntime();
  layout.setVersion(versionLabel);

  if (snapshot.mode === 'tauri') {
    bridge
      .isAdmin()
      .then((admin) => layout.setAdmin(admin))
      .catch(() => layout.setAdmin(null));
  }

  const router = createRouter({
    modules,
    outlet: layout.outlet,
    bridge,
    runtime: snapshot,
    onActivate: (module) => layout.setActive(module),
  });
  router.start();
}
