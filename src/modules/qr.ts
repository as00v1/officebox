import '../styles/tools.css';
import qrcode from '../vendor/qrcode.js';
import type { AppModule } from '../shell/contracts';
import { toast } from './shared';

function q<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`缺少元素 ${selector}`);
  return el;
}

export const qrModule: AppModule = {
  id: 'qr',
  title: '二维码',
  summary: '输入文本离线生成二维码',

  mount({ container }) {
    container.innerHTML = `
      <section class="page tool-page">
        <header class="page-head">
          <p class="eyebrow">工具 · QR CODE</p>
          <h1>二维码生成</h1>
          <p class="lede">输入任意文本离线生成二维码，不会上传任何内容。</p>
        </header>

        <article class="card tool-card">
          <div class="card-head">
            <h2>生成二维码</h2>
            <div class="tool-actions">
              <button id="btn-qr-clear" type="button" class="tool-btn ghost">清空</button>
              <button id="btn-qr-download" type="button" class="tool-btn ghost">保存 PNG</button>
              <button id="btn-qr-generate" type="button" class="tool-btn primary">生成二维码</button>
            </div>
          </div>
          <textarea id="qr-text" class="tool-textarea is-mono qr-textarea" rows="4" spellcheck="false"
            placeholder="输入文本 / 网址 / WiFi 配置（如 WIFI:T:WPA;S:名称;P:密码;;）…"></textarea>
          <p id="qr-error" class="tool-hint tool-error" hidden></p>
          <div class="qr-preview" id="qr-preview"><span class="qr-empty">输入文本后点击「生成二维码」</span></div>
          <p class="tool-hint">手机扫码即可识别内容；支持网址、纯文本、WiFi 配置、vCard 等任意文本，Ctrl + Enter 快速生成。</p>
        </article>
      </section>
    `;

    const text = q<HTMLTextAreaElement>(container, '#qr-text');
    const preview = q<HTMLElement>(container, '#qr-preview');
    const errorEl = q<HTMLElement>(container, '#qr-error');
    let qrCanvas: HTMLCanvasElement | null = null;

    function showError(message: string): void {
      errorEl.textContent = message;
      errorEl.hidden = false;
    }

    function clearError(): void {
      errorEl.textContent = '';
      errorEl.hidden = true;
    }

    function generate(): void {
      clearError();
      const value = text.value;
      if (!value.trim()) {
        showError('请输入要生成二维码的文本内容');
        return;
      }
      try {
        const qr = qrcode(0, 'M');
        qr.addData(value);
        qr.make();
        const count = qr.getModuleCount();
        const size = Math.max(220, count * 8);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          showError('当前环境不支持 Canvas');
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);
        const cell = size / count;
        ctx.fillStyle = '#000000';
        for (let r = 0; r < count; r++) {
          for (let c = 0; c < count; c++) {
            if (qr.isDark(r, c)) ctx.fillRect(c * cell, r * cell, Math.ceil(cell), Math.ceil(cell));
          }
        }
        preview.replaceChildren(canvas);
        qrCanvas = canvas;
      } catch (err) {
        showError(`生成失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }

    function download(): void {
      if (!qrCanvas) {
        toast('请先生成二维码', 'error');
        return;
      }
      const link = document.createElement('a');
      link.href = qrCanvas.toDataURL('image/png');
      link.download = `qrcode-${Date.now()}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      toast('已触发 PNG 下载', 'ok');
    }

    q<HTMLButtonElement>(container, '#btn-qr-generate').addEventListener('click', generate);
    q<HTMLButtonElement>(container, '#btn-qr-clear').addEventListener('click', () => {
      text.value = '';
      preview.innerHTML = '<span class="qr-empty">输入文本后点击「生成二维码」</span>';
      clearError();
      qrCanvas = null;
      text.focus();
    });
    q<HTMLButtonElement>(container, '#btn-qr-download').addEventListener('click', download);
    text.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') generate();
    });
  },
};
