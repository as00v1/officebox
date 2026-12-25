import type { AppModule } from './contracts';

export interface Layout {
  readonly outlet: HTMLElement;
  setActive(module: AppModule): void;
  setVersion(versionLabel: string | null): void;
  /** 顶栏权限状态：true 已提权 / false 未提权 / null 不展示（如浏览器预览） */
  setAdmin(admin: boolean | null): void;
}

export interface LayoutOptions {
  onOpenSettings?: () => void;
}

const PLANNED_MODULES = ['容器运维', 'API 模拟', 'Java 检测'];

const BRAND_MARK = `
  <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <rect width="32" height="32" rx="9" fill="#3F596F" />
    <path d="M16 7.8 23.6 11.9v8.2L16 24.2l-7.6-4.1v-8.2L16 7.8Z" stroke="#FFFFFF" stroke-width="1.6" stroke-linejoin="round" />
    <path d="M8.4 11.9 16 16l7.6-4.1M16 16v8.2" stroke="#FFFFFF" stroke-width="1.6" stroke-linejoin="round" />
  </svg>
`;

const ICON_PATHS: Record<string, string> = {
  overview:
    '<rect x="2.2" y="2.2" width="5.4" height="5.4" rx="1.5"/><rect x="10.4" y="2.2" width="5.4" height="5.4" rx="1.5"/><rect x="2.2" y="10.4" width="5.4" height="5.4" rx="1.5"/><rect x="10.4" y="10.4" width="5.4" height="5.4" rx="1.5"/>',
  network:
    '<circle cx="9" cy="9" r="6.4"/><path d="M2.6 9h12.8M9 2.6c1.9 1.8 2.9 3.9 2.9 6.4s-1 4.6-2.9 6.4c-1.9-1.8-2.9-3.9-2.9-6.4s1-4.6 2.9-6.4Z"/>',
  docker:
    '<path d="M2.8 6.6 9 3l6.2 3.6v4.9L9 15.1l-6.2-3.6Z"/><path d="M2.8 6.6 9 10.2l6.2-3.6M9 10.2v4.9"/>',
  hosts:
    '<rect x="2.8" y="3.2" width="12.4" height="4.2" rx="1.3"/><rect x="2.8" y="10.4" width="12.4" height="4.2" rx="1.3"/><path d="M5.2 5.3h.01M5.2 12.5h.01"/>',
  format:
    '<path d="M5 2.6h5.6l2.8 2.8v10H5Z"/><path d="M10.4 2.8v2.8h2.8M7.2 9h4M7.2 11.6h4"/>',
  regex: '<circle cx="8" cy="8" r="4.6"/><path d="m11.4 11.4 3.4 3.4"/>',
  qr:
    '<rect x="2.8" y="2.8" width="5" height="5" rx="1"/><rect x="10.2" y="2.8" width="5" height="5" rx="1"/><rect x="2.8" y="10.2" width="5" height="5" rx="1"/><path d="M10.6 10.6h1.4v1.4h-1.4zM13.8 13.8h1.4v1.4h-1.4zM10.6 14h1M14 10.6v1.2"/>',
  sm4: '<rect x="3.4" y="8" width="11.2" height="7.2" rx="1.8"/><path d="M5.8 8V5.8a3.2 3.2 0 0 1 6.4 0V8M9 11v1.6"/>',
};

const DEFAULT_ICON = '<rect x="2.8" y="2.8" width="12.4" height="12.4" rx="3"/><path d="M6.2 9h5.6"/>';

const GEAR_ICON = `
  <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <g stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="9" cy="9" r="2.4" />
      <path d="M9 2v2.1M9 13.9V16M2 9h2.1M13.9 9H16M4 4l1.5 1.5M12.5 12.5 14 14M14 4l-1.5 1.5M5.5 12.5 4 14" />
    </g>
  </svg>
`;

function iconSvg(moduleId: string, size = 18): string {
  const paths = ICON_PATHS[moduleId] ?? DEFAULT_ICON;
  return `<svg width="${size}" height="${size}" viewBox="0 0 18 18" fill="none" aria-hidden="true"><g stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createLayout(
  root: HTMLElement,
  modules: readonly AppModule[],
  options: LayoutOptions = {},
): Layout {
  root.replaceChildren();

  const shell = el('div', 'shell');
  const sidebar = el('aside', 'sidebar');
  const brand = el('div', 'brand');
  const brandMark = el('div', 'brand-mark');
  brandMark.innerHTML = BRAND_MARK;
  const brandText = el('div', 'brand-text');
  brandText.append(el('strong', undefined, 'OfficeBox'), el('span', undefined, '办公盒子'));
  brand.append(brandMark, brandText);

  const scroll = el('div', 'sidebar-scroll');
  const nav = el('nav', 'nav');
  nav.setAttribute('aria-label', '主导航');
  nav.append(el('p', 'nav-label', '工作台'));

  const buttons = new Map<string, HTMLButtonElement>();
  for (const module of modules) {
    const button = el('button', 'nav-item');
    button.type = 'button';
    button.dataset.module = module.id;
    button.title = module.summary;
    button.innerHTML = iconSvg(module.id);
    button.append(el('span', undefined, module.title));
    button.addEventListener('click', () => {
      window.location.hash = `#/${module.id}`;
    });
    buttons.set(module.id, button);
    nav.append(button);
  }

  const planned = el('div', 'nav-planned');
  planned.append(el('p', 'nav-label', '即将上线'));
  const plannedList = el('ul', 'planned-list');
  for (const name of PLANNED_MODULES) {
    plannedList.append(el('li', undefined, name));
  }
  planned.append(plannedList);
  scroll.append(nav, planned);

  const footer = el('div', 'sidebar-foot');
  footer.append(el('div', 'sidebar-divider'));
  const settingsButton = el('button', 'sidebar-settings');
  settingsButton.type = 'button';
  settingsButton.title = '设置';
  settingsButton.innerHTML = `${GEAR_ICON}<span>设置</span>`;
  settingsButton.addEventListener('click', () => options.onOpenSettings?.());
  const versionText = el('span', 'sidebar-version', '办公盒子');
  footer.append(settingsButton, versionText);
  sidebar.append(brand, scroll, footer);

  const workspace = el('section', 'workspace');
  const topbar = el('header', 'topbar');
  const crumb = el('div', 'crumb');
  crumb.setAttribute('aria-label', '当前位置');
  const crumbRoot = el('span', 'crumb-root', '工作台');
  const crumbSep = el('span', 'crumb-sep', '/');
  const viewTitle = el('span', 'crumb-current', '');
  crumb.append(crumbRoot, crumbSep, viewTitle);

  const adminPill = el('div', 'topbar-admin is-hidden');
  adminPill.setAttribute('role', 'status');
  const adminLabel = el('span', 'admin-label');
  adminPill.append(el('span', 'admin-dot'), adminLabel);
  topbar.append(crumb, adminPill);

  const outlet = el('main', 'stage');
  workspace.append(topbar, outlet);
  shell.append(sidebar, workspace);
  root.append(shell);

  return {
    outlet,

    setActive(module) {
      viewTitle.textContent = module.title;
      document.title = `${module.title} · 办公盒子`;
      for (const [id, button] of buttons) {
        const active = id === module.id;
        button.classList.toggle('is-active', active);
        if (active) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
      }
    },

    setVersion(versionLabel) {
      versionText.textContent = versionLabel ?? '办公盒子';
    },

    setAdmin(admin) {
      if (admin === null) {
        adminPill.classList.add('is-hidden');
        return;
      }
      adminPill.classList.remove('is-hidden');
      adminPill.classList.toggle('is-warn', !admin);
      adminLabel.textContent = admin ? '管理员权限已启用' : '未启用管理员权限';
    },
  };
}
