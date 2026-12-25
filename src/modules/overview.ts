import '../styles/overview.css';
import type { AppModule } from '../shell/contracts';

const migratedModules = ['网络切换', 'Docker', 'Hosts 管理', '报文格式化', '正则测试', '二维码', 'SM4 加解密'];
const plannedModules = ['容器运维', 'API 模拟', 'Java 检测'];
const allModules = [...migratedModules, ...plannedModules];

const ICONS: Record<string, string> = {
  network:
    '<circle cx="9" cy="9" r="6.4"/><path d="M2.6 9h12.8M9 2.6c1.9 1.8 2.9 3.9 2.9 6.4s-1 4.6-2.9 6.4c-1.9-1.8-2.9-3.9-2.9-6.4s1-4.6 2.9-6.4Z"/>',
  docker:
    '<path d="M2.8 6.6 9 3l6.2 3.6v4.9L9 15.1l-6.2-3.6Z"/><path d="M2.8 6.6 9 10.2l6.2-3.6M9 10.2v4.9"/>',
  settings:
    '<circle cx="9" cy="9" r="2.4"/><path d="M9 2v2.1M9 13.9V16M2 9h2.1M13.9 9H16M4 4l1.5 1.5M12.5 12.5 14 14M14 4l-1.5 1.5M5.5 12.5 4 14"/>',
  arrow: '<path d="M4 9h10M10 4.8 14.2 9 10 13.2"/>',
};

const SHIELD_ICON = `
  <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden="true">
    <rect width="40" height="40" rx="12" fill="#FFFFFF" />
    <path d="M20 12.5 25.8 14.8v4.3c0 3.1-2.2 5.6-5.8 6.9-3.6-1.3-5.8-3.8-5.8-6.9v-4.3L20 12.5Z" stroke="#2F4659" stroke-width="1.5" stroke-linejoin="round" />
    <path d="m17.3 19.3 2 2 3.6-3.8" stroke="#2F4659" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
`;

function iconSvg(key: string, size = 18): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 18 18" fill="none" aria-hidden="true"><g stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${ICONS[key]}</g></svg>`;
}

function formatUptime(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

function renderCells(box: HTMLElement, rows: Array<[string, string, boolean?]>): void {
  box.replaceChildren();
  for (const [label, value, mono] of rows) {
    const cell = document.createElement('div');
    cell.className = 'ov-cell';
    const labelEl = document.createElement('span');
    labelEl.className = 'ov-cell-label';
    labelEl.textContent = label;
    const valueEl = document.createElement('span');
    valueEl.className = 'ov-cell-value' + (mono ? ' is-mono' : '');
    valueEl.textContent = value;
    cell.append(labelEl, valueEl);
    box.append(cell);
  }
}

export const overviewModule: AppModule = {
  id: 'overview',
  title: '概览',
  summary: '框架状态与运行时自检',

  async mount({ bridge, container, runtime, onCleanup }) {
    const progress = Math.round((migratedModules.length / allModules.length) * 100);

    container.innerHTML = `
      <section class="page ov-page">
        <header class="page-head">
          <p class="eyebrow">工作台 · 概览</p>
          <h1>框架已就绪</h1>
          <p class="lede">壳层、桥接与模块边界已稳定，业务功能按模块逐步迁移。</p>
        </header>

        <div class="ov-row ov-row-top">
          <article class="card ov-card ov-check">
            <div class="card-head">
              <h2>运行时自检</h2>
              <span class="badge badge-pending" id="bridge-state">检测中</span>
            </div>
            <div class="ov-check-grid" id="runtime-info"></div>
            <p class="ov-note">数据来自 bridge.appInfo() 与 bridge.ping() 的往返结果</p>
          </article>

          <article class="ov-status" id="ov-status-card">
            <p class="ov-status-label">系统状态</p>
            <div class="ov-status-icon">${SHIELD_ICON}</div>
            <p class="ov-status-main" id="ov-status-main">检测中…</p>
            <p class="ov-status-desc" id="ov-status-desc">正在检测后端桥接与自检通道</p>
            <div class="ov-status-spacer"></div>
            <p class="ov-status-env">Tauri 2 · WebView2 · NSIS 安装包</p>
          </article>
        </div>

        <div class="ov-row ov-row-mid">
          <article class="card ov-card ov-rules">
            <div class="card-head">
              <h2>架构边界</h2>
              <span class="muted">4 条约束</span>
            </div>
            <ol class="ov-rules-list">
              <li><span class="ov-num">1</span><span>页面只通过 src/bridge 访问后端</span></li>
              <li><span class="ov-num">2</span><span>Rust 命令保持薄，系统能力下沉到 services</span></li>
              <li><span class="ov-num">3</span><span>功能按模块注册，独立挂载与逆序清理</span></li>
              <li><span class="ov-num">4</span><span>管理员权限由程序清单在启动时申请，无需重启进程</span></li>
            </ol>
          </article>

          <article class="card ov-card ov-progress">
            <div class="card-head">
              <h2>待迁移模块</h2>
              <span class="muted">${migratedModules.length} / ${allModules.length} 已迁移</span>
            </div>
            <div class="ov-track" role="progressbar" aria-valuemin="0" aria-valuemax="${allModules.length}" aria-valuenow="${migratedModules.length}">
              <div class="ov-track-fill" style="width:${progress}%"></div>
            </div>
            <div class="ov-chips" id="planned-modules"></div>
            <div class="ov-status-spacer"></div>
            <p class="ov-note">纯前端工具已全部迁移；容器运维、API 模拟与 Java 检测依赖后端能力，按顺序推进。</p>
          </article>
        </div>

        <div class="ov-quick">
          <button type="button" class="ov-quick-item" data-goto="network">
            <span class="ov-quick-icon">${iconSvg('network')}</span>
            <span class="ov-quick-text">
              <strong>网络切换</strong>
              <span>IP / DNS / Hosts 一键切换</span>
            </span>
            <span class="ov-quick-arrow">${iconSvg('arrow', 16)}</span>
          </button>
          <button type="button" class="ov-quick-item" data-goto="docker">
            <span class="ov-quick-icon">${iconSvg('docker')}</span>
            <span class="ov-quick-text">
              <strong>Docker 工具</strong>
              <span>服务启停与镜像同步</span>
            </span>
            <span class="ov-quick-arrow">${iconSvg('arrow', 16)}</span>
          </button>
          <button type="button" class="ov-quick-item" data-open-settings>
            <span class="ov-quick-icon">${iconSvg('settings')}</span>
            <span class="ov-quick-text">
              <strong>设置</strong>
              <span>版本与编译信息</span>
            </span>
            <span class="ov-quick-arrow">${iconSvg('arrow', 16)}</span>
          </button>
        </div>
      </section>
    `;

    const box = container.querySelector<HTMLElement>('#runtime-info');
    const stateEl = container.querySelector<HTMLElement>('#bridge-state');
    const chips = container.querySelector<HTMLElement>('#planned-modules');
    const statusCard = container.querySelector<HTMLElement>('#ov-status-card');
    const statusMain = container.querySelector<HTMLElement>('#ov-status-main');
    const statusDesc = container.querySelector<HTMLElement>('#ov-status-desc');
    if (!box || !stateEl || !chips || !statusCard || !statusMain || !statusDesc) return;

    for (const name of allModules) {
      const chip = document.createElement('span');
      chip.className = 'ov-chip' + (migratedModules.includes(name) ? ' is-migrated' : '');
      chip.textContent = name;
      chips.append(chip);
    }

    for (const button of container.querySelectorAll<HTMLButtonElement>('[data-goto]')) {
      button.addEventListener('click', () => {
        const target = button.dataset.goto;
        if (target) window.location.hash = `#/${target}`;
      });
    }
    container.querySelector('[data-open-settings]')?.addEventListener('click', () => {
      document.dispatchEvent(new CustomEvent('officebox:open-settings'));
    });

    let disposed = false;
    onCleanup(() => {
      disposed = true;
    });

    if (runtime.mode === 'preview') {
      stateEl.textContent = '浏览器预览模式';
      stateEl.className = 'badge badge-warn';
      statusCard.classList.add('is-warn');
      statusMain.textContent = '浏览器预览';
      statusDesc.textContent = '未连接 Tauri 后端，仅展示界面';
      renderCells(box, [
        ['运行环境', '浏览器（未连接 Tauri 后端）', true],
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
      statusMain.textContent = '运行正常';
      statusDesc.textContent = '后端桥接与自检通道均已就绪';
      renderCells(box, [
        [
          '运行环境',
          `${info.platform} · ${info.arch} · ${info.debug ? 'debug' : 'release'}`,
          true,
        ],
        ['应用版本', `${info.name} ${info.version}`],
        ['桥接通道', `invoke 往返正常（${pong}）`],
        ['进程运行', formatUptime(info.uptimeMs)],
      ]);
    } catch (err) {
      if (disposed) return;
      stateEl.textContent = '后端未响应';
      stateEl.className = 'badge badge-warn';
      statusCard.classList.add('is-warn');
      statusMain.textContent = '后端未响应';
      statusDesc.textContent = '桥接自检失败，请重新启动应用';
      renderCells(box, [
        ['运行环境', runtime.mode === 'tauri' ? 'Tauri WebView' : '浏览器', true],
        ['后端桥接', err instanceof Error ? err.message : String(err)],
        ['前端构建', 'Vite + TypeScript'],
        ['排查建议', '重新执行 npm run tauri:dev'],
      ]);
    }
  },
};
