import '../styles/network.css';
import { bridge } from '../bridge';
import type {
  AdapterInfo,
  AdapterSnapshot,
  AppConfig,
  ApplyResult,
  Connectivity,
  HostEntry,
  NetConfig,
  NetworkEnv,
} from '../bridge';
import type { AppModule } from '../shell/contracts';

const DEFAULT_MASK = '255.255.255.0';

interface NetState {
  adapters: AdapterInfo[];
  adapter: string;
  current: NetConfig | null;
  envMatchId: string | null;
  applying: boolean;
  refreshing: boolean;
}

interface Dom {
  adminBanner: HTMLElement;
  btnElevate: HTMLButtonElement;
  adapterSelect: HTMLSelectElement;
  btnRefresh: HTMLButtonElement;
  stEnv: HTMLElement;
  stIp: HTMLElement;
  stMask: HTMLElement;
  stGw: HTMLElement;
  stDns: HTMLElement;
  stMode: HTMLElement;
  btnAddEnv: HTMLButtonElement;
  envList: HTMLElement;
  btnRestoreHosts: HTMLButtonElement;
  hostsPreview: HTMLElement;
  toastStack: HTMLElement;
  modalEnv: HTMLElement;
  envModalTitle: HTMLElement;
  envForm: HTMLFormElement;
  fId: HTMLInputElement;
  fName: HTMLInputElement;
  fAdapter: HTMLSelectElement;
  fIp: HTMLInputElement;
  fMask: HTMLInputElement;
  fGateway: HTMLInputElement;
  fDns1: HTMLInputElement;
  fDns2: HTMLInputElement;
  fBox: HTMLInputElement;
  fHosts: HTMLTextAreaElement;
  modalConfirm: HTMLElement;
  confirmTitle: HTMLElement;
  confirmBody: HTMLElement;
  confirmOk: HTMLButtonElement;
  modalBox: HTMLElement;
  boxLabel: HTMLElement;
  boxConfigStatus: HTMLElement;
  boxHostsStatus: HTMLElement;
  boxCheckStatus: HTMLElement;
  boxCheckDetail: HTMLElement;
}

function q<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`页面缺少元素：${selector}`);
  return el;
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function escHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isValidIp(value: string): boolean {
  const parts = value.trim().split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    return n >= 0 && n <= 255;
  });
}

function maskToPrefix(mask: string): number {
  const parts = mask.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return 24;
  }
  let bits = 0;
  let seenZero = false;
  for (const part of parts) {
    for (let i = 7; i >= 0; i -= 1) {
      const bit = (part >> i) & 1;
      if (bit === 0) seenZero = true;
      else if (seenZero) return 24;
      else bits += 1;
    }
  }
  return bits;
}

function prefixToMask(prefix: number): string {
  const p = Math.max(0, Math.min(32, prefix));
  if (p === 0) return '0.0.0.0';
  if (p >= 32) return '255.255.255.255';
  const bin = (0xffffffff << (32 - p)) >>> 0;
  return [24, 16, 8, 0].map((shift) => (bin >>> shift) & 0xff).join('.');
}

function parseHosts(text: string): HostEntry[] {
  const out: HostEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const body = raw.split('#')[0]?.trim() ?? '';
    if (!body) continue;
    const parts = body.split(/\s+/);
    const ip = parts[0];
    const host = parts[1];
    if (ip && host) out.push({ ip, host });
  }
  return out;
}

function hostsToText(hosts?: HostEntry[]): string {
  if (!hosts || hosts.length === 0) return '';
  return hosts.map((entry) => `${entry.ip}  ${entry.host}`).join('\n');
}

const PAGE_TEMPLATE = `
  <section class="net-page">
    <header class="page-head">
      <p class="eyebrow">网络切换 · NETWORK</p>
      <h1>网络环境</h1>
      <p class="lede">一键切换 IP / 网关 / DNS，并按环境应用 Hosts 映射。</p>
    </header>

    <div id="net-admin-banner" class="net-banner hidden">
      <span>当前未以管理员身份运行：修改 IP / 网关 / DNS 与 Hosts 需要管理员权限。</span>
      <button id="net-btn-elevate" type="button" class="net-btn ghost">以管理员身份重启</button>
    </div>

    <article class="card net-card">
      <div class="net-card-head">
        <h2>当前网络</h2>
        <div class="net-adapter-row">
          <label class="net-muted-label" for="net-adapter-select">网卡</label>
          <select id="net-adapter-select" class="net-select"></select>
          <button id="net-btn-refresh" type="button" class="net-btn ghost">刷新</button>
        </div>
      </div>
      <div class="net-status-grid">
        <div class="net-status-item"><span class="label">当前环境</span><span class="value env-miss" id="net-st-env">—</span></div>
        <div class="net-status-item"><span class="label">IP 地址</span><span class="value" id="net-st-ip">—</span></div>
        <div class="net-status-item"><span class="label">子网掩码</span><span class="value" id="net-st-mask">—</span></div>
        <div class="net-status-item"><span class="label">网关</span><span class="value" id="net-st-gw">—</span></div>
        <div class="net-status-item"><span class="label">DNS</span><span class="value" id="net-st-dns">—</span></div>
        <div class="net-status-item"><span class="label">地址模式</span><span class="value" id="net-st-mode">—</span></div>
      </div>
    </article>

    <article class="card net-card">
      <div class="net-card-head">
        <h2>网络环境</h2>
        <button id="net-btn-add-env" type="button" class="net-btn primary"><svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M9 3.5v11M3.5 9h11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>新建环境</button>
      </div>
      <div id="net-env-list" class="net-env-list"></div>
    </article>

    <article class="card net-card">
      <div class="net-card-head">
        <h2>Hosts 文件</h2>
        <button id="net-btn-restore-hosts" type="button" class="net-btn ghost"><svg width="13" height="13" viewBox="0 0 18 18" fill="none" aria-hidden="true"><g stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M14.4 9a5.4 5.4 0 1 1-1.6-3.9"/><path d="M14.5 2.8v3h-3"/></g></svg>恢复上次备份</button>
      </div>
      <p class="net-hint">
        切换环境时自动备份原 hosts（保留最近 10 份，位于应用数据目录 backups/），
        仅替换标记区段 <code>OfficeToolbox-Begin ~ End</code> 之间的内容，你自己写入的条目不受影响。
      </p>
      <pre id="net-hosts-preview" class="net-hosts-preview"></pre>
    </article>

    <div id="net-modal-env" class="net-modal hidden" role="dialog" aria-modal="true">
      <div class="net-modal-panel">
        <div class="net-modal-head">
          <h3 id="net-env-modal-title">新建环境</h3>
          <button type="button" class="net-modal-close" data-net-close="env" aria-label="关闭">×</button>
        </div>
        <form id="net-env-form" class="net-modal-body" novalidate>
          <input type="hidden" id="net-f-id" />
          <div class="net-form-grid two">
            <div class="net-field">
              <label for="net-f-name">环境名称 <i>*</i></label>
              <input type="text" id="net-f-name" placeholder="如：办公内网" required />
            </div>
            <div class="net-field">
              <label for="net-f-adapter">目标网卡</label>
              <select id="net-f-adapter"></select>
            </div>
          </div>
          <div class="net-form-grid two">
            <div class="net-field">
              <label for="net-f-ip">IP 地址 <i>*</i></label>
              <input type="text" id="net-f-ip" placeholder="192.168.1.100" required />
            </div>
            <div class="net-field">
              <label for="net-f-mask">子网掩码</label>
              <input type="text" id="net-f-mask" placeholder="255.255.255.0" value="255.255.255.0" />
            </div>
          </div>
          <div class="net-form-grid three">
            <div class="net-field">
              <label for="net-f-gateway">网关</label>
              <input type="text" id="net-f-gateway" placeholder="192.168.1.1" />
            </div>
            <div class="net-field">
              <label for="net-f-dns1">DNS 1</label>
              <input type="text" id="net-f-dns1" placeholder="223.5.5.5" />
            </div>
            <div class="net-field">
              <label for="net-f-dns2">DNS 2</label>
              <input type="text" id="net-f-dns2" placeholder="223.6.6.6" />
            </div>
          </div>
          <div class="net-field">
            <label for="net-f-box">网络盒子档位（可留空，留空则切换后不弹盒子提醒）</label>
            <input type="text" id="net-f-box" placeholder="如：内网档 / 外网档" />
          </div>
          <div class="net-field">
            <label for="net-f-hosts">Hosts 映射（每行一条：IP 空格 域名，可加 # 注释）</label>
            <textarea id="net-f-hosts" rows="5" placeholder="10.10.0.10  oa.example.com&#10;10.10.0.11  git.example.com"></textarea>
          </div>
          <div class="net-modal-foot">
            <button type="button" class="net-btn ghost" data-net-close="env">取消</button>
            <button type="submit" class="net-btn primary">保存</button>
          </div>
        </form>
      </div>
    </div>

    <div id="net-modal-confirm" class="net-modal hidden" role="dialog" aria-modal="true">
      <div class="net-modal-panel narrow">
        <div class="net-modal-head">
          <h3 id="net-confirm-title">确认</h3>
          <button type="button" class="net-modal-close" data-net-close="confirm" aria-label="关闭">×</button>
        </div>
        <div class="net-modal-body">
          <div id="net-confirm-body"></div>
          <div class="net-modal-foot">
            <button type="button" class="net-btn ghost" data-net-close="confirm">取消</button>
            <button type="button" id="net-confirm-ok" class="net-btn primary">确认</button>
          </div>
        </div>
      </div>
    </div>

    <div id="net-modal-box" class="net-modal hidden" role="dialog" aria-modal="true">
      <div class="net-modal-panel narrow box-panel">
        <div class="box-icon">⇄</div>
        <h3>请切换网络盒子</h3>
        <p class="box-tip">网络配置与 Hosts 正在分别应用，请将网络盒子拨到：</p>
        <div id="net-box-label" class="box-label">—</div>
        <div class="box-check">
          <div id="net-box-config-status" class="box-check-status checking">
            <span class="box-check-dot"></span>正在应用网络配置…
          </div>
          <div id="net-box-hosts-status" class="box-check-status checking">
            <span class="box-check-dot"></span>正在应用 Hosts 映射…
          </div>
          <div id="net-box-check-status" class="box-check-status checking">
            <span class="box-check-dot"></span>正在检测网络连通性…
          </div>
          <div id="net-box-check-detail" class="box-check-detail">检测目标：—</div>
        </div>
        <p class="box-note">网络配置与 Hosts 相互独立：网络配置超时后会继续核对实际网卡状态，不会直接判失败。可随时关闭本提示。</p>
        <div class="net-modal-foot center">
          <button type="button" class="net-btn primary" data-net-close="box">我已切换，确认</button>
        </div>
      </div>
    </div>

    <div id="net-toast-stack" class="net-toast-stack" aria-live="polite"></div>
  </section>
`;

export const networkModule: AppModule = {
  id: 'network',
  title: '网络切换',
  summary: '一键切换 IP / 网关 / DNS / Hosts 网络环境',

  mount({ container, runtime, onCleanup }) {
    if (runtime.mode === 'preview' || !inTauriRuntime()) {
      container.innerHTML = `
        <section class="net-page">
          <header class="page-head">
            <p class="eyebrow">网络切换</p>
            <h1>网络环境</h1>
            <p class="lede">网卡读取、环境切换与 Hosts 操作仅在 Tauri 窗口中可用。</p>
          </header>
          <article class="card net-card">
            <p class="net-hint">当前为浏览器预览模式，后端未连接。请通过 <code>npm run tauri:dev</code> 或安装包启动。</p>
          </article>
        </section>
      `;
      return;
    }

    container.innerHTML = PAGE_TEMPLATE;

    const dom: Dom = {
      adminBanner: q<HTMLElement>(container, '#net-admin-banner'),
      btnElevate: q<HTMLButtonElement>(container, '#net-btn-elevate'),
      adapterSelect: q<HTMLSelectElement>(container, '#net-adapter-select'),
      btnRefresh: q<HTMLButtonElement>(container, '#net-btn-refresh'),
      stEnv: q<HTMLElement>(container, '#net-st-env'),
      stIp: q<HTMLElement>(container, '#net-st-ip'),
      stMask: q<HTMLElement>(container, '#net-st-mask'),
      stGw: q<HTMLElement>(container, '#net-st-gw'),
      stDns: q<HTMLElement>(container, '#net-st-dns'),
      stMode: q<HTMLElement>(container, '#net-st-mode'),
      btnAddEnv: q<HTMLButtonElement>(container, '#net-btn-add-env'),
      envList: q<HTMLElement>(container, '#net-env-list'),
      btnRestoreHosts: q<HTMLButtonElement>(container, '#net-btn-restore-hosts'),
      hostsPreview: q<HTMLElement>(container, '#net-hosts-preview'),
      toastStack: q<HTMLElement>(container, '#net-toast-stack'),
      modalEnv: q<HTMLElement>(container, '#net-modal-env'),
      envModalTitle: q<HTMLElement>(container, '#net-env-modal-title'),
      envForm: q<HTMLFormElement>(container, '#net-env-form'),
      fId: q<HTMLInputElement>(container, '#net-f-id'),
      fName: q<HTMLInputElement>(container, '#net-f-name'),
      fAdapter: q<HTMLSelectElement>(container, '#net-f-adapter'),
      fIp: q<HTMLInputElement>(container, '#net-f-ip'),
      fMask: q<HTMLInputElement>(container, '#net-f-mask'),
      fGateway: q<HTMLInputElement>(container, '#net-f-gateway'),
      fDns1: q<HTMLInputElement>(container, '#net-f-dns1'),
      fDns2: q<HTMLInputElement>(container, '#net-f-dns2'),
      fBox: q<HTMLInputElement>(container, '#net-f-box'),
      fHosts: q<HTMLTextAreaElement>(container, '#net-f-hosts'),
      modalConfirm: q<HTMLElement>(container, '#net-modal-confirm'),
      confirmTitle: q<HTMLElement>(container, '#net-confirm-title'),
      confirmBody: q<HTMLElement>(container, '#net-confirm-body'),
      confirmOk: q<HTMLButtonElement>(container, '#net-confirm-ok'),
      modalBox: q<HTMLElement>(container, '#net-modal-box'),
      boxLabel: q<HTMLElement>(container, '#net-box-label'),
      boxConfigStatus: q<HTMLElement>(container, '#net-box-config-status'),
      boxHostsStatus: q<HTMLElement>(container, '#net-box-hosts-status'),
      boxCheckStatus: q<HTMLElement>(container, '#net-box-check-status'),
      boxCheckDetail: q<HTMLElement>(container, '#net-box-check-detail'),
    };

    const state: NetState = {
      adapters: [],
      adapter: '',
      current: null,
      envMatchId: null,
      applying: false,
      refreshing: false,
    };

    let config: AppConfig = {
      schemaVersion: 2,
      version: 1,
      currentEnvId: null,
      settings: { lastAdapter: '' },
      environments: [],
    };

    let disposed = false;
    let boxOpen = false;
    let boxCheckTimer: number | null = null;
    let configCheckTimer: number | null = null;
    let configCheckSeq = 0;
    let confirmResolve: ((ok: boolean) => void) | null = null;

    /* ---------------- 基础 UI ---------------- */

    function toast(message: string, tone: 'info' | 'success' | 'error' | 'warn' = 'info'): void {
      if (disposed) return;
      const node = document.createElement('div');
      node.className = `net-toast net-toast-${tone}`;
      node.textContent = message;
      dom.toastStack.append(node);
      window.setTimeout(() => node.remove(), 4500);
    }

    function openModal(el: HTMLElement): void {
      el.classList.remove('hidden');
    }

    function closeModal(el: HTMLElement): void {
      el.classList.add('hidden');
    }

    function askConfirm(title: string, bodyHtml: string, okText: string): Promise<boolean> {
      dom.confirmTitle.textContent = title;
      dom.confirmBody.innerHTML = bodyHtml;
      dom.confirmOk.textContent = okText;
      openModal(dom.modalConfirm);
      return new Promise<boolean>((resolve) => {
        confirmResolve = resolve;
      });
    }

    function settleConfirm(ok: boolean): void {
      closeModal(dom.modalConfirm);
      const resolve = confirmResolve;
      confirmResolve = null;
      resolve?.(ok);
    }

    /* ---------------- 配置 ---------------- */

    function cfg(): AppConfig {
      return config;
    }

    async function persistConfig(): Promise<void> {
      try {
        await bridge.saveConfig(config);
      } catch (err) {
        toast('保存配置失败：' + errText(err), 'error');
      }
    }

    async function loadConfig(): Promise<void> {
      try {
        config = await bridge.loadConfig();
      } catch (err) {
        toast('读取配置失败：' + errText(err), 'error');
        config = {
          schemaVersion: 2,
          version: 1,
          currentEnvId: null,
          settings: { lastAdapter: '' },
          environments: [],
        };
      }
      if (!config.environments) config.environments = [];
      if (!config.settings) config.settings = {};
    }

    /* ---------------- 网卡与状态 ---------------- */

    function fillAdapterSelect(select: HTMLSelectElement, includeCurrent: boolean): void {
      select.innerHTML = '';
      if (
        includeCurrent &&
        state.adapter &&
        !state.adapters.some((adapter) => adapter.name === state.adapter)
      ) {
        const option = document.createElement('option');
        option.value = state.adapter;
        option.textContent = state.adapter;
        select.append(option);
      }
      for (const adapter of state.adapters) {
        const option = document.createElement('option');
        option.value = adapter.name;
        option.textContent = adapter.name;
        select.append(option);
      }
    }

    async function loadAdapters(force: boolean): Promise<void> {
      const remembered = cfg().settings?.lastAdapter ?? '';
      const requested = state.adapter || remembered || null;

      let snapshot: AdapterSnapshot;
      try {
        snapshot = await bridge.listAdapters(requested, force);
      } catch (err) {
        if (!disposed) toast('读取网卡失败：' + errText(err), 'error');
        return;
      }
      if (disposed) return;

      state.adapters = snapshot.adapters;
      dom.adapterSelect.innerHTML = '';
      for (const adapter of state.adapters) {
        const option = document.createElement('option');
        option.value = adapter.name;
        option.textContent = `${adapter.name}（${adapter.status === 'Up' ? '已连接' : '未连接'}${
          adapter.description ? ' · ' + adapter.description : ''
        }）`;
        dom.adapterSelect.append(option);
      }

      let preferred = remembered;
      if (!state.adapters.some((adapter) => adapter.name === preferred)) {
        preferred =
          state.adapters.find((adapter) => adapter.status === 'Up')?.name ??
          state.adapters[0]?.name ??
          '';
      }
      state.adapter = preferred;
      dom.adapterSelect.value = preferred;
      fillAdapterSelect(dom.fAdapter, true);

      if (snapshot.current && requested === preferred) {
        state.current = snapshot.current;
        paintCurrent();
      } else {
        await refreshCurrent(true);
      }
    }

    async function refreshCurrent(manual = false): Promise<void> {
      if (!state.adapter) {
        setStatusEmpty();
        return;
      }
      try {
        const current = await bridge.getCurrentConfig(state.adapter, manual);
        if (disposed) return;
        if (!current) {
          setStatusEmpty();
          return;
        }
        state.current = current;
        paintCurrent();
      } catch {
        if (!disposed) setStatusEmpty();
      }
    }

    function matchCurrentEnv(): NetworkEnv | null {
      const current = state.current;
      if (!current) return null;
      const envs = cfg().environments ?? [];
      const byIp = envs.find((env) => env.ip && current.ip && env.ip === current.ip);
      if (byIp) return byIp;
      return envs.find((env) => env.gateway && current.gateway && env.gateway === current.gateway) ?? null;
    }

    function paintCurrent(): void {
      const current = state.current;
      if (!current) {
        setStatusEmpty();
        return;
      }
      dom.stIp.textContent = current.ip || '未分配';
      dom.stMask.textContent = prefixToMask(current.prefixLength);
      dom.stGw.textContent = current.gateway || '—';
      dom.stDns.textContent = (current.dns ?? []).join(', ') || '—';
      dom.stMode.textContent = current.isDhcp ? 'DHCP' : '静态';
      dom.stMode.className = 'value ' + (current.isDhcp ? 'dhcp' : 'static');

      const hit = matchCurrentEnv();
      state.envMatchId = hit ? hit.id : null;
      if (hit) {
        dom.stEnv.textContent = hit.name;
        dom.stEnv.className = 'value env-hit';
      } else {
        dom.stEnv.textContent = '未识别';
        dom.stEnv.className = 'value env-miss';
      }
      renderEnvs();
    }

    function setStatusEmpty(): void {
      state.current = null;
      state.envMatchId = null;
      dom.stEnv.textContent = '—';
      dom.stEnv.className = 'value env-miss';
      dom.stIp.textContent = '—';
      dom.stMask.textContent = '—';
      dom.stGw.textContent = '—';
      dom.stDns.textContent = '—';
      dom.stMode.textContent = '—';
      dom.stMode.className = 'value';
    }

    /* ---------------- 环境列表 ---------------- */

    function renderEnvs(): void {
      const envs = cfg().environments ?? [];
      dom.envList.innerHTML = '';

      if (envs.length === 0) {
        dom.envList.innerHTML =
          '<div class="net-hint" style="margin:6px 0 0">还没有网络环境，点击右上角「新建环境」创建第一套。</div>';
        return;
      }

      for (const env of envs) {
        const card = document.createElement('div');
        const isCurrent = env.id === state.envMatchId;
        card.className = 'net-env-item' + (isCurrent ? ' current' : '');

        const hostsCount = (env.hosts ?? []).length;
        const details = [
          env.adapter || '默认网卡',
          `${env.ip || '—'} / ${env.mask || '—'}`,
          `网关 ${env.gateway || '—'}`,
          `DNS ${[env.dns1, env.dns2].filter(Boolean).join(' / ') || '—'}`,
          `Hosts ${hostsCount ? `${hostsCount} 条` : '无'}`,
        ];
        if (env.boxLabel) details.push(`盒子 ${env.boxLabel}`);
        const detailText = details.join(' · ');

        card.innerHTML = `
          <div class="net-env-main">
            <div class="net-env-title">
              <span class="net-env-name">${escHtml(env.name)}</span>
              ${isCurrent ? '<span class="net-env-badge">当前环境</span>' : ''}
            </div>
            <p class="net-env-detail" title="${escHtml(detailText)}">${escHtml(detailText)}</p>
          </div>
          <div class="net-env-actions">
            <button type="button" class="${isCurrent ? 'net-btn soft' : 'net-btn primary'}" data-act="switch" title="${
              isCurrent ? '重新应用当前环境' : '应用该环境'
            }">${isCurrent ? '已应用' : '应用'}</button>
            <button type="button" class="net-btn quiet" data-act="edit">编辑</button>
            <button type="button" class="net-btn quiet danger-text" data-act="del">删除</button>
          </div>
        `;

        card.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((button) => {
          button.addEventListener('click', () => {
            const act = button.dataset.act;
            if (act === 'switch') void openConfirm(env);
            else if (act === 'edit') openEnvModal(env);
            else if (act === 'del') void deleteEnv(env);
          });
        });

        dom.envList.append(card);
      }
    }

    /* ---------------- 环境编辑 ---------------- */

    function openEnvModal(env: NetworkEnv | null): void {
      const isEdit = !!env;
      dom.envModalTitle.textContent = isEdit ? '编辑环境' : '新建环境';
      dom.fId.value = env?.id ?? '';
      dom.fName.value = env?.name ?? '';
      fillAdapterSelect(dom.fAdapter, true);
      dom.fAdapter.value = env?.adapter || state.adapter || '';
      dom.fIp.value = env?.ip ?? '';
      dom.fMask.value = env?.mask || DEFAULT_MASK;
      dom.fGateway.value = env?.gateway ?? '';
      dom.fDns1.value = env?.dns1 ?? '';
      dom.fDns2.value = env?.dns2 ?? '';
      dom.fBox.value = env?.boxLabel ?? '';
      dom.fHosts.value = hostsToText(env?.hosts);
      openModal(dom.modalEnv);
      dom.fName.focus();
    }

    function closeEnvModal(): void {
      closeModal(dom.modalEnv);
      dom.envForm.reset();
    }

    async function deleteEnv(env: NetworkEnv): Promise<void> {
      const ok = await askConfirm(
        '删除环境',
        `<p>确定删除环境「${escHtml(env.name)}」？此操作不可恢复。</p>`,
        '删除',
      );
      if (!ok) return;
      config.environments = (config.environments ?? []).filter((item) => item.id !== env.id);
      if (config.currentEnvId === env.id) config.currentEnvId = null;
      await persistConfig();
      if (!disposed) {
        renderEnvs();
        toast('已删除环境', 'success');
      }
    }

    function saveEnvForm(event: SubmitEvent): void {
      event.preventDefault();
      const name = dom.fName.value.trim();
      const ip = dom.fIp.value.trim();
      const mask = dom.fMask.value.trim() || DEFAULT_MASK;
      const gateway = dom.fGateway.value.trim();
      const dns1 = dom.fDns1.value.trim();
      const dns2 = dom.fDns2.value.trim();
      const boxLabel = dom.fBox.value.trim();
      const adapter = dom.fAdapter.value;
      const hosts = parseHosts(dom.fHosts.value);

      if (!name) {
        toast('请填写环境名称', 'error');
        return;
      }
      if (!ip) {
        toast('请填写 IP 地址', 'error');
        return;
      }
      if (!isValidIp(ip)) {
        toast('IP 地址格式不正确', 'error');
        return;
      }
      if (gateway && !isValidIp(gateway)) {
        toast('网关格式不正确', 'error');
        return;
      }
      if (dns1 && !isValidIp(dns1)) {
        toast('DNS1 格式不正确', 'error');
        return;
      }
      if (dns2 && !isValidIp(dns2)) {
        toast('DNS2 格式不正确', 'error');
        return;
      }

      const id = dom.fId.value;
      const env: NetworkEnv = {
        id: id || 'env-' + Date.now().toString(36),
        name,
        adapter,
        ip,
        mask,
        prefixLength: maskToPrefix(mask),
        gateway,
        dns1,
        dns2,
        boxLabel,
        hosts,
      };

      const envs = config.environments ?? [];
      const index = envs.findIndex((item) => item.id === env.id);
      if (index >= 0) envs[index] = env;
      else envs.push(env);
      config.environments = envs;

      closeEnvModal();
      void persistConfig().then(() => {
        if (!disposed) {
          renderEnvs();
          toast(id ? '环境已更新' : '环境已创建', 'success');
        }
      });
    }

    /* ---------------- 切换流程 ---------------- */

    async function openConfirm(env: NetworkEnv): Promise<void> {
      const rows: Array<[string, string]> = [
        ['目标网卡', env.adapter || state.adapter || '—'],
        ['IP 地址', env.ip],
        ['子网掩码', env.mask],
        ['网关', env.gateway || '—'],
        ['DNS', [env.dns1, env.dns2].filter(Boolean).join(', ') || '不修改'],
        ['Hosts 映射', (env.hosts ?? []).length ? `${(env.hosts ?? []).length} 条` : '清空受管区段'],
      ];
      const body =
        `<ul class="net-confirm-list">${rows
          .map(
            ([key, value]) =>
              `<li><span class="k">${key}</span><span class="v">${escHtml(value)}</span></li>`,
          )
          .join('')}</ul>` +
        (env.boxLabel
          ? `<div class="net-confirm-warn">切换成功后，请把网络盒子拨到「${escHtml(env.boxLabel)}」位置。</div>`
          : '');
      const ok = await askConfirm('确认切换', body, '确认切换');
      if (!ok || disposed) return;
      void doSwitch(env);
    }

    async function doSwitch(env: NetworkEnv): Promise<void> {
      if (state.applying) return;
      state.applying = true;
      stopConfigVerification();

      const adapter = env.adapter || state.adapter;

      try {
        if (env.boxLabel) {
          boxOpen = true;
          dom.boxLabel.textContent = env.boxLabel;
          setBoxConfigStatus('applying');
          setBoxHostsStatus('applying');
          startBoxCheck(env);
          openModal(dom.modalBox);
        }

        const [netSettled, hostsSettled] = await Promise.allSettled([
          bridge.applyEnvironment({
            adapter,
            ip: env.ip,
            mask: env.mask,
            ...(env.prefixLength !== undefined ? { prefixLength: env.prefixLength } : {}),
            gateway: env.gateway,
            dns1: env.dns1,
            dns2: env.dns2,
          }),
          bridge.applyHosts(env.hosts ?? []),
        ]);
        if (disposed) return;

        const result: ApplyResult =
          netSettled.status === 'fulfilled'
            ? netSettled.value
            : { ok: false, step: '应用网络配置', error: errText(netSettled.reason) };

        let hostsOk = false;
        let hostsApplied = 0;
        let hostsError = '';
        if (hostsSettled.status === 'fulfilled') {
          hostsOk = true;
          hostsApplied = hostsSettled.value;
        } else {
          hostsError = errText(hostsSettled.reason);
        }

        if (hostsOk) setBoxHostsStatus('ok', hostsApplied);
        else setBoxHostsStatus('fail', hostsError);
        await refreshHosts();
        if (disposed) return;

        if (result.ok) {
          await commitAppliedEnv(env, adapter);
          if (disposed) return;
          setBoxConfigStatus('ok');
          const hostsMsg = hostsOk
            ? hostsApplied > 0
              ? `，Hosts 已应用 ${hostsApplied} 条`
              : '，Hosts 受管区段已清空'
            : '，但 Hosts 应用失败：' + (hostsError || '未知错误');
          const warningMsg = result.warning ? `（${result.warning}）` : '';
          toast(
            `已切换到「${env.name}」${hostsMsg}${warningMsg}`,
            hostsOk ? 'success' : 'error',
          );
        } else if (result.uncertain) {
          const message = result.error ?? '正在核对实际网卡配置';
          setBoxConfigStatus('pending', message);
          startConfigVerification(env, adapter, message);
          toast(`网络切换待确认：${message}`, 'warn');
        } else {
          setBoxConfigStatus('fail', result);
          stopBoxCheck();
          toast(`切换失败（${result.step || '未知步骤'}）：${result.error ?? '未知错误'}`, 'error');
        }
      } catch (err) {
        if (!disposed) {
          const message = errText(err);
          setBoxConfigStatus('fail', { error: message });
          setBoxHostsStatus('fail', message);
          stopBoxCheck();
          toast('切换异常：' + message, 'error');
        }
      } finally {
        state.applying = false;
      }
    }

    function currentMatchesEnv(current: NetConfig | null, env: NetworkEnv): boolean {
      if (!current || !env || !env.ip) return false;
      if (current.ip !== env.ip) return false;
      const prefix = env.prefixLength ?? maskToPrefix(env.mask);
      if (prefix && Number(current.prefixLength) !== Number(prefix)) return false;
      if (env.gateway && current.gateway !== env.gateway) return false;
      const dns = current.dns ?? [];
      if (env.dns1 && !dns.includes(env.dns1)) return false;
      if (env.dns2 && !dns.includes(env.dns2)) return false;
      return true;
    }

    async function commitAppliedEnv(env: NetworkEnv, adapter: string): Promise<void> {
      config.currentEnvId = env.id;
      if (!config.settings) config.settings = {};
      config.settings.lastAdapter = adapter;
      await persistConfig();
      await refreshCurrent(true);
      if (!disposed) renderEnvs();
    }

    function startConfigVerification(env: NetworkEnv, adapter: string, message: string): void {
      stopConfigVerification();
      const seq = ++configCheckSeq;
      let attempts = 0;
      const maxAttempts = 30;

      const run = async (): Promise<void> => {
        if (seq !== configCheckSeq || disposed) return;
        attempts += 1;
        try {
          const current = await bridge.getCurrentConfig(adapter, true);
          if (seq !== configCheckSeq || disposed) return;
          if (currentMatchesEnv(current, env)) {
            await commitAppliedEnv(env, adapter);
            if (seq !== configCheckSeq || disposed) return;
            setBoxConfigStatus('ok');
            toast(`已确认切换到「${env.name}」，目标网络配置已生效`, 'success');
            stopConfigVerification();
            return;
          }
        } catch {
          // 网络栈刚切换时短暂读不到属于正常情况，继续重试
        }
        if (seq !== configCheckSeq || disposed) return;
        if (attempts >= maxAttempts) {
          setBoxConfigStatus(
            'pending',
            '90 秒内仍未检测到目标配置，请手动刷新网卡状态确认；不要重复切换',
          );
          stopConfigVerification();
          return;
        }
        setBoxConfigStatus(
          'pending',
          `${message || '正在核对实际网卡配置'}（${attempts}/${maxAttempts}）`,
        );
        configCheckTimer = window.setTimeout(() => {
          void run();
        }, 3000);
      };

      configCheckTimer = window.setTimeout(() => {
        void run();
      }, 0);
    }

    function stopConfigVerification(): void {
      configCheckSeq += 1;
      if (configCheckTimer !== null) {
        window.clearTimeout(configCheckTimer);
        configCheckTimer = null;
      }
    }

    /* ---------------- 盒子提示状态 ---------------- */

    function setBoxConfigStatus(
      kind: 'applying' | 'ok' | 'pending' | 'fail',
      detail?: string | { error?: string; step?: string },
    ): void {
      const el = dom.boxConfigStatus;
      if (kind === 'applying') {
        el.className = 'box-check-status checking';
        el.innerHTML = '<span class="box-check-dot"></span>正在应用网络配置…';
        return;
      }
      if (kind === 'ok') {
        el.className = 'box-check-status ok';
        el.innerHTML = '<span class="box-check-dot"></span>✅ 网络配置已应用（IP / 网关 / DNS）';
        return;
      }
      if (kind === 'pending') {
        let msg = '正在核对实际网卡配置…';
        if (typeof detail === 'string' && detail) msg = detail;
        else if (detail && typeof detail === 'object' && detail.error) msg = detail.error;
        el.className = 'box-check-status checking';
        el.innerHTML = `<span class="box-check-dot"></span>⏳ 网络配置待确认：${escHtml(msg)}`;
        return;
      }
      let msg = '未知错误';
      if (typeof detail === 'string' && detail) msg = detail;
      else if (detail && typeof detail === 'object') {
        msg = detail.error || detail.step || '未知错误';
      }
      el.className = 'box-check-status fail';
      el.innerHTML = `<span class="box-check-dot"></span>❌ 网络配置应用失败：${escHtml(msg)}`;
    }

    function setBoxHostsStatus(kind: 'applying' | 'ok' | 'fail', detail?: number | string): void {
      const el = dom.boxHostsStatus;
      if (kind === 'applying') {
        el.className = 'box-check-status checking';
        el.innerHTML = '<span class="box-check-dot"></span>正在应用 Hosts 映射…';
        return;
      }
      if (kind === 'ok') {
        const count = typeof detail === 'number' ? detail : 0;
        el.className = 'box-check-status ok';
        el.innerHTML = `<span class="box-check-dot"></span>✅ Hosts 已应用${
          count ? `（${count} 条）` : '（清空受管区段）'
        }`;
        return;
      }
      const msg = typeof detail === 'string' && detail ? detail : '未知错误';
      el.className = 'box-check-status fail';
      el.innerHTML = `<span class="box-check-dot"></span>❌ Hosts 应用失败：${escHtml(msg)}`;
    }

    /* ---------------- Hosts ---------------- */

    async function refreshHosts(): Promise<void> {
      try {
        const text = await bridge.readHosts();
        if (!disposed) dom.hostsPreview.textContent = text || '(空)';
      } catch (err) {
        if (!disposed) dom.hostsPreview.textContent = '读取失败：' + errText(err);
      }
    }

    async function restoreHosts(): Promise<void> {
      const ok = await askConfirm(
        '恢复 Hosts 备份',
        '<p>将 hosts 文件恢复为最近一次备份，确定继续？</p>',
        '恢复',
      );
      if (!ok || disposed) return;
      try {
        const name = await bridge.restoreHosts();
        await refreshHosts();
        if (!disposed) toast('已从备份恢复：' + name, 'success');
      } catch (err) {
        if (!disposed) toast('恢复失败：' + errText(err), 'error');
      }
    }

    /* ---------------- 连通性轮询 ---------------- */

    function stopBoxCheck(): void {
      if (boxCheckTimer !== null) {
        window.clearInterval(boxCheckTimer);
        boxCheckTimer = null;
      }
    }

    function startBoxCheck(env: NetworkEnv): void {
      stopBoxCheck();
      const target = env.gateway || env.dns1 || '';
      dom.boxCheckStatus.className = 'box-check-status checking';
      dom.boxCheckStatus.innerHTML = '<span class="box-check-dot"></span>正在检测网络连通性…';
      dom.boxCheckDetail.textContent = target
        ? `检测目标：${target}（网关 / DNS）`
        : '未配置检测目标（网关、DNS 均为空），拨好盒子后直接确认即可';
      if (!target) return;

      const runOnce = async (): Promise<void> => {
        let data: Connectivity;
        try {
          data = await bridge.checkConnectivity(target);
        } catch {
          return;
        }
        if (!boxOpen || disposed) return;
        if (data.reachable === true) {
          dom.boxCheckStatus.className = 'box-check-status ok';
          dom.boxCheckStatus.innerHTML = `<span class="box-check-dot"></span>✅ 网络已连通（${escHtml(
            data.target,
          )}${data.latencyMs !== null ? ` · ${data.latencyMs} ms` : ''}）`;
          stopBoxCheck();
        } else if (data.reachable === false) {
          dom.boxCheckStatus.className = 'box-check-status fail';
          dom.boxCheckStatus.innerHTML =
            '<span class="box-check-dot"></span>⏳ 网络尚未连通，请确认盒子已拨到位…';
        }
      };

      void runOnce();
      boxCheckTimer = window.setInterval(() => {
        if (document.hidden) return;
        void runOnce();
      }, 4000);
    }

    function closeBox(): void {
      stopBoxCheck();
      boxOpen = false;
      closeModal(dom.modalBox);
    }

    /* ---------------- 管理员提示 ---------------- */

    async function refreshAdmin(): Promise<void> {
      try {
        const admin = await bridge.isAdmin();
        if (!disposed) dom.adminBanner.classList.toggle('hidden', admin);
      } catch {
        // 检测失败时不打扰，操作失败时会有明确报错
      }
    }

    /* ---------------- 事件绑定 ---------------- */

    dom.btnRefresh.addEventListener('click', async () => {
      if (state.refreshing) return;
      state.refreshing = true;
      dom.btnRefresh.disabled = true;
      dom.btnRefresh.textContent = '刷新中…';
      try {
        await loadAdapters(true);
        if (!disposed) {
          renderEnvs();
          toast('已刷新网卡状态');
        }
      } finally {
        state.refreshing = false;
        dom.btnRefresh.disabled = false;
        dom.btnRefresh.textContent = '刷新';
      }
    });

    dom.adapterSelect.addEventListener('change', async () => {
      state.adapter = dom.adapterSelect.value;
      if (!config.settings) config.settings = {};
      config.settings.lastAdapter = state.adapter;
      void persistConfig();
      await refreshCurrent();
      if (!disposed) renderEnvs();
    });

    dom.btnAddEnv.addEventListener('click', () => openEnvModal(null));
    dom.btnRestoreHosts.addEventListener('click', () => {
      void restoreHosts();
    });
    dom.envForm.addEventListener('submit', saveEnvForm);
    dom.confirmOk.addEventListener('click', () => settleConfirm(true));

    dom.btnElevate.addEventListener('click', async () => {
      dom.btnElevate.disabled = true;
      try {
        await bridge.relaunchAsAdmin();
      } catch (err) {
        if (!disposed) {
          dom.btnElevate.disabled = false;
          toast('提权失败：' + errText(err), 'error');
        }
      }
    });

    container.querySelectorAll<HTMLElement>('[data-net-close]').forEach((button) => {
      button.addEventListener('click', () => {
        const which = button.dataset.netClose;
        if (which === 'env') closeEnvModal();
        else if (which === 'confirm') settleConfirm(false);
        else if (which === 'box') closeBox();
      });
    });

    onCleanup(() => {
      disposed = true;
      stopBoxCheck();
      stopConfigVerification();
      confirmResolve = null;
    });

    /* ---------------- 初始化 ---------------- */

    void (async () => {
      await loadConfig();
      if (disposed) return;
      renderEnvs();
      void refreshAdmin();
      await loadAdapters(false);
      if (disposed) return;
      renderEnvs();
      await refreshHosts();
    })();
  },
};

function inTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
