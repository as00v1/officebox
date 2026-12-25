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
      versionLabel: null,
    };
  }

  try {
    const info = await bridge.appInfo();
    return {
      snapshot: { mode: 'tauri', label: 'Tauri 后端已连接', backendReachable: true },
      versionLabel: `${info.name} ${info.version}`,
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
  const settings = createSettingsDialog(root, bridge);
  const layout = createLayout(root, modules, {
    onOpenSettings: () => settings.open(),
  });
  const { snapshot, versionLabel } = await detectRuntime();
  layout.setVersion(versionLabel);

  const router = createRouter({
    modules,
    outlet: layout.outlet,
    bridge,
    runtime: snapshot,
    onActivate: (module) => layout.setActive(module),
  });
  router.start();
}
