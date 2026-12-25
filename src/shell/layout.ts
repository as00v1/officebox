import type { AppModule } from './contracts';

export interface Layout {
  readonly outlet: HTMLElement;
  setActive(module: AppModule): void;
  setVersion(versionLabel: string | null): void;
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

const GEAR_ICON = `
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.36a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.64 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9A1.7 1.7 0 0 0 10.03 3.1V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.01A1.7 1.7 0 0 0 20.9 10H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.56 1.03Z" />
  </svg>
`;

export interface LayoutOptions {
  onOpenSettings?: () => void;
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
  brandText.append(el('strong', undefined, '办公盒子'), el('span', undefined, 'Tauri 2 桌面端'));
  brand.append(brandMark, brandText);

  const nav = el('nav', 'nav');
  nav.setAttribute('aria-label', '主导航');
  const footer = el('div', 'sidebar-foot');
  const settingsButton = el('button', 'sidebar-settings');
  settingsButton.type = 'button';
  settingsButton.title = '设置';
  settingsButton.innerHTML = `${GEAR_ICON}<span>设置</span>`;
  settingsButton.addEventListener('click', () => options.onOpenSettings?.());
  const versionText = el('span', 'sidebar-version', '办公盒子');
  footer.append(settingsButton, versionText);
  sidebar.append(brand, nav, footer);

  const workspace = el('section', 'workspace');
  const topbar = el('header', 'topbar');
  const viewTitle = el('span', 'topbar-title', '');
  topbar.append(viewTitle);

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

    setVersion(versionLabel) {
      versionText.textContent = versionLabel ?? '办公盒子';
    },
  };
}
