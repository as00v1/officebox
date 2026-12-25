import '../styles/docker.css';
import { bridge } from '../bridge';
import type {
  AppConfig,
  DockerHostsInfo,
  DockerImageProgress,
  DockerImageResult,
  DockerRegistry,
  DockerServiceInfo,
  DockerServiceResult,
} from '../bridge';
import type { AppModule } from '../shell/contracts';

const IMAGE_LOG_MAX = 400;

interface DockerSettings {
  dockerClientPath?: string;
  dockerRegistryId?: string;
  dockerRegistries?: DockerRegistry[];
  [key: string]: unknown;
}

interface TargetResult {
  ok: boolean;
  reason?: string;
  target?: string;
  reg: DockerRegistry | null;
  kind: 'none' | 'ip' | 'domain';
  partial?: boolean;
  host?: string;
}

interface Dom {
  clientStatus: HTMLElement;
  cliStateText: HTMLElement;
  svcList: HTMLElement;
  btnRefresh: HTMLButtonElement;
  btnStartAll: HTMLButtonElement;
  clientPath: HTMLInputElement;
  btnProbe: HTMLButtonElement;
  btnSavePath: HTMLButtonElement;
  btnStartClient: HTMLButtonElement;
  registrySelect: HTMLSelectElement;
  btnRegistries: HTMLButtonElement;
  regLabelInput: HTMLInputElement;
  regIpInput: HTMLInputElement;
  btnSaveSite: HTMLButtonElement;
  imageRef: HTMLInputElement;
  imageTarget: HTMLElement;
  imageHosts: HTMLElement;
  imageState: HTMLElement;
  btnPull: HTMLButtonElement;
  btnPush: HTMLButtonElement;
  btnCancel: HTMLButtonElement;
  btnClearLog: HTMLButtonElement;
  imageLog: HTMLPreElement;
  modalRegistries: HTMLElement;
  regList: HTMLElement;
  btnAddReg: HTMLButtonElement;
  btnSaveRegs: HTMLButtonElement;
  toastStack: HTMLElement;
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

function splitRef(raw: string): { host: string; repo: string } {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^\/+/, '');
  if (!cleaned) return { host: '', repo: '' };
  const m = cleaned.match(/^([A-Za-z0-9.-]+(?::\d+)?)\/([\s\S]*)$/);
  const first = m?.[1];
  const rest = m?.[2];
  if (first !== undefined && rest !== undefined && (/:\d+$/.test(first) || first.includes('.') || first === 'localhost')) {
    return { host: first, repo: rest };
  }
  return { host: '', repo: cleaned };
}

function hostKind(host: string): 'none' | 'ip' | 'domain' {
  if (!host) return 'none';
  const name = host.replace(/:\d+$/, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return 'ip';
  return 'domain';
}

function hostName(host: string): string {
  return host.replace(/:\d+$/, '');
}

const PAGE_TEMPLATE = `
  <section class="dk-page">
    <header class="page-head">
      <p class="eyebrow">Docker 工具 · CONTAINER</p>
      <h1>Docker 服务与镜像</h1>
      <p class="lede">检查 / 启动 Docker 系统服务与客户端，向镜像仓库拉取或推送镜像；服务与 Hosts 操作需要管理员权限。</p>
    </header>

    <div class="dk-row dk-row-top">
      <article class="card dk-card dk-svc-card">
        <div class="dk-card-head">
          <h2>Docker 系统服务</h2>
          <div class="dk-head-actions">
            <button id="dk-btn-refresh" type="button" class="dk-btn ghost small">刷新状态</button>
            <button id="dk-btn-start-all" type="button" class="dk-btn primary small">一键启动全部服务</button>
          </div>
        </div>
        <p class="dk-hint">Docker Desktop 依赖以下服务：vmms → HvHost / hidserv / vmcompute → com.docker.service（一键启动按真实依赖顺序执行）。</p>
        <div id="dk-svc-list" class="dk-svc-list">
          <div class="dk-hint">正在加载服务状态…</div>
        </div>
      </article>

      <article class="card dk-card dk-cli-card">
        <div class="dk-card-head">
          <h2>Docker 客户端</h2>
          <span id="dk-client-status" class="dk-cli-status">客户端：—</span>
        </div>
        <p class="dk-hint">配置 Docker 客户端可执行文件路径（如 Docker Desktop.exe），留空时自动探测常见安装位置。</p>
        <input type="text" id="dk-client-path" class="dk-input dk-client-path" placeholder="留空自动探测 · Docker Desktop.exe" />
        <div class="dk-client-actions">
          <button id="dk-btn-probe" type="button" class="dk-btn ghost small">自动探测</button>
          <button id="dk-btn-save-path" type="button" class="dk-btn ghost small">保存路径</button>
        </div>
        <button id="dk-btn-start-client" type="button" class="dk-btn primary dk-client-start">一键启动 Docker</button>
        <div class="dk-cli-state-block">
          <span class="dk-cli-state-label">客户端状态</span>
          <span class="dk-cli-state-value" id="dk-cli-state-text">读取中…</span>
        </div>
      </article>
    </div>

    <article class="card dk-card dk-img-card">
      <div class="dk-card-head">
        <h2>镜像仓库同步</h2>
        <span id="dk-image-state" class="dk-status" data-tone="idle">待操作</span>
      </div>
      <p class="dk-hint">
        输入完整镜像地址（格式：<code>仓库地址/命名空间/镜像:标签</code>）。仓库地址为域名时，使用下方站点 IP 做临时 hosts 映射，完成自动还原；直接写 IP 则不改 hosts。
      </p>
      <div class="dk-field-row">
        <span class="dk-field-label">仓库站点</span>
        <input type="text" id="dk-reg-label" class="dk-input dk-reg-label" placeholder="站点名称（可选）" autocomplete="off" />
        <input type="text" id="dk-reg-ip" class="dk-input dk-reg-ip" placeholder="站点 IP（如 10.0.0.10）" autocomplete="off" spellcheck="false" />
        <button id="dk-btn-save-site" type="button" class="dk-btn ghost small">保存站点</button>
      </div>
      <div class="dk-field-row">
        <span class="dk-field-label">镜像地址</span>
        <select id="dk-registry-select" class="dk-input dk-registry-select" title="选择镜像仓库站点"></select>
        <button id="dk-btn-registries" type="button" class="dk-btn ghost small">管理站点</button>
        <input type="text" id="dk-image-ref" class="dk-input dk-image-ref" value="" placeholder="registry.example.com/ns/nginx:1.1.1" autocomplete="off" spellcheck="false" />
      </div>
      <div class="dk-target-bar">
        <span class="dk-target-key">目标地址</span>
        <code id="dk-image-target" class="dk-target-value is-empty">—</code>
        <span class="dk-target-sep" aria-hidden="true"></span>
        <span class="dk-target-key">hosts</span>
        <span id="dk-image-hosts" class="dk-hosts-text">—（填写域名并选择站点后，拉取 / 推送时临时写入，完成后还原）</span>
      </div>
      <div class="dk-actions">
        <button id="dk-btn-pull" type="button" class="dk-btn primary">拉取到本地</button>
        <button id="dk-btn-push" type="button" class="dk-btn ghost">推送到仓库</button>
        <button id="dk-btn-cancel" type="button" class="dk-btn ghost" disabled>取消</button>
        <button id="dk-btn-clear-log" type="button" class="dk-btn ghost dk-push-right">清空日志</button>
      </div>
      <pre id="dk-image-log" class="dk-log" aria-live="polite">等待操作…</pre>
    </article>

    <div id="dk-modal-registries" class="dk-modal hidden" role="dialog" aria-modal="true">
      <div class="dk-modal-panel">
        <div class="dk-modal-head">
          <h3>管理镜像仓库站点</h3>
          <button type="button" class="dk-modal-close" data-dk-close="registries" aria-label="关闭">×</button>
        </div>
        <div class="dk-modal-body">
          <p class="dk-hint">
            站点只保存名称与 IP 地址（保存在本机配置文件）。镜像地址使用域名时，拉取 / 推送会临时把该域名解析到所选站点。
            仓库内不预置任何内网地址。
          </p>
          <div id="dk-reg-list" class="dk-reg-list"></div>
          <div class="dk-modal-foot between">
            <button id="dk-btn-add-reg" type="button" class="dk-btn ghost">＋ 添加站点</button>
            <div class="dk-modal-foot-actions">
              <button type="button" class="dk-btn ghost" data-dk-close="registries">取消</button>
              <button id="dk-btn-save-regs" type="button" class="dk-btn primary">保存</button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div id="dk-toast-stack" class="dk-toast-stack" aria-live="polite"></div>
  </section>
`;

export const dockerModule: AppModule = {
  id: 'docker',
  title: 'Docker 工具',
  summary: 'Docker 系统服务、客户端启动与镜像仓库拉取/推送',

  mount({ container, runtime, onCleanup }) {
    if (runtime.mode === 'preview' || !inTauriRuntime()) {
      container.innerHTML = `
        <section class="dk-page">
          <header class="page-head">
            <p class="eyebrow">Docker 工具</p>
            <h1>Docker 服务与镜像</h1>
            <p class="lede">Docker 服务、客户端与镜像操作仅在 Tauri 窗口中可用。</p>
          </header>
          <article class="card dk-card">
            <p class="dk-hint">当前为浏览器预览模式，后端未连接。请通过 <code>npm run tauri:dev</code> 或安装包启动。</p>
          </article>
        </section>
      `;
      return;
    }

    container.innerHTML = PAGE_TEMPLATE;

    const dom: Dom = {
      clientStatus: q<HTMLElement>(container, '#dk-client-status'),
      cliStateText: q<HTMLElement>(container, '#dk-cli-state-text'),
      svcList: q<HTMLElement>(container, '#dk-svc-list'),
      btnRefresh: q<HTMLButtonElement>(container, '#dk-btn-refresh'),
      btnStartAll: q<HTMLButtonElement>(container, '#dk-btn-start-all'),
      clientPath: q<HTMLInputElement>(container, '#dk-client-path'),
      btnProbe: q<HTMLButtonElement>(container, '#dk-btn-probe'),
      btnSavePath: q<HTMLButtonElement>(container, '#dk-btn-save-path'),
      btnStartClient: q<HTMLButtonElement>(container, '#dk-btn-start-client'),
      registrySelect: q<HTMLSelectElement>(container, '#dk-registry-select'),
      btnRegistries: q<HTMLButtonElement>(container, '#dk-btn-registries'),
      regLabelInput: q<HTMLInputElement>(container, '#dk-reg-label'),
      regIpInput: q<HTMLInputElement>(container, '#dk-reg-ip'),
      btnSaveSite: q<HTMLButtonElement>(container, '#dk-btn-save-site'),
      imageRef: q<HTMLInputElement>(container, '#dk-image-ref'),
      imageTarget: q<HTMLElement>(container, '#dk-image-target'),
      imageHosts: q<HTMLElement>(container, '#dk-image-hosts'),
      imageState: q<HTMLElement>(container, '#dk-image-state'),
      btnPull: q<HTMLButtonElement>(container, '#dk-btn-pull'),
      btnPush: q<HTMLButtonElement>(container, '#dk-btn-push'),
      btnCancel: q<HTMLButtonElement>(container, '#dk-btn-cancel'),
      btnClearLog: q<HTMLButtonElement>(container, '#dk-btn-clear-log'),
      imageLog: q<HTMLPreElement>(container, '#dk-image-log'),
      modalRegistries: q<HTMLElement>(container, '#dk-modal-registries'),
      regList: q<HTMLElement>(container, '#dk-reg-list'),
      btnAddReg: q<HTMLButtonElement>(container, '#dk-btn-add-reg'),
      btnSaveRegs: q<HTMLButtonElement>(container, '#dk-btn-save-regs'),
      toastStack: q<HTMLElement>(container, '#dk-toast-stack'),
    };

    let config: AppConfig = {
      schemaVersion: 2,
      version: 1,
      currentEnvId: null,
      settings: { lastAdapter: '' },
      environments: [],
    };
    let services: DockerServiceInfo[] = [];
    const serviceErrors = new Map<string, string>();
    let registries: DockerRegistry[] = [];
    let regRows: DockerRegistry[] = [];
    let hostsInfo: DockerHostsInfo | null = null;
    let imageBusy = false;
    let imageLogLines: string[] = [];
    let imageLogTimer: number | null = null;
    let imageLogAutoScroll = true;
    let disposed = false;
    let unsubProgress: (() => void) | null = null;

    /* ---------------- 基础 UI ---------------- */

    function toast(message: string, tone: 'info' | 'success' | 'error' | 'warn' = 'info'): void {
      if (disposed) return;
      const node = document.createElement('div');
      node.className = `dk-toast dk-toast-${tone}`;
      node.textContent = message;
      dom.toastStack.append(node);
      window.setTimeout(() => node.remove(), 4500);
    }

    function settings(): DockerSettings {
      if (!config.settings) config.settings = {};
      return config.settings as DockerSettings;
    }

    async function persistConfig(): Promise<void> {
      try {
        await bridge.saveConfig(config);
      } catch (err) {
        toast('保存配置失败：' + errText(err), 'error');
      }
    }

    function readRegistries(): DockerRegistry[] {
      const raw: unknown[] = Array.isArray(settings().dockerRegistries)
        ? (settings().dockerRegistries as unknown[])
        : [];
      const out: DockerRegistry[] = [];
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const id = typeof rec.id === 'string' ? rec.id : '';
        const label = typeof rec.label === 'string' ? rec.label : '';
        const ip = typeof rec.ip === 'string' ? rec.ip : '';
        if (id && label && ip) out.push({ id, label, ip });
      }
      return out;
    }

    /* ---------------- 服务列表 ---------------- */

    function statusMeta(status: string): { cls: string; text: string } {
      if (status === 'Running') return { cls: 'running', text: '运行中' };
      if (status === 'Missing') return { cls: 'missing', text: '未安装' };
      return { cls: 'stopped', text: '已停止' };
    }

    function renderServices(): void {
      dom.svcList.replaceChildren();
      if (!services.length) {
        dom.svcList.innerHTML = '<div class="dk-hint">未获取到服务信息。</div>';
        return;
      }
      for (const svc of services) {
        const running = svc.status === 'Running';
        const missing = svc.status === 'Missing';
        const meta = statusMeta(svc.status);
        const metaParts = [svc.displayName, svc.desc];
        if (svc.startType === 'Disabled') metaParts.push('已禁用启动（点击启动将自动启用）');
        const lastError = serviceErrors.get(svc.name);
        if (lastError) metaParts.push('⚠ ' + lastError);
        const item = document.createElement('div');
        item.className = `dk-svc-item ${running ? 'is-running' : missing ? 'is-missing' : 'is-stopped'}`;
        item.innerHTML = `
          <span class="dk-svc-dot"></span>
          <span class="dk-svc-name">${escHtml(svc.name)}</span>
          <span class="dk-svc-meta">${escHtml(metaParts.filter(Boolean).join(' · '))}</span>
          <span class="dk-svc-badge ${meta.cls}">${meta.text}</span>
          <button type="button" class="dk-btn small ${
            running ? 'ghost is-done' : missing ? 'ghost' : 'primary'
          }" data-svc-start="${escHtml(svc.name)}" ${running || missing ? 'disabled' : ''}>
            ${running ? '已运行' : missing ? '不可用' : '启动'}
          </button>
        `;
        const button = item.querySelector<HTMLButtonElement>('[data-svc-start]');
        button?.addEventListener('click', () => {
          void startOne(svc.name);
        });
        dom.svcList.append(item);
      }
    }

    async function loadServices(): Promise<void> {
      if (!services.length) dom.svcList.innerHTML = '<div class="dk-hint">正在加载服务状态…</div>';
      try {
        services = await bridge.listDockerServices();
      } catch (err) {
        if (!disposed) {
          dom.svcList.innerHTML = `<div class="dk-hint">读取服务失败：${escHtml(errText(err))}</div>`;
        }
        return;
      }
      if (disposed) return;
      renderServices();
    }

    function applyResults(results: DockerServiceResult[]): void {
      for (const r of results) {
        if (r.state === 'FAIL') serviceErrors.set(r.name, r.message || '启动失败');
        else if (r.state === 'STARTED' || r.state === 'RUNNING') serviceErrors.delete(r.name);
      }
    }

    async function startAll(): Promise<void> {
      if (dom.btnStartAll.disabled) return;
      dom.btnStartAll.disabled = true;
      dom.btnStartAll.textContent = '启动中…';
      try {
        const results = await bridge.startDockerServices();
        applyResults(results);
        await loadServices();
        if (disposed) return;
        const failed = results.filter((r) => r.state === 'FAIL');
        const pending = results.filter((r) => r.state === 'STARTING');
        const msg: string[] = [];
        if (failed.length) msg.push(`${failed.length} 个服务启动失败：${failed.map((f) => f.name).join('、')}`);
        if (pending.length) msg.push(`${pending.length} 个仍在启动中，稍后可再刷新`);
        if (!failed.length && !pending.length) msg.push('全部服务已就绪');
        toast(msg.join('；'), failed.length ? 'error' : pending.length ? 'warn' : 'success');
      } catch (err) {
        if (!disposed) toast('启动服务失败：' + errText(err), 'error');
      } finally {
        if (!disposed) {
          dom.btnStartAll.disabled = false;
          dom.btnStartAll.textContent = '一键启动全部服务';
        }
      }
    }

    async function startOne(name: string): Promise<void> {
      try {
        const results = await bridge.startDockerServices([name]);
        const result = results.find((r) => r.name === name);
        if (!result) {
          toast('启动失败：无返回结果', 'error');
        } else if (result.state === 'FAIL') {
          serviceErrors.set(name, result.message || '启动失败');
          toast(`启动「${name}」失败：${result.message || '未知错误'}`, 'error');
        } else {
          serviceErrors.delete(name);
          if (result.state === 'STARTED') toast(`服务「${name}」已启动`, 'success');
          else if (result.state === 'RUNNING') toast(`服务「${name}」已在运行`, 'success');
          else if (result.state === 'STARTING') toast(`服务「${name}」启动中，请稍后刷新`, 'warn');
        }
        await loadServices();
      } catch (err) {
        if (!disposed) toast('启动失败：' + errText(err), 'error');
      }
    }

    /* ---------------- 客户端 ---------------- */

    async function refreshClientStatus(): Promise<void> {
      const path = dom.clientPath.value.trim();
      dom.clientStatus.className = 'dk-cli-status';
      if (!path) {
        dom.clientStatus.textContent = '未配置路径';
        dom.cliStateText.textContent = '未配置路径 · 填写后自动探测';
        return;
      }
      dom.clientStatus.textContent = '检测中…';
      dom.cliStateText.textContent = '检测中…';
      try {
        const status = await bridge.checkDockerClient(path);
        if (disposed) return;
        dom.clientStatus.textContent = status.running ? '客户端运行中' : '客户端未运行';
        dom.clientStatus.className = `dk-cli-status ${status.running ? 'ok' : 'warn'}`;
        dom.cliStateText.textContent = status.running
          ? '运行中 · 可使用镜像仓库同步'
          : '未运行 · 启动后可使用镜像仓库同步';
      } catch {
        if (disposed) return;
        dom.clientStatus.textContent = '—';
        dom.cliStateText.textContent = '未获取到客户端状态';
      }
    }

    async function loadClientPath(): Promise<void> {
      const saved = typeof settings().dockerClientPath === 'string' ? settings().dockerClientPath : '';
      if (saved) {
        dom.clientPath.value = saved;
        void refreshClientStatus();
        return;
      }
      try {
        const probed = await bridge.probeDockerClient();
        if (!disposed && probed) dom.clientPath.value = probed;
      } catch {
        // 探测失败留给手动填写
      }
      if (!disposed) void refreshClientStatus();
    }

    async function probePath(): Promise<void> {
      try {
        const path = await bridge.probeDockerClient();
        if (disposed) return;
        if (path) {
          dom.clientPath.value = path;
          toast('已探测到：' + path, 'success');
          void refreshClientStatus();
        } else {
          toast('未探测到常见安装位置，请手动填写路径', 'error');
        }
      } catch (err) {
        if (!disposed) toast('探测失败：' + errText(err), 'error');
      }
    }

    async function savePath(): Promise<void> {
      const path = dom.clientPath.value.trim();
      settings().dockerClientPath = path;
      await persistConfig();
      if (disposed) return;
      toast(path ? '客户端路径已保存' : '已清空路径（下次启动将自动探测）', 'success');
      void refreshClientStatus();
    }

    async function startClient(): Promise<void> {
      const path = dom.clientPath.value.trim();
      if (!path) {
        toast('请先填写或探测 Docker 客户端路径', 'error');
        return;
      }
      try {
        await bridge.startDockerClient(path);
        if (!disposed) {
          toast('Docker 客户端已启动', 'success');
          window.setTimeout(() => {
            if (!disposed) void refreshClientStatus();
          }, 3000);
        }
      } catch (err) {
        if (!disposed) toast('启动失败：' + errText(err), 'error');
      }
    }

    /* ---------------- 站点与镜像地址 ---------------- */

    function selectedRegistry(): DockerRegistry | null {
      return registries.find((r) => r.id === dom.registrySelect.value) ?? null;
    }

    function renderRegistrySelect(): void {
      dom.registrySelect.replaceChildren();
      if (!registries.length) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = '未配置站点（可选）';
        dom.registrySelect.append(option);
        dom.registrySelect.disabled = true;
        return;
      }
      dom.registrySelect.disabled = false;
      for (const reg of registries) {
        const option = document.createElement('option');
        option.value = reg.id;
        option.textContent = `${reg.label} → ${reg.ip}`;
        dom.registrySelect.append(option);
      }
      const saved = typeof settings().dockerRegistryId === 'string' ? settings().dockerRegistryId : '';
      if (saved && registries.some((r) => r.id === saved)) {
        dom.registrySelect.value = saved;
      }
    }

    function syncSiteInputs(): void {
      const reg = selectedRegistry();
      dom.regLabelInput.value = reg ? reg.label : '';
      dom.regIpInput.value = reg ? reg.ip : '';
    }

    async function saveInlineSite(): Promise<void> {
      const ip = dom.regIpInput.value.trim();
      const labelInput = dom.regLabelInput.value.trim();
      if (!isValidIp(ip)) {
        toast('请填写合法的站点 IP（如 10.0.0.10）', 'error');
        dom.regIpInput.focus();
        return;
      }
      const current = selectedRegistry();
      let selectedId: string;
      if (current) {
        current.label = labelInput || current.label || `站点 ${registries.indexOf(current) + 1}`;
        current.ip = ip;
        selectedId = current.id;
      } else {
        const created: DockerRegistry = {
          id: newRegistryId(),
          label: labelInput || `站点 ${registries.length + 1}`,
          ip,
        };
        registries.push(created);
        selectedId = created.id;
      }
      settings().dockerRegistryId = selectedId;
      settings().dockerRegistries = registries.map((r) => ({ ...r }));
      await persistConfig();
      if (disposed) return;
      renderRegistrySelect();
      dom.registrySelect.value = selectedId;
      syncSiteInputs();
      updateImageTarget();
      toast('站点已保存', 'success');
    }

    function buildTarget(): TargetResult {
      const reg = selectedRegistry();
      const raw = dom.imageRef.value.trim();
      if (!raw) return { ok: false, reason: '请输入镜像地址', reg, kind: 'none' };
      const { host, repo } = splitRef(raw);
      const kind = hostKind(host);
      if (!host || kind === 'none') {
        return {
          ok: false,
          reason: '请输入完整镜像地址（包含仓库地址，如 registry.example.com/ns/nginx:1.1.1）',
          reg,
          kind,
        };
      }
      if (!repo) return { ok: false, reason: '请输入镜像名（如 ns/nginx:1.1.1）', reg, kind };
      const target = `${host}/${repo}`;
      return { ok: true, target, reg, kind, partial: repo.endsWith('/'), host };
    }

    function updateHostsLine(t: TargetResult): void {
      const parts: string[] = [];
      const domain = hostName(t.host || '');
      if (t.kind === 'ip') {
        const hit = registries.find((r) => r.ip === domain);
        parts.push(`直接连接 <code>${escHtml(domain)}</code>${hit ? `（${escHtml(hit.label)}）` : ''}，不改 hosts`);
      } else if (t.kind === 'domain') {
        if (t.reg) {
          parts.push(`<code>${escHtml(domain)}</code> → <b>${escHtml(t.reg.ip)}</b>（拉取 / 推送时写入，完成后还原）`);
        } else {
          parts.push(`<code>${escHtml(domain)}</code> 未选择站点，将通过 DNS 直接解析，不改 hosts`);
        }
      } else {
        parts.push('—（填写完整镜像地址后显示）');
      }
      if (hostsInfo && hostsInfo.domain && hostsInfo.ip) {
        parts.push(`当前 hosts 映射：<code>${escHtml(hostsInfo.domain)} → ${escHtml(hostsInfo.ip)}</code>`);
      }
      dom.imageHosts.innerHTML = parts.join('　·　');
    }

    function updateImageTarget(): void {
      const t = buildTarget();
      dom.imageTarget.textContent = t.ok ? t.target ?? '' : t.reason || '—';
      dom.imageTarget.classList.toggle('is-empty', !t.ok);
      dom.imageTarget.classList.toggle('is-partial', !!t.ok && !!t.partial);
      updateHostsLine(t);
    }

    async function loadHostsInfo(): Promise<void> {
      try {
        hostsInfo = await bridge.dockerHostsInfo();
      } catch {
        hostsInfo = null;
      }
      if (!disposed) updateImageTarget();
    }

    /* ---------------- 站点管理弹窗 ---------------- */

    function newRegistryId(): string {
      return `reg-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
    }

    function renderRegRows(): void {
      dom.regList.replaceChildren();
      if (!regRows.length) {
        dom.regList.innerHTML = '<div class="dk-hint">还没有站点。点击下方「添加站点」录入名称与 IP。</div>';
        return;
      }
      regRows.forEach((row, index) => {
        const item = document.createElement('div');
        item.className = 'dk-reg-row';
        item.innerHTML = `
          <input type="text" class="dk-input" data-reg-label="${index}" placeholder="站点名称（如：测试站点）" value="${escHtml(
            row.label,
          )}" />
          <input type="text" class="dk-input dk-reg-ip" data-reg-ip="${index}" placeholder="IP 地址（如：10.0.0.10）" value="${escHtml(
            row.ip,
          )}" />
          <button type="button" class="dk-btn ghost small" data-reg-del="${index}">删除</button>
        `;
        dom.regList.append(item);
      });
    }

    function syncRegRowsFromDom(): void {
      dom.regList.querySelectorAll<HTMLInputElement>('[data-reg-label]').forEach((input) => {
        const idx = Number(input.dataset.regLabel);
        if (regRows[idx]) regRows[idx].label = input.value;
      });
      dom.regList.querySelectorAll<HTMLInputElement>('[data-reg-ip]').forEach((input) => {
        const idx = Number(input.dataset.regIp);
        if (regRows[idx]) regRows[idx].ip = input.value;
      });
    }

    function openRegistriesModal(): void {
      regRows = registries.map((r) => ({ ...r }));
      renderRegRows();
      dom.modalRegistries.classList.remove('hidden');
    }

    function closeRegistriesModal(): void {
      dom.modalRegistries.classList.add('hidden');
    }

    async function saveRegistries(): Promise<void> {
      syncRegRowsFromDom();
      const cleaned: DockerRegistry[] = [];
      for (const row of regRows) {
        const label = row.label.trim();
        const ip = row.ip.trim();
        if (!label && !ip) continue;
        if (!label) {
          toast('站点名称不能为空', 'error');
          return;
        }
        if (!isValidIp(ip)) {
          toast(`站点「${label}」的 IP 地址不合法`, 'error');
          return;
        }
        cleaned.push({ id: row.id || newRegistryId(), label, ip });
      }
      registries = cleaned;
      settings().dockerRegistries = cleaned;
      const selectedId = dom.registrySelect.value;
      if (!cleaned.some((r) => r.id === selectedId)) {
        const first = cleaned[0];
        if (first) settings().dockerRegistryId = first.id;
        else delete settings().dockerRegistryId;
      }
      await persistConfig();
      if (disposed) return;
      renderRegistrySelect();
      syncSiteInputs();
      updateImageTarget();
      closeRegistriesModal();
      toast(cleaned.length ? '站点已保存' : '已清空站点配置', 'success');
    }

    /* ---------------- 镜像任务日志与进度 ---------------- */

    function setImageState(text: string, tone: 'idle' | 'busy' | 'ok' | 'error'): void {
      dom.imageState.textContent = text;
      dom.imageState.dataset.tone = tone;
    }

    function scheduleLogRender(): void {
      if (imageLogTimer !== null) return;
      imageLogTimer = window.setTimeout(() => {
        imageLogTimer = null;
        if (disposed) return;
        dom.imageLog.textContent = imageLogLines.join('\n');
        if (imageLogAutoScroll) dom.imageLog.scrollTop = dom.imageLog.scrollHeight;
      }, 50);
    }

    function appendLog(line: string): void {
      imageLogAutoScroll =
        dom.imageLog.scrollTop + dom.imageLog.clientHeight >= dom.imageLog.scrollHeight - 40;
      imageLogLines.push(line);
      if (imageLogLines.length > IMAGE_LOG_MAX) {
        imageLogLines = imageLogLines.slice(-IMAGE_LOG_MAX);
      }
      scheduleLogRender();
    }

    function replaceLastLog(line: string): void {
      imageLogAutoScroll =
        dom.imageLog.scrollTop + dom.imageLog.clientHeight >= dom.imageLog.scrollHeight - 40;
      if (!imageLogLines.length) imageLogLines.push(line);
      else imageLogLines[imageLogLines.length - 1] = line;
      scheduleLogRender();
    }

    function clearLog(): void {
      imageLogLines = [];
      imageLogAutoScroll = true;
      if (imageLogTimer !== null) {
        window.clearTimeout(imageLogTimer);
        imageLogTimer = null;
      }
      dom.imageLog.textContent = '等待操作…';
      dom.imageLog.scrollTop = 0;
    }

    function setImageBusy(busy: boolean): void {
      imageBusy = busy;
      dom.btnPull.disabled = busy;
      dom.btnPush.disabled = busy;
      dom.btnCancel.disabled = !busy;
    }

    function onImageProgress(evt: DockerImageProgress): void {
      if (!evt || !evt.type || disposed) return;
      if (evt.type === 'start') {
        setImageState(evt.action === 'push' ? '推送中…' : '拉取中…', 'busy');
        appendLog('▶ ' + (evt.action === 'push' ? '推送' : '拉取') + ' ' + (evt.target || ''));
        if (evt.registry) appendLog('  站点：' + evt.registry);
        if (evt.hosts) appendLog('  hosts：' + evt.hosts);
        if (evt.localRef) appendLog('  本地镜像：' + evt.localRef);
        if (evt.cli) appendLog('  docker CLI：' + evt.cli);
      } else if (evt.type === 'stage') {
        appendLog('—— ' + (evt.label || ''));
      } else if (evt.type === 'line') {
        if (evt.replace) replaceLastLog(evt.line || '');
        else appendLog(evt.line || '');
      } else if (evt.type === 'lines' && Array.isArray(evt.lines)) {
        for (const item of evt.lines) {
          if (!item || typeof item.line !== 'string') continue;
          if (item.replace) replaceLastLog(item.line);
          else appendLog(item.line);
        }
      } else if (evt.type === 'done') {
        appendLog(evt.ok ? '✔ ' + (evt.message || '完成') : '✘ ' + (evt.message || '失败'));
        setImageState(
          evt.ok ? '完成' : evt.cancelled ? '已取消' : '失败',
          evt.ok ? 'ok' : evt.cancelled ? 'idle' : 'error',
        );
        setImageBusy(false);
        void loadHostsInfo();
      }
    }

    async function runImage(action: 'pull' | 'push'): Promise<void> {
      if (imageBusy) return;
      const raw = dom.imageRef.value.trim();
      if (!raw) {
        toast('请先填写镜像名', 'error');
        dom.imageRef.focus();
        return;
      }
      const t = buildTarget();
      if (!t.ok || !t.target) {
        toast(t.reason || '镜像地址不完整', 'error');
        dom.imageRef.focus();
        return;
      }
      if (t.partial) {
        toast('镜像名不完整：末尾不能是 /（如 nginx:1.1.1）', 'error');
        dom.imageRef.focus();
        return;
      }
      clearLog();
      setImageBusy(true);
      setImageState(action === 'push' ? '推送中…' : '拉取中…', 'busy');
      appendLog('目标：' + t.target);

      let result: DockerImageResult | null = null;
      try {
        result = await bridge.runDockerImage({
          action,
          image: raw,
          registry: t.reg ? { ...t.reg } : undefined,
        });
      } catch (err) {
        const msg = errText(err);
        if (disposed) return;
        appendLog('✘ ' + msg);
        setImageState('失败', 'error');
        setImageBusy(false);
        toast(msg, 'error');
        return;
      }
      if (disposed) return;
      if (!result) return;
      if (result.ok) {
        toast(action === 'push' ? '镜像已推送' : '镜像已拉取', 'success');
      } else if (result.cancelled) {
        toast('任务已取消', 'warn');
      } else {
        toast(result.error || '执行失败', 'error');
      }
      // 兜底：极少数情况下 done 事件未到达时恢复按钮状态
      setImageBusy(false);
      void loadHostsInfo();
    }

    async function cancelImage(): Promise<void> {
      try {
        const cancelled = await bridge.cancelDockerImage();
        if (!disposed) {
          appendLog(cancelled ? '… 已请求取消' : '… 当前没有进行中的任务');
        }
      } catch (err) {
        if (!disposed) toast('取消失败：' + errText(err), 'error');
      }
    }

    /* ---------------- 事件绑定 ---------------- */

    dom.btnRefresh.addEventListener('click', async () => {
      dom.btnRefresh.disabled = true;
      dom.btnRefresh.textContent = '刷新中…';
      try {
        await loadServices();
        if (!disposed) toast('已刷新服务状态');
      } finally {
        if (!disposed) {
          dom.btnRefresh.disabled = false;
          dom.btnRefresh.textContent = '刷新状态';
        }
      }
    });
    dom.btnStartAll.addEventListener('click', () => {
      void startAll();
    });
    dom.btnProbe.addEventListener('click', () => {
      void probePath();
    });
    dom.btnSavePath.addEventListener('click', () => {
      void savePath();
    });
    dom.btnStartClient.addEventListener('click', () => {
      void startClient();
    });
    dom.clientPath.addEventListener('change', () => {
      void refreshClientStatus();
    });
    dom.btnRegistries.addEventListener('click', openRegistriesModal);
    dom.btnSaveSite.addEventListener('click', () => {
      void saveInlineSite();
    });
    dom.regIpInput.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter') {
        evt.preventDefault();
        void saveInlineSite();
      }
    });
    dom.btnAddReg.addEventListener('click', () => {
      syncRegRowsFromDom();
      regRows.push({ id: newRegistryId(), label: '', ip: '' });
      renderRegRows();
    });
    dom.btnSaveRegs.addEventListener('click', () => {
      void saveRegistries();
    });
    dom.regList.addEventListener('click', (evt) => {
      const target = evt.target as HTMLElement | null;
      const del = target?.closest<HTMLElement>('[data-reg-del]');
      if (!del) return;
      syncRegRowsFromDom();
      const idx = Number(del.dataset.regDel);
      if (Number.isInteger(idx)) {
        regRows.splice(idx, 1);
        renderRegRows();
      }
    });
    dom.registrySelect.addEventListener('change', () => {
      const reg = selectedRegistry();
      if (reg) settings().dockerRegistryId = reg.id;
      void persistConfig();
      syncSiteInputs();
      updateImageTarget();
    });
    dom.imageRef.addEventListener('input', updateImageTarget);
    dom.btnPull.addEventListener('click', () => {
      void runImage('pull');
    });
    dom.btnPush.addEventListener('click', () => {
      void runImage('push');
    });
    dom.btnCancel.addEventListener('click', () => {
      void cancelImage();
    });
    dom.btnClearLog.addEventListener('click', clearLog);

    container.querySelectorAll<HTMLElement>('[data-dk-close]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.dataset.dkClose === 'registries') closeRegistriesModal();
      });
    });

    onCleanup(() => {
      disposed = true;
      if (imageLogTimer !== null) {
        window.clearTimeout(imageLogTimer);
        imageLogTimer = null;
      }
      if (imageBusy) void bridge.cancelDockerImage().catch(() => undefined);
      if (unsubProgress) {
        unsubProgress();
        unsubProgress = null;
      }
    });

    /* ---------------- 初始化 ---------------- */

    void (async () => {
      try {
        config = await bridge.loadConfig();
      } catch (err) {
        if (!disposed) toast('读取配置失败：' + errText(err), 'error');
      }
      if (disposed) return;
      registries = readRegistries();
      renderRegistrySelect();
      syncSiteInputs();
      updateImageTarget();

      try {
        const unsub = await bridge.on<DockerImageProgress>('docker-image-progress', onImageProgress);
        if (disposed) unsub();
        else unsubProgress = unsub;
      } catch {
        // 事件订阅失败不阻塞页面基础功能
      }
      void loadHostsInfo();
      void loadServices();
      void loadClientPath();
    })();
  },
};

function inTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
