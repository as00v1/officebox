import type { AppModule } from '../shell/contracts';

const migratedModules = ['网络切换', 'Docker'];

const plannedModules = [
  'Hosts 管理',
  '容器运维',
  'API 模拟',
  '报文格式化',
  '正则测试',
  '二维码',
  'Java 检测',
];

function formatUptime(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

function renderRows(dl: HTMLDListElement, rows: Array<[string, string]>): void {
  dl.replaceChildren();
  for (const [label, value] of rows) {
    const row = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = value;
    row.append(dt, dd);
    dl.append(row);
  }
}

export const overviewModule: AppModule = {
  id: 'overview',
  title: '概览',
  summary: '框架状态与运行时自检',

  async mount({ bridge, container, runtime, onCleanup }) {
    container.innerHTML = `
      <section class="page">
        <header class="page-head">
          <p class="eyebrow">Tauri 2 全新架构</p>
          <h1>框架已就绪</h1>
          <p class="lede">壳层、桥接与模块边界已稳定，业务功能按模块逐步迁移。</p>
        </header>

        <div class="grid">
          <article class="card span-2">
            <div class="card-head">
              <h2>运行时自检</h2>
              <span class="badge badge-pending" id="bridge-state">检测中</span>
            </div>
            <dl class="kv" id="runtime-info"></dl>
          </article>

          <article class="card">
            <div class="card-head">
              <h2>架构边界</h2>
            </div>
            <ul class="guidelines">
              <li>页面只通过 <code>src/bridge</code> 访问后端</li>
              <li>Rust 命令保持薄，系统能力落 <code>src-tauri/src/services</code></li>
              <li>功能按模块注册，独立挂载与逆序清理</li>
              <li>管理员权限由程序清单在启动时直接申请（UAC），无需重启进程</li>
            </ul>
          </article>

          <article class="card">
            <div class="card-head">
              <h2>待迁移模块</h2>
              <span class="muted">${migratedModules.length} / ${migratedModules.length + plannedModules.length} 已迁移</span>
            </div>
            <div class="chips" id="planned-modules"></div>
          </article>
        </div>
      </section>
    `;

    const dl = container.querySelector<HTMLDListElement>('#runtime-info');
    const stateEl = container.querySelector<HTMLElement>('#bridge-state');
    const chips = container.querySelector<HTMLElement>('#planned-modules');
    if (!dl || !stateEl || !chips) return;

    for (const name of plannedModules) {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.textContent = name;
      chips.append(chip);
    }

    let disposed = false;
    onCleanup(() => {
      disposed = true;
    });

    if (runtime.mode === 'preview') {
      stateEl.textContent = '浏览器预览模式';
      stateEl.className = 'badge badge-warn';
      renderRows(dl, [
        ['运行环境', '浏览器（未连接 Tauri 后端）'],
        ['后端桥接', '预览模式下不可用'],
        ['前端构建', 'Vite + TypeScript'],
        ['启动方式', 'npm run tauri:dev'],
      ]);
      return;
    }

    try {
      const info = await bridge.appInfo();
      const pong = await bridge.ping('officebox');
      if (disposed) return;

      stateEl.textContent = 'Tauri 后端已连接';
      stateEl.className = 'badge badge-ok';
      renderRows(dl, [
        ['运行环境', `${info.platform} / ${info.arch}${info.debug ? ' · debug' : ''}`],
        ['应用版本', `${info.name} ${info.version}`],
        ['桥接通道', `invoke 往返正常（${pong}）`],
        ['进程运行', formatUptime(info.uptimeMs)],
      ]);
    } catch (err) {
      if (disposed) return;
      stateEl.textContent = '后端未响应';
      stateEl.className = 'badge badge-warn';
      renderRows(dl, [
        ['运行环境', `${runtime.mode === 'tauri' ? 'Tauri WebView' : '浏览器'}`],
        ['后端桥接', err instanceof Error ? err.message : String(err)],
        ['前端构建', 'Vite + TypeScript'],
        ['排查建议', '重新执行 npm run tauri:dev'],
      ]);
    }
  },
};
