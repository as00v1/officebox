import '../styles/tools.css';
import type { AppModule } from '../shell/contracts';
import { copyText, toast } from './shared';

interface RegexMatch {
  full: string;
  index: number;
  groups: Array<string | undefined>;
}

function splitRegexLiteral(raw: string): { pattern: string; flags: string } | null {
  if (!raw || raw[0] !== '/') return null;
  for (let i = raw.length - 1; i > 0; i--) {
    if (raw[i] !== '/') continue;
    let bs = 0;
    for (let j = i - 1; j >= 0 && raw[j] === '\\'; j--) bs++;
    if (bs % 2 === 0) return { pattern: raw.slice(1, i), flags: raw.slice(i + 1) };
  }
  return null;
}

function q<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`缺少元素 ${selector}`);
  return el;
}

export const regexModule: AppModule = {
  id: 'regex',
  title: '正则测试',
  summary: '正则表达式实时匹配、高亮与捕获组查看',

  mount({ container, onCleanup }) {
    container.innerHTML = `
      <section class="page tool-page">
        <header class="page-head">
          <p class="eyebrow">工具 · REGEX</p>
          <h1>正则测试</h1>
          <p class="lede">输入正则与测试文本，实时高亮所有匹配，查看捕获组。</p>
        </header>

        <article class="card tool-card">
          <div class="card-head">
            <h2>正则工具</h2>
            <div class="tool-actions">
              <span class="tool-chip" id="rx-stats">匹配：—</span>
              <button id="btn-rx-copy" type="button" class="tool-btn ghost">复制结果</button>
              <button id="btn-rx-clear" type="button" class="tool-btn ghost">清空</button>
            </div>
          </div>
          <div class="rx-row">
            <input id="rx-pattern" class="tool-input is-mono" spellcheck="false"
              placeholder="/正则表达式/gi　完整输入，含斜杠与标志（如 /^[0-9]+$/gi）" />
            <button id="btn-rx-toggle-esc" type="button" class="tool-btn ghost"
              title="单 \\ 与双 \\\\ 互转：把正则写成代码字符串（\\d → \\\\d），或从代码字符串还原">\\ ↔ \\\\</button>
          </div>
          <div class="tool-cols">
            <div class="tool-col">
              <label class="tool-label" for="rx-text">测试文本 <span>（输入即实时匹配）</span></label>
              <textarea id="rx-text" class="tool-textarea is-mono fmt-textarea" spellcheck="false"
                placeholder="粘贴要匹配的文本…"></textarea>
            </div>
            <div class="tool-col">
              <span class="tool-label">匹配高亮 <span id="rx-error"></span></span>
              <div id="rx-highlight" class="rx-highlight"></div>
            </div>
          </div>
          <div id="rx-matches" class="rx-matches"></div>
          <p class="tool-hint">黄色为命中部分；下方列表展示每个匹配的序号、位置与捕获组，可一键复制全部匹配（JSON）。</p>
        </article>
      </section>
    `;

    const pattern = q<HTMLInputElement>(container, '#rx-pattern');
    const textBox = q<HTMLTextAreaElement>(container, '#rx-text');
    const stats = q<HTMLElement>(container, '#rx-stats');
    const errEl = q<HTMLElement>(container, '#rx-error');
    const highlight = q<HTMLElement>(container, '#rx-highlight');
    const list = q<HTMLElement>(container, '#rx-matches');

    let timer: number | null = null;
    let matches: RegexMatch[] = [];

    function resetEmpty(message = ''): void {
      stats.textContent = '匹配：—';
      errEl.textContent = message;
      highlight.textContent = '';
      list.innerHTML = '';
    }

    function runRegex(): void {
      timer = null;
      const raw = pattern.value.trim();
      const text = textBox.value;
      matches = [];
      if (!raw) {
        resetEmpty();
        return;
      }
      const parsed = splitRegexLiteral(raw);
      if (!parsed) {
        resetEmpty('格式错误：请以 / 开头、以未转义的 / 结尾，如 /abc/gi');
        return;
      }
      try {
        const flags = parsed.flags.includes('g') ? parsed.flags : `${parsed.flags}g`;
        const re = new RegExp(parsed.pattern, flags);
        const found: RegexMatch[] = [];
        let m: RegExpExecArray | null;
        while ((m = re.exec(text)) !== null) {
          found.push({ full: m[0], index: m.index, groups: Array.from(m).slice(1) });
          if (m[0] === '') re.lastIndex++;
        }
        matches = found;
        errEl.textContent = '';
        stats.textContent = found.length ? `匹配：${found.length} 处` : '匹配：0 处';

        highlight.textContent = '';
        let last = 0;
        for (const mt of found) {
          highlight.appendChild(document.createTextNode(text.slice(last, mt.index)));
          const mark = document.createElement('mark');
          mark.textContent = mt.full;
          highlight.appendChild(mark);
          last = mt.index + mt.full.length;
        }
        highlight.appendChild(document.createTextNode(text.slice(last)));

        list.innerHTML = '';
        found.forEach((mt, i) => {
          const div = document.createElement('div');
          div.className = 'rx-match';
          const idx = document.createElement('b');
          idx.textContent = `#${i + 1}`;
          const full = document.createElement('span');
          full.textContent = mt.full;
          const pos = document.createElement('span');
          pos.className = 'pos';
          pos.textContent = `index ${mt.index}`;
          div.append(idx, full, pos);
          if (mt.groups.length) {
            const g = document.createElement('div');
            g.className = 'rx-group';
            g.textContent = `组: ${mt.groups.map((x, gi) => `$${gi + 1}=${x == null ? '∅' : x}`).join('   ')}`;
            div.appendChild(g);
          }
          list.appendChild(div);
        });
      } catch (err) {
        resetEmpty(`正则错误：${err instanceof Error ? err.message : String(err)}`);
      }
    }

    function schedule(): void {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(runRegex, 150);
    }

    async function copyResult(): Promise<void> {
      if (!matches.length) {
        toast('没有匹配结果可复制', 'error');
        return;
      }
      const json = JSON.stringify(
        matches.map((m) => ({ match: m.full, index: m.index, groups: m.groups })),
        null,
        2,
      );
      const ok = await copyText(json);
      toast(ok ? `已复制 ${matches.length} 个匹配结果` : '复制失败：剪贴板不可用', ok ? 'ok' : 'error');
    }

    function toggleEscaping(): void {
      const raw = pattern.value;
      if (!raw) {
        toast('请先输入正则再转换', 'error');
        return;
      }
      const hasDouble = /\\\\/.test(raw);
      pattern.value = hasDouble ? raw.replace(/\\\\/g, '\\') : raw.replace(/\\/g, '\\\\');
      schedule();
      toast(hasDouble ? '已还原：\\\\ → \\（正则写法）' : '已转义：\\ → \\\\（代码字符串写法）', 'ok');
    }

    pattern.addEventListener('input', schedule);
    textBox.addEventListener('input', schedule);
    q<HTMLButtonElement>(container, '#btn-rx-copy').addEventListener('click', () => void copyResult());
    q<HTMLButtonElement>(container, '#btn-rx-clear').addEventListener('click', () => {
      pattern.value = '';
      textBox.value = '';
      runRegex();
      pattern.focus();
    });
    q<HTMLButtonElement>(container, '#btn-rx-toggle-esc').addEventListener('click', toggleEscaping);

    onCleanup(() => {
      if (timer !== null) window.clearTimeout(timer);
    });
  },
};
