import type { Bridge } from '../bridge';
import type { AppModule, ModuleContext, RuntimeSnapshot } from './contracts';

export interface RouterOptions {
  modules: readonly AppModule[];
  outlet: HTMLElement;
  bridge: Bridge;
  runtime: RuntimeSnapshot;
  onActivate(module: AppModule): void;
}

export interface Router {
  start(): void;
  dispose(): void;
}

function runSafely(task: () => void, label: string): void {
  try {
    task();
  } catch (err) {
    console.error(`[shell] ${label} 失败`, err);
  }
}

function parseHash(): string {
  return window.location.hash.replace(/^#\/?/, '').trim();
}

export function createRouter(options: RouterOptions): Router {
  const { modules, outlet, bridge, runtime, onActivate } = options;

  let active: AppModule | null = null;
  let cleanups: Array<() => void> = [];
  let sequence = 0;
  let started = false;

  const teardown = (): void => {
    if (active?.unmount) runSafely(active.unmount, `unmount(${active.id})`);
    active = null;
    for (const dispose of cleanups.splice(0).reverse()) {
      runSafely(dispose, 'cleanup');
    }
  };

  const renderFailure = (module: AppModule, err: unknown): void => {
    const panel = document.createElement('div');
    panel.className = 'card error-card';
    const message = err instanceof Error ? err.message : String(err);
    panel.textContent = `模块「${module.title}」加载失败：${message}`;
    outlet.replaceChildren(panel);
  };

  const activate = async (module: AppModule): Promise<void> => {
    teardown();
    const seq = ++sequence;
    active = module;
    outlet.replaceChildren();
    onActivate(module);

    const context: ModuleContext = {
      bridge,
      container: outlet,
      runtime,
      onCleanup: (dispose) => {
        if (seq === sequence) cleanups.push(dispose);
        else runSafely(dispose, 'late cleanup');
      },
    };

    try {
      await module.mount(context);
    } catch (err) {
      if (seq !== sequence) return;
      teardown();
      renderFailure(module, err);
    }
  };

  const resolve = (): AppModule | null => {
    const id = parseHash();
    return modules.find((m) => m.id === id) ?? modules[0] ?? null;
  };

  const handleHashChange = (): void => {
    const module = resolve();
    if (!module) return;
    void activate(module);
  };

  return {
    start() {
      if (started) return;
      started = true;
      window.addEventListener('hashchange', handleHashChange);

      const first = resolve();
      if (!first) {
        const empty = document.createElement('div');
        empty.className = 'card';
        empty.textContent = '尚未注册任何模块';
        outlet.replaceChildren(empty);
        return;
      }
      if (!parseHash()) {
        window.history.replaceState(null, '', `#/${first.id}`);
      }
      void activate(first);
    },

    dispose() {
      window.removeEventListener('hashchange', handleHashChange);
      started = false;
      sequence += 1;
      teardown();
      outlet.replaceChildren();
    },
  };
}
