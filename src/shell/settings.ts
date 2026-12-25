import type { Bridge } from '../bridge';

export interface SettingsDialog {
  open(): void;
  destroy(): void;
}

function addRow(dl: HTMLDListElement, label: string, value: string): void {
  const row = document.createElement('div');
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  dd.textContent = value;
  row.append(dt, dd);
  dl.append(row);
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
        <button type="button" class="settings-close" data-settings-close aria-label="关闭设置">×</button>
      </header>
      <div class="settings-body">
        <nav class="settings-nav" aria-label="设置分类">
          <button type="button" class="settings-nav-item is-active" data-settings-tab="about">关于</button>
        </nav>
        <section class="settings-content">
          <div class="settings-about-head">
            <div class="settings-about-title">
              <strong id="settings-app-name">办公盒子</strong>
              <span id="settings-app-version">版本 —</span>
            </div>
            <span class="settings-badge" id="settings-mode">—</span>
          </div>
          <p class="settings-desc">Tauri 2 桌面端 · 编译与运行环境信息</p>
          <h3 class="settings-section-title">编译信息</h3>
          <dl class="kv settings-kv" id="settings-about-rows"></dl>
        </section>
      </div>
    </div>
  `;
  root.append(overlay);

  const nameEl = overlay.querySelector<HTMLElement>('#settings-app-name');
  const versionEl = overlay.querySelector<HTMLElement>('#settings-app-version');
  const modeEl = overlay.querySelector<HTMLElement>('#settings-mode');
  const rowsEl = overlay.querySelector<HTMLDListElement>('#settings-about-rows');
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
    if (nameEl) nameEl.textContent = '办公盒子';
    if (versionEl) versionEl.textContent = '版本 —';
    if (modeEl) modeEl.textContent = '读取中…';

    if (bridge.runtime === 'preview') {
      if (modeEl) modeEl.textContent = '浏览器预览';
      addRow(rowsEl, '运行模式', '浏览器预览（未连接 Tauri 后端）');
      addRow(rowsEl, '编译信息', '通过安装包或 tauri:dev 启动后显示');
      addRow(rowsEl, '前端技术栈', 'Vite + TypeScript');
      return;
    }

    try {
      const info = await bridge.appInfo();
      if (disposed) return;
      if (nameEl) nameEl.textContent = info.name || 'OfficeBox';
      if (versionEl) versionEl.textContent = `版本 ${info.version}`;
      if (modeEl) {
        modeEl.textContent = info.debug ? 'debug 调试构建' : 'release 正式构建';
        modeEl.classList.toggle('is-debug', info.debug);
      }
      addRow(rowsEl, '应用版本', `${info.name} ${info.version}`);
      addRow(rowsEl, 'Git 提交', info.gitCommit || 'unknown');
      addRow(rowsEl, '编译时间', info.buildTime || 'unknown');
      addRow(rowsEl, '构建配置', info.debug ? 'debug（开发调试）' : 'release（正式构建）');
      addRow(rowsEl, '目标平台', `${info.platform} / ${info.arch}`);
      addRow(rowsEl, 'Tauri 版本', info.tauriVersion || 'unknown');
      addRow(rowsEl, 'Rust 编译链', info.rustVersion || 'unknown');
      addRow(rowsEl, '管理员权限', '启动时由程序清单申请（requireAdministrator）');
    } catch (err) {
      if (disposed) return;
      if (modeEl) modeEl.textContent = '后端未响应';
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
