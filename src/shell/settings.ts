import type { Bridge } from '../bridge';

export interface SettingsDialog {
  open(): void;
  destroy(): void;
}

const LOGO_ICON = `
  <svg width="44" height="44" viewBox="0 0 44 44" fill="none" aria-hidden="true">
    <rect width="44" height="44" rx="12" fill="#3F596F" />
    <path d="M22 11.2 32 16.6v11L22 32.8 12 27.6v-11L22 11.2Z" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round" />
    <path d="M12 16.6 22 22l10-5.4M22 22v10.8" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round" />
  </svg>
`;

const INFO_ICON = `
  <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <g stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="9" cy="9" r="6.4" />
      <path d="M9 8.4v3.9M9 5.7v.2" />
    </g>
  </svg>
`;

const CLOSE_ICON = `
  <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <path d="M4.5 4.5l9 9M13.5 4.5l-9 9" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
  </svg>
`;

function addRow(box: HTMLElement, label: string, value: string, mono = false): void {
  const row = document.createElement('div');
  row.className = 'settings-row';
  const key = document.createElement('span');
  key.className = 'k';
  key.textContent = label;
  const val = document.createElement('span');
  val.className = 'v' + (mono ? ' is-mono' : '');
  val.textContent = value;
  row.append(key, val);
  box.append(row);
}

function capitalize(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

export function createSettingsDialog(root: HTMLElement, bridge: Bridge): SettingsDialog {
  const overlay = document.createElement('div');
  overlay.className = 'settings-modal is-hidden';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'settings-title');
  overlay.innerHTML = `
    <div class="settings-panel">
      <header class="settings-head">
        <h2 id="settings-title">设置</h2>
        <button type="button" class="settings-close" data-settings-close aria-label="关闭设置">${CLOSE_ICON}</button>
      </header>
      <div class="settings-body">
        <nav class="settings-nav" aria-label="设置分类">
          <p class="settings-nav-label">应用</p>
          <button type="button" class="settings-nav-item is-active" aria-current="page">
            ${INFO_ICON}<span>关于</span>
          </button>
          <div class="settings-nav-spacer"></div>
          <p class="settings-nav-note">更多设置项将在后续版本加入</p>
        </nav>
        <section class="settings-content">
          <div class="settings-pane" data-pane="about">
            <div class="settings-about-head">
              <div class="settings-about-id">
                <div class="settings-app-icon">${LOGO_ICON}</div>
                <div class="settings-about-title">
                  <strong id="settings-app-name">OfficeBox</strong>
                  <span>办公盒子 · 桌面工具箱</span>
                </div>
              </div>
              <div class="settings-tags">
                <span class="settings-tag" id="settings-app-version">v—</span>
                <span class="settings-tag is-neutral" id="settings-mode">—</span>
              </div>
            </div>
            <p class="settings-desc">基于 Tauri 2 重构的跨平台办公工具箱：Rust 后端 + 系统 WebView，安装包小、启动快，模块独立挂载。</p>
            <h3 class="settings-section-title">编译信息</h3>
            <div class="settings-kv" id="settings-about-rows"></div>
            <p class="settings-foot">
              <span class="settings-foot-dot"></span>
              <span>编译信息由 build.rs 在编译时注入，通过 app_info 返回</span>
            </p>
          </div>
        </section>
      </div>
    </div>
  `;
  root.append(overlay);

  const nameEl = overlay.querySelector<HTMLElement>('#settings-app-name');
  const versionEl = overlay.querySelector<HTMLElement>('#settings-app-version');
  const modeEl = overlay.querySelector<HTMLElement>('#settings-mode');
  const rowsEl = overlay.querySelector<HTMLElement>('#settings-about-rows');

  let disposed = false;

  function close(): void {
    overlay.classList.add('is-hidden');
  }

  function onKeydown(evt: KeyboardEvent): void {
    if (evt.key === 'Escape' && !overlay.classList.contains('is-hidden')) close();
  }

  overlay.addEventListener('click', (evt) => {
    const target = evt.target as HTMLElement | null;
    if (target === overlay || target?.closest('[data-settings-close]')) close();
  });
  document.addEventListener('keydown', onKeydown);

  async function renderAbout(): Promise<void> {
    if (!rowsEl) return;
    rowsEl.replaceChildren();
    if (nameEl) nameEl.textContent = 'OfficeBox';
    if (versionEl) versionEl.textContent = 'v—';
    if (modeEl) {
      modeEl.textContent = '—';
      modeEl.className = 'settings-tag is-neutral';
    }

    if (bridge.runtime === 'preview') {
      if (modeEl) modeEl.textContent = '浏览器预览';
      addRow(rowsEl, '运行模式', '浏览器预览（未连接 Tauri 后端）');
      addRow(rowsEl, '编译信息', '通过安装包或 tauri:dev 启动后显示', true);
      addRow(rowsEl, '前端技术栈', 'Vite + TypeScript');
      return;
    }

    try {
      const info = await bridge.appInfo();
      if (disposed) return;
      if (nameEl) nameEl.textContent = info.name || 'OfficeBox';
      if (versionEl) versionEl.textContent = `v${info.version}`;
      if (modeEl) {
        modeEl.textContent = info.debug ? 'Debug' : 'Release';
        modeEl.className = info.debug ? 'settings-tag is-debug' : 'settings-tag is-neutral';
      }
      const commit = (info.gitCommit || '').trim();
      addRow(rowsEl, '应用版本', `v${info.version}`);
      addRow(rowsEl, 'Git 提交', commit ? commit.slice(0, 7) : 'unknown', true);
      addRow(rowsEl, '编译时间', info.buildTime || 'unknown', true);
      addRow(rowsEl, '构建配置', info.debug ? 'Debug（开发调试）' : 'Release（正式构建）');
      addRow(rowsEl, '目标平台', `${capitalize(info.platform)} · ${info.arch}`, true);
      addRow(rowsEl, 'Tauri 版本', info.tauriVersion || 'unknown', true);
      addRow(rowsEl, 'Rust 编译链', info.rustVersion || 'unknown', true);
      addRow(rowsEl, '权限方式', '启动时 UAC 提权（requireAdministrator）');
    } catch (err) {
      if (disposed) return;
      if (modeEl) {
        modeEl.textContent = '后端未响应';
        modeEl.className = 'settings-tag is-debug';
      }
      addRow(rowsEl, '读取编译信息失败', err instanceof Error ? err.message : String(err));
    }
  }

  return {
    open() {
      overlay.classList.remove('is-hidden');
      void renderAbout();
    },
    destroy() {
      disposed = true;
      document.removeEventListener('keydown', onKeydown);
      overlay.remove();
    },
  };
}
