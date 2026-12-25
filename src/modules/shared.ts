/** 纯前端工具模块共用的小能力：剪贴板与轻提示 */

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 权限或焦点受限，走兜底
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

let toastHost: HTMLElement | null = null;

export function toast(message: string, tone: 'ok' | 'error' | '' = ''): void {
  if (!toastHost || !toastHost.isConnected) {
    toastHost = document.createElement('div');
    document.body.appendChild(toastHost);
  }
  toastHost.innerHTML = '';
  const item = document.createElement('div');
  item.className = 'tool-toast' + (tone ? ` is-${tone}` : '');
  item.textContent = message;
  toastHost.appendChild(item);
  window.setTimeout(() => {
    if (item.isConnected) item.remove();
  }, 2000);
}
