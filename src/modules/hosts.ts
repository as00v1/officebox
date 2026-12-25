import '../styles/tools.css';
import type { HostEntry } from '../bridge';
import type { AppModule } from '../shell/contracts';
import { toast } from './shared';

const MARK_BEGIN = '# ===== OfficeToolbox-Begin =====';
const MARK_END = '# ===== OfficeToolbox-End =====';

function q<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`缺少元素 ${selector}`);
  return el;
}

/** 从 hosts 全文里解析受管区段（OfficeToolbox-Begin ~ End）内的映射 */
function parseManaged(content: string): HostEntry[] {
  const start = content.indexOf(MARK_BEGIN);
  const end = content.indexOf(MARK_END);
  if (start < 0 || end < 0 || end <= start) return [];
  const body = content.slice(start + MARK_BEGIN.length, end);
  const entries: HostEntry[] = [];
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const [ip, host] = line.split(/\s+/);
    if (ip && host) entries.push({ ip, host });
  }
  return entries;
}

export const hostsModule: AppModule = {
  id: 'hosts',
  title: 'Hosts 管理',
  summary: '维护 hosts 受管映射，支持应用与备份还原',

  async mount({ bridge, container, runtime, onCleanup }) {
    container.innerHTML = `
      <section class="page tool-page">
        <header class="page-head">
          <p class="eyebrow">工具 · HOSTS</p>
          <h1>Hosts 管理</h1>
          <p class="lede">维护 hosts 受管区段中的域名映射，应用前自动备份，可随时还原。</p>
        </header>

        <article class="card tool-card">
          <div class="card-head">
            <h2>受管条目</h2>
            <div class="tool-actions">
              <span class="tool-chip" id="hosts-count">0 条</span>
              <button id="hosts-btn-add" type="button" class="tool-btn ghost">添加一行</button>
              <button id="hosts-btn-reload" type="button" class="tool-btn ghost">重新读取</button>
              <button id="hosts-btn-restore" type="button" class="tool-btn ghost">恢复备份</button>
              <button id="hosts-btn-apply" type="button" class="tool-btn primary">应用到 hosts</button>
            </div>
          </div>
          <div id="hosts-rows" class="hosts-editor"></div>
          <p class="tool-hint">
            仅替换 hosts 中 <code>OfficeToolbox-Begin ~ End</code> 之间的受管区段，其它行原样保留；
            每次应用前自动备份，保留最近 10 份。
          </p>
        </article>

        <article class="card tool-card">
          <div class="card-head">
            <h2>当前 hosts</h2>
            <span class="tool-chip" id="hosts-status">读取中…</span>
          </div>
          <pre id="hosts-preview" class="hosts-preview"></pre>
        </article>
      </section>
    `;

    const rowsBox = q<HTMLElement>(container, '#hosts-rows');
    const preview = q<HTMLElement>(container, '#hosts-preview');
    const status = q<HTMLElement>(container, '#hosts-status');
    const countEl = q<HTMLElement>(container, '#hosts-count');
    const btnAdd = q<HTMLButtonElement>(container, '#hosts-btn-add');
    const btnReload = q<HTMLButtonElement>(container, '#hosts-btn-reload');
    const btnRestore = q<HTMLButtonElement>(container, '#hosts-btn-restore');
    const btnApply = q<HTMLButtonElement>(container, '#hosts-btn-apply');

    const writable = runtime.mode === 'tauri';
    let disposed = false;
    let busy = false;

    function setBusy(next: boolean): void {
      busy = next;
      btnApply.disabled = next || !writable;
      btnRestore.disabled = next || !writable;
      btnReload.disabled = next || !writable;
    }

    function updateCount(): void {
      const n = rowsBox.querySelectorAll('.hosts-row').length;
      countEl.textContent = `${n} 条`;
    }

    function renderEmpty(): void {
      const empty = document.createElement('div');
      empty.className = 'hosts-empty';
      empty.textContent = '暂无受管条目，点击「添加一行」添加域名映射';
      rowsBox.replaceChildren(empty);
      updateCount();
    }

    function updateEmptyState(): void {
      const empty = rowsBox.querySelector('.hosts-empty');
      const hasRows = rowsBox.querySelector('.hosts-row') !== null;
      if (hasRows && empty) empty.remove();
      if (!hasRows && !empty) renderEmpty();
      updateCount();
    }

    function addRow(entry?: HostEntry): void {
      rowsBox.querySelector('.hosts-empty')?.remove();
      const row = document.createElement('div');
      row.className = 'hosts-row';

      const ipInput = document.createElement('input');
      ipInput.type = 'text';
      ipInput.className = 'tool-input is-mono';
      ipInput.placeholder = 'IP，如 10.0.0.1';
      ipInput.spellcheck = false;
      ipInput.value = entry?.ip ?? '';

      const hostInput = document.createElement('input');
      hostInput.type = 'text';
      hostInput.className = 'tool-input is-mono';
      hostInput.placeholder = '域名，如 example.internal';
      hostInput.spellcheck = false;
      hostInput.value = entry?.host ?? '';

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'tool-btn ghost';
      remove.title = '删除该行';
      remove.setAttribute('aria-label', '删除该行');
      remove.textContent = '×';
      remove.addEventListener('click', () => {
        row.remove();
        updateEmptyState();
      });

      row.append(ipInput, hostInput, remove);
      rowsBox.appendChild(row);
      updateCount();
      if (!entry) ipInput.focus();
    }

    function collectEntries(): HostEntry[] {
      const entries: HostEntry[] = [];
      const rows = rowsBox.querySelectorAll<HTMLElement>('.hosts-row');
      let incomplete = 0;
      for (const row of rows) {
        const inputs = row.querySelectorAll<HTMLInputElement>('input');
        const ip = inputs[0]?.value.trim() ?? '';
        const host = inputs[1]?.value.trim() ?? '';
        if (!ip && !host) continue;
        if (!ip || !host) {
          incomplete++;
          continue;
        }
        entries.push({ ip, host });
      }
      if (incomplete > 0) throw new Error(`有 ${incomplete} 行只填了 IP 或域名，请补全或删除`);
      return entries;
    }

    function setStatus(text: string, tone: 'ok' | 'error' | '' = ''): void {
      status.textContent = text;
      status.classList.toggle('tool-error', tone === 'error');
    }

    async function loadHosts(): Promise<void> {
      try {
        const content = await bridge.readHosts();
        if (disposed) return;
        preview.textContent = content || '（hosts 为空）';
        const entries = parseManaged(content);
        rowsBox.replaceChildren();
        if (entries.length === 0) renderEmpty();
        else for (const entry of entries) addRow(entry);
        setStatus('已读取');
      } catch (err) {
        if (disposed) return;
        setStatus('读取失败', 'error');
        toast(`读取 hosts 失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    }

    async function applyHosts(): Promise<void> {
      let entries: HostEntry[];
      try {
        entries = collectEntries();
      } catch (err) {
        toast(err instanceof Error ? err.message : String(err), 'error');
        return;
      }
      if (entries.length === 0) {
        toast('请至少填写一条完整的 IP + 域名映射', 'error');
        return;
      }
      if (busy) return;
      setBusy(true);
      try {
        const count = await bridge.applyHosts(entries);
        if (disposed) return;
        toast(`已写入 ${count} 条受管记录`, 'ok');
        await loadHosts();
      } catch (err) {
        if (disposed) return;
        toast(`应用失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      } finally {
        if (!disposed) setBusy(false);
      }
    }

    async function restoreHosts(): Promise<void> {
      if (busy) return;
      setBusy(true);
      try {
        const path = await bridge.restoreHosts();
        if (disposed) return;
        toast(`已还原 hosts（备份：${path}）`, 'ok');
        await loadHosts();
      } catch (err) {
        if (disposed) return;
        toast(`还原失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      } finally {
        if (!disposed) setBusy(false);
      }
    }

    btnAdd.addEventListener('click', () => addRow());
    btnReload.addEventListener('click', () => {
      if (!busy) void loadHosts();
    });
    btnRestore.addEventListener('click', () => void restoreHosts());
    btnApply.addEventListener('click', () => void applyHosts());

    onCleanup(() => {
      disposed = true;
    });

    if (!writable) {
      renderEmpty();
      setStatus('浏览器预览模式');
      preview.textContent = '未连接 Tauri 后端，无法读写 hosts 文件。';
      setBusy(true);
      return;
    }

    await loadHosts();
  },
};
