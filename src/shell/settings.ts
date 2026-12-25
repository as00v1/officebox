import type { Bridge } from '../bridge';

export interface SettingsDialog {
  open(): void;
  destroy(): void;
}

type SettingsTab = 'about' | 'sdk';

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

const SDK_ICON = `
  <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <g stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M9 2.6 15 6v6l-6 3.4L3 12V6l6-3.4Z" />
      <path d="M3 6l6 3.2L15 6M9 9.2v6.2" />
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
          <button type="button" class="settings-nav-item is-active" data-settings-tab="about">
            ${INFO_ICON}<span>关于</span>
          </button>
          <button type="button" class="settings-nav-item" data-settings-tab="sdk">
            ${SDK_ICON}<span>加密机 SDK</span>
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

          <div class="settings-pane is-hidden" data-pane="sdk">
            <div class="settings-sdk-head">
              <div>
                <h3 class="settings-pane-title">加密机 SDK</h3>
                <p class="settings-desc">选择本机目录导入，文件复制到用户数据目录；不上传，也不随安装包分发。</p>
              </div>
              <span class="settings-tag is-neutral" id="settings-sdk-tag">检测中…</span>
            </div>
            <h3 class="settings-section-title">可选择的目录</h3>
            <div class="settings-kv">
              <div class="settings-row">
                <span class="k">SDK 根目录</span>
                <span class="v">含 hermes/ 与 lib/（旧项目 sdk 目录）</span>
              </div>
              <div class="settings-row">
                <span class="k">hermes 目录</span>
                <span class="v">含 swsoft_engine.dll</span>
              </div>
              <div class="settings-row">
                <span class="k">java-bridge 目录</span>
                <span class="v">含 bridge.jar（选旧项目根目录可一并导入）</span>
              </div>
            </div>
            <h3 class="settings-section-title">当前状态</h3>
            <div class="settings-kv" id="settings-sdk-rows"></div>
            <div class="settings-sdk-actions">
              <button type="button" class="settings-btn primary" id="settings-sdk-import">选择目录导入…</button>
              <button type="button" class="settings-btn" id="settings-sdk-refresh">重新检测</button>
              <button type="button" class="settings-btn" id="settings-sdk-clear">清除已导入</button>
            </div>
            <p class="settings-sdk-msg" id="settings-sdk-msg" hidden></p>
            <p class="settings-foot">
              <span class="settings-foot-dot"></span>
              <span>导入位置：%APPDATA%\\com.officebox.app\\sdk 与 java-bridge；64 位 Java 8+ 可用密钥信封</span>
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

  const sdkTagEl = overlay.querySelector<HTMLElement>('#settings-sdk-tag');
  const sdkRowsEl = overlay.querySelector<HTMLElement>('#settings-sdk-rows');
  const sdkImportBtn = overlay.querySelector<HTMLButtonElement>('#settings-sdk-import');
  const sdkRefreshBtn = overlay.querySelector<HTMLButtonElement>('#settings-sdk-refresh');
  const sdkClearBtn = overlay.querySelector<HTMLButtonElement>('#settings-sdk-clear');
  const sdkMsgEl = overlay.querySelector<HTMLElement>('#settings-sdk-msg');

  const tabs = Array.from(overlay.querySelectorAll<HTMLButtonElement>('[data-settings-tab]'));
  const panes = Array.from(overlay.querySelectorAll<HTMLElement>('[data-pane]'));

  let disposed = false;
  let activeTab: SettingsTab = 'about';
  let sdkBusy = false;
  let clearArmed = false;
  let clearTimer: number | null = null;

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

  function setSdkTag(text: string, tone: 'neutral' | 'ok' | 'error'): void {
    if (!sdkTagEl) return;
    sdkTagEl.textContent = text;
    sdkTagEl.className = `settings-tag is-${tone}`;
  }

  function setSdkMsg(text: string, tone: 'ok' | 'error' | '' = ''): void {
    if (!sdkMsgEl) return;
    if (!text) {
      sdkMsgEl.hidden = true;
      sdkMsgEl.textContent = '';
      sdkMsgEl.dataset.tone = '';
      return;
    }
    sdkMsgEl.hidden = false;
    sdkMsgEl.textContent = text;
    sdkMsgEl.dataset.tone = tone;
  }

  function resetClear(): void {
    clearArmed = false;
    if (clearTimer !== null) {
      window.clearTimeout(clearTimer);
      clearTimer = null;
    }
    if (sdkClearBtn) sdkClearBtn.textContent = '清除已导入';
  }

  function syncButtons(): void {
    const appMode = bridge.runtime === 'tauri';
    const disabled = sdkBusy || !appMode;
    if (sdkImportBtn) {
      sdkImportBtn.disabled = disabled;
      sdkImportBtn.textContent = sdkBusy ? '导入中…' : '选择目录导入…';
    }
    if (sdkRefreshBtn) sdkRefreshBtn.disabled = disabled;
    if (sdkClearBtn) sdkClearBtn.disabled = disabled;
  }

  function notifySdkChanged(): void {
    document.dispatchEvent(new CustomEvent('officebox:sdk-changed'));
  }

  async function renderSdk(): Promise<void> {
    if (!sdkRowsEl) return;
    sdkRowsEl.replaceChildren();
    setSdkMsg('');
    resetClear();
    syncButtons();

    if (bridge.runtime === 'preview') {
      setSdkTag('预览模式', 'neutral');
      addRow(sdkRowsEl, '运行模式', '浏览器预览（未连接 Tauri 后端）');
      addRow(sdkRowsEl, '说明', '请在办公盒子中打开本页导入 SDK', true);
      return;
    }

    setSdkTag('检测中…', 'neutral');
    try {
      const s = await bridge.hermesStatus();
      if (disposed) return;
      setSdkTag(s.ready ? '就绪' : '未就绪', s.ready ? 'ok' : 'error');
      addRow(
        sdkRowsEl,
        'Java 运行时',
        s.java ? `${s.javaVersion || '已检测到'} · 64 位` : '未检测到 64 位 Java',
      );
      addRow(
        sdkRowsEl,
        '加密机 SDK',
        s.sdk ? `已部署（${s.sdkKind === 'dll' ? 'DLL' : 'lib jar'}）` : '未部署',
      );
      addRow(sdkRowsEl, 'SDK 路径', s.sdkPath || '—', true);
      addRow(sdkRowsEl, 'Java 桥', s.bridgeJar || '未找到', true);
      addRow(
        sdkRowsEl,
        s.ready ? '加密机状态' : '未就绪原因',
        s.ready ? s.dll || '可用' : s.reason || '未知',
        !!s.ready,
      );
    } catch (err) {
      if (disposed) return;
      setSdkTag('检测失败', 'error');
      addRow(sdkRowsEl, '错误', err instanceof Error ? err.message : String(err));
    }
  }

  async function importSdk(): Promise<void> {
    if (sdkBusy || bridge.runtime !== 'tauri') return;
    sdkBusy = true;
    setSdkMsg('');
    resetClear();
    syncButtons();
    setSdkTag('等待选择…', 'neutral');
    try {
      const res = await bridge.importSdk();
      if (disposed) return;
      if (res.canceled) {
        await renderSdk();
        setSdkMsg('已取消选择', '');
        return;
      }
      await renderSdk();
      if (res.ok) {
        const sample = res.files.slice(0, 3).join('、');
        const extra = res.files.length > 3 ? ' 等' : '';
        setSdkMsg(
          `已导入 ${res.files.length} 个文件（${sample}${extra}）→ ${res.target}`,
          'ok',
        );
        notifySdkChanged();
      } else {
        setSdkMsg(res.error || '导入失败', 'error');
      }
    } catch (err) {
      if (disposed) return;
      setSdkMsg(`导入失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      await renderSdk();
      setSdkMsg(`导入失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      sdkBusy = false;
      syncButtons();
    }
  }

  async function clearSdk(): Promise<void> {
    if (sdkBusy || bridge.runtime !== 'tauri') return;
    if (!clearArmed) {
      clearArmed = true;
      if (sdkClearBtn) sdkClearBtn.textContent = '再次点击确认清除';
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      clearTimer = window.setTimeout(() => resetClear(), 3000);
      return;
    }
    resetClear();
    sdkBusy = true;
    syncButtons();
    try {
      const res = await bridge.clearSdk();
      if (disposed) return;
      await renderSdk();
      if (res.ok) {
        setSdkMsg(res.removed ? `已清除 ${res.target}` : '没有已导入的 SDK', 'ok');
        notifySdkChanged();
      } else {
        setSdkMsg(res.error || '清除失败', 'error');
      }
    } catch (err) {
      if (disposed) return;
      await renderSdk();
      setSdkMsg(`清除失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      sdkBusy = false;
      syncButtons();
    }
  }

  sdkImportBtn?.addEventListener('click', () => void importSdk());
  sdkRefreshBtn?.addEventListener('click', () => void renderSdk());
  sdkClearBtn?.addEventListener('click', () => void clearSdk());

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

  function showTab(tab: SettingsTab): void {
    activeTab = tab;
    for (const item of tabs) {
      item.classList.toggle('is-active', item.dataset.settingsTab === tab);
    }
    for (const pane of panes) {
      pane.classList.toggle('is-hidden', pane.dataset.pane !== tab);
    }
    if (tab === 'sdk') void renderSdk();
    else void renderAbout();
  }

  for (const item of tabs) {
    item.addEventListener('click', () => {
      const next = item.dataset.settingsTab === 'sdk' ? 'sdk' : 'about';
      if (next !== activeTab) showTab(next);
    });
  }

  return {
    open() {
      overlay.classList.remove('is-hidden');
      resetClear();
      showTab(activeTab);
    },
    destroy() {
      disposed = true;
      resetClear();
      document.removeEventListener('keydown', onKeydown);
      overlay.remove();
    },
  };
}
