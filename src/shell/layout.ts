import type { AppModule, RuntimeSnapshot } from './contracts';

export interface Layout {
  readonly outlet: HTMLElement;
  setActive(module: AppModule): void;
  setRuntime(snapshot: RuntimeSnapshot, versionLabel: string | null): void;
}

const BRAND_MARK = `
  <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
    <rect x="1" y="1" width="30" height="30" rx="7" fill="currentColor" />
    <rect x="11.5" y="5" width="9" height="3" rx="1.5" fill="#fff" />
    <rect x="8.5" y="8.5" width="15" height="17" rx="2.5" fill="#fff" />
    <rect x="8.6" y="15.8" width="14.8" height="1.8" fill="currentColor" />
    <rect x="14.7" y="16.3" width="2.6" height="0.9" fill="#fff" />
  </svg>
`;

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

export function createLayout(root: HTMLElement, modules: readonly AppModule[]): Layout {
  root.replaceChildren();

  const shell = el('div', 'shell');
  const sidebar = el('aside', 'sidebar');
  const brand = el('div', 'brand');
  const brandMark = el('div', 'brand-mark');
  brandMark.innerHTML = BRAND_MARK;
  const brandText = el('div', 'brand-text');
  brandText.append(el('strong', undefined, '办公盒子'), el('span', undefined, 'Tauri 2 桌面端'));
  brand.append(brandMark, brandText);

  const nav = el('nav', 'nav');
  nav.setAttribute('aria-label', '主导航');
  const footer = el('div', 'sidebar-foot', '框架基线 · 业务功能未迁移');
  sidebar.append(brand, nav, footer);

  const workspace = el('section', 'workspace');
  const topbar = el('header', 'topbar');
  const viewTitle = el('span', 'topbar-title', '');
  const badge = el('span', 'badge badge-pending', '初始化中');
  topbar.append(viewTitle, badge);

  const outlet = el('main', 'stage');
  workspace.append(topbar, outlet);
  shell.append(sidebar, workspace);
  root.append(shell);

  const buttons = new Map<string, HTMLButtonElement>();
  for (const module of modules) {
    const button = el('button', 'nav-item');
    button.type = 'button';
    button.dataset.module = module.id;
    button.title = module.summary;
    button.append(el('span', undefined, module.title));
    button.addEventListener('click', () => {
      window.location.hash = `#/${module.id}`;
    });
    buttons.set(module.id, button);
    nav.append(button);
  }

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

    setRuntime(snapshot, versionLabel) {
      badge.textContent = snapshot.label;
      badge.className = `badge ${snapshot.backendReachable ? 'badge-ok' : 'badge-warn'}`;
      footer.textContent = versionLabel
        ? `${versionLabel} · 框架基线`
        : '框架基线 · 业务功能未迁移';
    },
  };
}
