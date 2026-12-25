import '../styles/tools.css';
import type { AppModule } from '../shell/contracts';
import { copyText, toast } from './shared';

/** XML 美化（简易标签缩进，处理 CDATA/注释/声明） */
function formatXml(text: string, minify: boolean): string {
  if (minify) return text.replace(/>\s+</g, '><').trim();
  const cdata: string[] = [];
  let s = text.replace(/\r\n?/g, '\n');
  s = s.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, (m) => {
    cdata.push(m);
    return `__CDATA__${cdata.length - 1}__`;
  });
  s = s.replace(/>([^<>]+)</g, (_m, c: string) => (/^\s*$/.test(c) ? '><' : `>\n${c.trim()}\n<`));
  s = s.replace(/(>)\s*(<)/g, '$1\n$2');
  const lines = s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let indent = 0;
  const out: string[] = [];
  for (const line of lines) {
    if (/^__CDATA__\d+__$/.test(line)) {
      const idx = parseInt(line.replace(/\D/g, ''), 10);
      out.push('  '.repeat(indent) + (cdata[idx] ?? ''));
      continue;
    }
    if (/^<\//.test(line)) {
      indent = Math.max(0, indent - 1);
      out.push('  '.repeat(indent) + line);
    } else if (/^<[^!/?][^>]*\/>$/.test(line)) {
      out.push('  '.repeat(indent) + line);
    } else if (/^<[^!/?]/.test(line)) {
      out.push('  '.repeat(indent) + line);
      indent++;
    } else {
      out.push('  '.repeat(indent) + line);
    }
  }
  return out.join('\n');
}

function q<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`缺少元素 ${selector}`);
  return el;
}

export const formatModule: AppModule = {
  id: 'format',
  title: '报文格式化',
  summary: 'JSON / XML 报文一键美化、压缩、复制',

  mount({ container }) {
    container.innerHTML = `
      <section class="page tool-page">
        <header class="page-head">
          <p class="eyebrow">工具 · FORMAT</p>
          <h1>报文格式化</h1>
          <p class="lede">JSON / XML 报文美化、压缩与复制，自动识别格式。</p>
        </header>

        <article class="card tool-card">
          <div class="card-head">
            <h2>报文工具</h2>
            <div class="tool-actions">
              <span class="tool-chip" id="fmt-detect">格式：—</span>
              <button id="btn-fmt-copy" type="button" class="tool-btn ghost">复制结果</button>
              <button id="btn-fmt-clear" type="button" class="tool-btn ghost">清空</button>
              <button id="btn-fmt-minify" type="button" class="tool-btn ghost">压缩</button>
              <button id="btn-fmt-beautify" type="button" class="tool-btn primary">美化</button>
            </div>
          </div>
          <div class="tool-cols">
            <div class="tool-col">
              <label class="tool-label" for="fmt-input">输入 <span>（粘贴 JSON / XML）</span></label>
              <textarea id="fmt-input" class="tool-textarea is-mono fmt-textarea" rows="14" spellcheck="false"
                placeholder='{"name":"办公盒子","version":"1.0.0"} 或 <root><item>1</item></root>'></textarea>
            </div>
            <div class="tool-col">
              <label class="tool-label" for="fmt-output">输出 <span>（自动识别格式）</span></label>
              <textarea id="fmt-output" class="tool-textarea is-mono fmt-textarea" rows="14" readonly spellcheck="false"></textarea>
            </div>
          </div>
          <p class="tool-hint">美化：格式化缩进；压缩：去掉多余空白（JSON 保留语义）。JSON 语法错误会提示具体位置，Ctrl + Enter 快速美化。</p>
        </article>
      </section>
    `;

    const input = q<HTMLTextAreaElement>(container, '#fmt-input');
    const output = q<HTMLTextAreaElement>(container, '#fmt-output');
    const detect = q<HTMLElement>(container, '#fmt-detect');

    function processFmt(minify: boolean): void {
      const text = input.value;
      output.classList.remove('tool-error');
      if (!text.trim()) {
        output.value = '';
        detect.textContent = '格式：—';
        return;
      }
      const head = text.trim().charAt(0);
      try {
        if (head === '{' || head === '[') {
          detect.textContent = '格式：JSON';
          const value: unknown = JSON.parse(text);
          output.value = minify ? JSON.stringify(value) : JSON.stringify(value, null, 2);
        } else if (head === '<') {
          detect.textContent = '格式：XML';
          output.value = formatXml(text, minify);
        } else {
          detect.textContent = '格式：文本';
          output.value = minify ? text.replace(/\s+/g, ' ').trim() : text.trim();
        }
      } catch (err) {
        detect.textContent = '格式：—';
        output.classList.add('tool-error');
        output.value = `解析失败：${err instanceof Error ? err.message : String(err)}`;
      }
    }

    async function copyResult(): Promise<void> {
      if (!output.value) {
        toast('没有可复制的内容', 'error');
        return;
      }
      const ok = await copyText(output.value);
      toast(ok ? '已复制到剪贴板' : '复制失败：剪贴板不可用', ok ? 'ok' : 'error');
    }

    q<HTMLButtonElement>(container, '#btn-fmt-beautify').addEventListener('click', () => processFmt(false));
    q<HTMLButtonElement>(container, '#btn-fmt-minify').addEventListener('click', () => processFmt(true));
    q<HTMLButtonElement>(container, '#btn-fmt-copy').addEventListener('click', () => void copyResult());
    q<HTMLButtonElement>(container, '#btn-fmt-clear').addEventListener('click', () => {
      input.value = '';
      output.value = '';
      detect.textContent = '格式：—';
      output.classList.remove('tool-error');
      input.focus();
    });
    input.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') processFmt(false);
    });
  },
};
