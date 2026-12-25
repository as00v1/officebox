import '../styles/tools.css';
import SM4 from '../vendor/sm4.js';
import type {
  Sm4CryptOptions,
  Sm4Encoding,
  Sm4KeyFormat,
  Sm4Mode,
  Sm4OutputFormat,
  Sm4Padding,
} from '../vendor/sm4.js';
import type { AppModule } from '../shell/contracts';
import { copyText, toast } from './shared';

type KeySource = 'raw' | 'envelope';

interface Sm4Prefs {
  keySource: KeySource;
  mode: Sm4Mode;
  padding: Sm4Padding;
  keyFormat: Sm4KeyFormat;
  ivFormat: Sm4KeyFormat;
  textEncoding: Sm4Encoding;
  outputFormat: Sm4OutputFormat;
  key: string;
  iv: string;
}

/** 默认参数：CBC / PKCS7 / Text / Base64 */
const DEFAULTS: Sm4Prefs = {
  keySource: 'raw',
  mode: 'CBC',
  padding: 'PKCS7',
  keyFormat: 'text',
  ivFormat: 'text',
  textEncoding: 'utf8',
  outputFormat: 'base64',
  key: '',
  iv: '',
};

const STORE_KEY = 'officebox.sm4.prefs';

const FIELD_IDS = [
  'sm4-mode',
  'sm4-padding',
  'sm4-key-format',
  'sm4-iv-format',
  'sm4-text-encoding',
  'sm4-output-format',
] as const;

function q<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`缺少元素 ${selector}`);
  return el;
}

function pick<T extends string>(value: unknown, list: readonly T[], fallback: T): T {
  return typeof value === 'string' && (list as readonly string[]).includes(value) ? (value as T) : fallback;
}

function readPrefs(): Sm4Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Record<string, unknown>;
    return {
      keySource: raw.keySource === 'envelope' ? 'envelope' : 'raw',
      mode: pick(raw.mode, SM4.MODES, DEFAULTS.mode),
      padding: pick(raw.padding, SM4.PADDINGS, DEFAULTS.padding),
      keyFormat: raw.keyFormat === 'hex' ? 'hex' : 'text',
      ivFormat: raw.ivFormat === 'hex' ? 'hex' : 'text',
      textEncoding: raw.textEncoding === 'hex' ? 'hex' : 'utf8',
      outputFormat: raw.outputFormat === 'hex' ? 'hex' : 'base64',
      key: typeof raw.key === 'string' ? raw.key : '',
      iv: typeof raw.iv === 'string' ? raw.iv : '',
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/** 密钥信封只做基本结构校验，真正的解包与验签在加密机里 */
function validateEnvelope(raw: string): string {
  const text = raw.trim();
  if (!text) return '请粘贴密钥信封 JSON';
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return '密钥信封不是合法 JSON';
  }
  const required = ['version', 'alg', 'key', 'salt', 'iterate', 'signature'];
  const missing = required.filter((key) => !parsed[key]);
  if (missing.length) return `密钥信封缺字段：${missing.join('、')}`;
  return '';
}

export const sm4Module: AppModule = {
  id: 'sm4',
  title: 'SM4 加解密',
  summary: '国密 SM4 对称加解密，多模式 / 多填充',

  mount({ bridge, container, onCleanup }) {
    const inApp = bridge.runtime === 'tauri';

    container.innerHTML = `
      <section class="page tool-page">
        <header class="page-head sm4-page-head">
          <div>
            <p class="eyebrow">工具 · SM4</p>
            <h1>SM4 加解密</h1>
            <p class="lede">国密 SM4 对称加解密，支持 CBC / ECB / CFB / OFB / CTR 与多种填充。</p>
          </div>
          <div class="sm4-sdk-box">
            <button id="btn-sm4-import-sdk" type="button" class="tool-btn ghost sm4-mini sm4-sdk-import" hidden>导入 SDK</button>
            <span class="sm4-sdk-state" id="sm4-sdk-state" data-tone="idle">检测中…</span>
          </div>
        </header>

        <article class="card tool-card">
          <div class="card-head">
            <h2>参数</h2>
            <div class="tool-actions">
              <label class="sm4-source-label" for="sm4-key-source">密钥来源</label>
              <select id="sm4-key-source" class="tool-select sm4-source-select">
                <option value="raw">裸密钥（手填）</option>
                <option value="envelope">密钥信封（SDK）</option>
              </select>
              <span class="tool-chip" id="sm4-cipher-chip">CBC · PKCS7 · Base64</span>
              <button id="btn-sm4-default" type="button" class="tool-btn ghost">恢复默认</button>
            </div>
          </div>

          <div class="sm4-grid" id="sm4-params-raw">
            <div class="sm4-field">
              <label class="tool-label" for="sm4-mode">运算模式</label>
              <select id="sm4-mode" class="tool-select">
                <option value="CBC">CBC（密码块链）</option>
                <option value="ECB">ECB（电子密码本）</option>
                <option value="CFB">CFB（密码反馈）</option>
                <option value="OFB">OFB（输出反馈）</option>
                <option value="CTR">CTR（计数器）</option>
              </select>
            </div>
            <div class="sm4-field">
              <label class="tool-label" for="sm4-padding">填充模式</label>
              <select id="sm4-padding" class="tool-select">
                <option value="PKCS7">PKCS7</option>
                <option value="None">None（不填充）</option>
                <option value="Zeros">Zeros（补零）</option>
                <option value="ANSIX923">ANSIX923</option>
                <option value="ISO10126">ISO10126</option>
              </select>
            </div>
            <div class="sm4-field narrow">
              <label class="tool-label" for="sm4-key-format">密钥格式</label>
              <select id="sm4-key-format" class="tool-select">
                <option value="text">Text</option>
                <option value="hex">Hex</option>
              </select>
            </div>
            <div class="sm4-field wide">
              <div class="sm4-field-head">
                <label class="tool-label" for="sm4-key">密钥 <span id="sm4-key-note">（16 字节）</span></label>
                <button id="btn-sm4-rand-key" type="button" class="tool-btn ghost sm4-mini">随机</button>
              </div>
              <input id="sm4-key" class="tool-input is-mono" type="text" autocomplete="off" spellcheck="false"
                placeholder="16 个字符，或 32 位 Hex" />
            </div>
            <div class="sm4-field narrow">
              <label class="tool-label" for="sm4-iv-format">偏移格式</label>
              <select id="sm4-iv-format" class="tool-select">
                <option value="text">Text</option>
                <option value="hex">Hex</option>
              </select>
            </div>
            <div class="sm4-field wide">
              <div class="sm4-field-head">
                <label class="tool-label" for="sm4-iv">偏移（IV） <span id="sm4-iv-note">（留空按全零）</span></label>
              </div>
              <input id="sm4-iv" class="tool-input is-mono" type="text" autocomplete="off" spellcheck="false"
                placeholder="CBC / CFB / OFB / CTR 使用，16 字节" />
            </div>
            <div class="sm4-field">
              <label class="tool-label" for="sm4-text-encoding">明文编码</label>
              <select id="sm4-text-encoding" class="tool-select">
                <option value="utf8">UTF-8</option>
                <option value="hex">Hex</option>
              </select>
            </div>
            <div class="sm4-field">
              <label class="tool-label" for="sm4-output-format">密文格式</label>
              <select id="sm4-output-format" class="tool-select">
                <option value="base64">Base64</option>
                <option value="hex">Hex</option>
              </select>
            </div>
          </div>

          <div class="sm4-envelope" id="sm4-params-envelope" hidden>
            <div class="sm4-field-head">
              <label class="tool-label" for="sm4-envelope">密钥信封 JSON <span>（整段粘贴，用完请清空，不会保存）</span></label>
              <span class="tool-chip">固定 SM4 / CBC / PKCS#7 · Hex 密文</span>
            </div>
            <input id="sm4-envelope" class="tool-input is-mono" type="text" autocomplete="off" spellcheck="false"
              placeholder='{"version":"V1","alg":"SM4",...,"key":"...","signature":"..."}' />
          </div>
        </article>

        <article class="card tool-card">
          <div class="card-head">
            <h2>加解密</h2>
            <div class="tool-actions">
              <button id="btn-sm4-swap" type="button" class="tool-btn ghost">交换</button>
              <button id="btn-sm4-copy" type="button" class="tool-btn ghost">复制结果</button>
              <button id="btn-sm4-clear" type="button" class="tool-btn ghost">清空</button>
              <button id="btn-sm4-decrypt" type="button" class="tool-btn ghost">解密</button>
              <button id="btn-sm4-encrypt" type="button" class="tool-btn primary">加密</button>
            </div>
          </div>
          <div class="tool-cols">
            <div class="tool-col">
              <label class="tool-label" for="sm4-input">输入 <span>（加密读明文，解密读密文）</span></label>
              <textarea id="sm4-input" class="tool-textarea is-mono sm4-textarea" rows="12" spellcheck="false"
                placeholder="要加密的明文，或要解密的密文"></textarea>
            </div>
            <div class="tool-col">
              <label class="tool-label" for="sm4-output">输出 <span id="sm4-out-tag">（密文 · Base64）</span></label>
              <textarea id="sm4-output" class="tool-textarea is-mono sm4-textarea" rows="12" readonly spellcheck="false"></textarea>
            </div>
          </div>
          <div class="sm4-status" id="sm4-status" data-tone="idle">就绪</div>
          <p class="tool-hint">
            Ctrl + Enter 加密，Ctrl + Shift + Enter 解密。ECB 不使用偏移；CFB / OFB / CTR 为流模式，
            数据不做填充、密文与明文等长。未提供 CTS（密文窃取有实现变体，跨实现容易互通失败）。<br />
            「密钥信封（SDK）」由本机加密机解包密钥：算法固定 SM4 / CBC / PKCS#7、密文 Hex，
            需 64 位 Java 与加密机 SDK（可在设置 → 加密机 SDK 或页头「导入 SDK」选择目录导入）。
          </p>
        </article>
      </section>
    `;

    const keySourceEl = q<HTMLSelectElement>(container, '#sm4-key-source');
    const rawParams = q<HTMLElement>(container, '#sm4-params-raw');
    const envelopeBox = q<HTMLElement>(container, '#sm4-params-envelope');
    const envelopeEl = q<HTMLInputElement>(container, '#sm4-envelope');
    const modeEl = q<HTMLSelectElement>(container, '#sm4-mode');
    const paddingEl = q<HTMLSelectElement>(container, '#sm4-padding');
    const keyFormatEl = q<HTMLSelectElement>(container, '#sm4-key-format');
    const ivFormatEl = q<HTMLSelectElement>(container, '#sm4-iv-format');
    const textEncodingEl = q<HTMLSelectElement>(container, '#sm4-text-encoding');
    const outputFormatEl = q<HTMLSelectElement>(container, '#sm4-output-format');
    const keyEl = q<HTMLInputElement>(container, '#sm4-key');
    const ivEl = q<HTMLInputElement>(container, '#sm4-iv');
    const keyNote = q<HTMLElement>(container, '#sm4-key-note');
    const ivNote = q<HTMLElement>(container, '#sm4-iv-note');
    const outTag = q<HTMLElement>(container, '#sm4-out-tag');
    const chip = q<HTMLElement>(container, '#sm4-cipher-chip');
    const sdkPill = q<HTMLElement>(container, '#sm4-sdk-state');
    const importBtn = q<HTMLButtonElement>(container, '#btn-sm4-import-sdk');
    const input = q<HTMLTextAreaElement>(container, '#sm4-input');
    const output = q<HTMLTextAreaElement>(container, '#sm4-output');
    const statusEl = q<HTMLElement>(container, '#sm4-status');

    if (!inApp) {
      const option = keySourceEl.querySelector<HTMLOptionElement>('option[value="envelope"]');
      if (option) {
        option.disabled = true;
        option.textContent = '密钥信封（需客户端）';
      }
    }

    function uiParams(): Sm4Prefs {
      return {
        keySource: keySourceEl.value === 'envelope' ? 'envelope' : 'raw',
        mode: modeEl.value as Sm4Mode,
        padding: paddingEl.value as Sm4Padding,
        keyFormat: keyFormatEl.value === 'hex' ? 'hex' : 'text',
        ivFormat: ivFormatEl.value === 'hex' ? 'hex' : 'text',
        textEncoding: textEncodingEl.value === 'hex' ? 'hex' : 'utf8',
        outputFormat: outputFormatEl.value === 'hex' ? 'hex' : 'base64',
        key: keyEl.value,
        iv: ivEl.value,
      };
    }

    function savePrefs(): void {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(uiParams()));
      } catch {
        // localStorage 不可用不影响加解密
      }
    }

    function applyParams(prefs: Sm4Prefs): void {
      keySourceEl.value = prefs.keySource;
      modeEl.value = prefs.mode;
      paddingEl.value = prefs.padding;
      keyFormatEl.value = prefs.keyFormat;
      ivFormatEl.value = prefs.ivFormat;
      textEncodingEl.value = prefs.textEncoding;
      outputFormatEl.value = prefs.outputFormat;
      keyEl.value = prefs.key;
      ivEl.value = prefs.iv;
      syncUi();
    }

    /** 参数联动：流模式不谈填充、ECB 不用偏移；信封模式固定 SM4/CBC/PKCS#7 + Hex */
    function syncUi(): void {
      if (!inApp && keySourceEl.value === 'envelope') keySourceEl.value = 'raw';
      const envMode = keySourceEl.value === 'envelope';
      rawParams.hidden = envMode;
      envelopeBox.hidden = !envMode;

      const mode = modeEl.value;
      const stream = !!SM4.STREAM_MODES[mode];
      const noIv = mode === 'ECB';

      paddingEl.disabled = stream;
      paddingEl.title = stream ? `${mode} 为流模式，不使用填充` : '';

      ivEl.disabled = noIv;
      ivFormatEl.disabled = noIv;
      ivNote.textContent = noIv ? '（ECB 不使用偏移）' : '（留空按全零）';

      const hexKey = keyFormatEl.value === 'hex';
      keyNote.textContent = hexKey ? '（32 位 Hex）' : '（16 字节）';
      keyEl.placeholder = hexKey
        ? '32 位十六进制，如 0123456789abcdeffedcba9876543210'
        : '16 个字符，如 0123456789abcdef';

      const hexIv = ivFormatEl.value === 'hex';
      ivEl.placeholder = hexIv ? '32 位 Hex，留空按全零' : 'CBC / CFB / OFB / CTR 使用，16 字节';

      const outFmt = outputFormatEl.value === 'hex' ? 'Hex' : 'Base64';
      outTag.textContent = envMode ? '（密文 · Hex）' : `（密文 · ${outFmt}）`;
      chip.textContent = envMode
        ? 'SM4 · CBC · PKCS#7 · Hex'
        : `${mode} · ${stream ? '流模式' : paddingEl.value} · ${outFmt}`;
    }

    function setStatus(text: string, tone: 'ok' | 'error' | 'busy' | 'idle' = 'idle'): void {
      statusEl.textContent = text;
      statusEl.dataset.tone = tone;
    }

    function setSdkPill(text: string, tone: 'ok' | 'error' | 'idle', title = ''): void {
      sdkPill.textContent = text;
      sdkPill.dataset.tone = tone;
      sdkPill.title = title;
    }

    function setImportVisible(visible: boolean): void {
      importBtn.hidden = !visible;
    }

    async function checkSdkStatus(): Promise<void> {
      if (!inApp) {
        setImportVisible(false);
        setSdkPill('需在办公盒子中运行', 'idle');
        return;
      }
      setSdkPill('检测中…', 'idle');
      try {
        const result = await bridge.hermesStatus();
        if (result.ready) {
          setImportVisible(false);
          setSdkPill(
            `就绪 · Java ${result.javaVersion || '?'}`,
            'ok',
            [result.dll, result.sdkPath].filter(Boolean).join(' · '),
          );
          return;
        }
        const short =
          result.errType === 'SDK_NOT_FOUND'
            ? '缺加密机 SDK'
            : result.errType === 'NO_JAVA'
              ? '未检测到 64 位 Java'
              : result.errType === 'BRIDGE_NOT_FOUND'
                ? '缺少 Java 桥'
                : result.reason || '未就绪';
        setSdkPill(`不可用 · ${short}`, 'error', result.reason);
        setImportVisible(result.errType === 'SDK_NOT_FOUND' || result.errType === 'BRIDGE_NOT_FOUND');
      } catch (err) {
        setSdkPill(`检测失败 · ${err instanceof Error ? err.message : String(err)}`, 'error');
        setImportVisible(true);
      }
    }

    async function quickImportSdk(): Promise<void> {
      if (!inApp || sdkBusy) return;
      importBtn.disabled = true;
      importBtn.textContent = '选择中…';
      try {
        const res = await bridge.importSdk();
        if (res.canceled) return;
        if (res.ok) {
          toast(`已导入 ${res.files.length} 个文件`, 'ok');
          document.dispatchEvent(new CustomEvent('officebox:sdk-changed'));
        } else {
          toast(res.error || 'SDK 导入失败', 'error');
          void checkSdkStatus();
        }
      } catch (err) {
        toast(`SDK 导入失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      } finally {
        importBtn.disabled = false;
        importBtn.textContent = '导入 SDK';
      }
    }

    let sdkBusy = false;

    /** 信封模式：整段 JSON 交给本机加密机，前端不接触裸密钥 */
    async function runSdk(kind: 'encrypt' | 'decrypt', value: string): Promise<void> {
      const isEnc = kind === 'encrypt';
      const envelope = envelopeEl.value;
      const bad = validateEnvelope(envelope);
      if (bad) {
        output.value = '';
        setStatus(bad, 'error');
        envelopeEl.focus();
        return;
      }
      if (!inApp) {
        output.value = '';
        setStatus('密钥信封模式需在办公盒子中运行', 'error');
        return;
      }
      if (sdkBusy) return;
      sdkBusy = true;
      output.value = '';
      setStatus('加密机处理中…（Java 桥启动约 1 秒）', 'busy');
      try {
        const res = await bridge.hermesRun({ action: kind, text: value, envelope: envelope.trim() });
        if (res.ok) {
          output.value = res.data || '';
          output.classList.remove('tool-error');
          setStatus(
            `${isEnc ? '加密完成' : '解密完成'} · ${res.algorithm || 'SM4/CBC/PKCS#7'} · 密钥由加密机解包`,
            'ok',
          );
        } else {
          output.value = '';
          output.classList.add('tool-error');
          setStatus(`${isEnc ? '加密失败' : '解密失败'}：${res.error || '加密机无响应'}`, 'error');
          if (['SDK_NOT_FOUND', 'NO_JAVA', 'BRIDGE_NOT_FOUND'].includes(res.errType)) {
            void checkSdkStatus();
          }
        }
      } catch (err) {
        output.value = '';
        setStatus(
          `${isEnc ? '加密失败' : '解密失败'}：${err instanceof Error ? err.message : String(err)}`,
          'error',
        );
      } finally {
        sdkBusy = false;
      }
    }

    function run(kind: 'encrypt' | 'decrypt'): void {
      const isEnc = kind === 'encrypt';
      const value = input.value;
      if (!value) {
        output.value = '';
        setStatus(isEnc ? '请先填写要加密的明文' : '请先填写要解密的密文', 'error');
        input.focus();
        return;
      }
      if (keySourceEl.value === 'envelope') {
        void runSdk(kind, value);
        return;
      }

      const p = uiParams();
      const opts: Sm4CryptOptions = {
        text: value,
        key: p.key,
        keyFormat: p.keyFormat,
        iv: p.iv,
        ivFormat: p.ivFormat,
        mode: p.mode,
        padding: p.padding,
        textEncoding: p.textEncoding,
        outputFormat: p.outputFormat,
      };
      try {
        const r = isEnc ? SM4.encrypt(opts) : SM4.decrypt(opts);
        output.value = r.data;
        output.classList.remove('tool-error');
        setStatus(
          `${isEnc ? '加密完成' : '解密完成'} · ${r.mode} / ${r.padding} · ` +
            (isEnc
              ? `明文 ${r.plainBytes} 字节 → 密文 ${r.dataBytes} 字节`
              : `密文 ${r.dataBytes} 字节 → 明文 ${r.plainBytes} 字节`),
          'ok',
        );
        savePrefs();
      } catch (err) {
        output.value = '';
        output.classList.add('tool-error');
        setStatus(`${isEnc ? '加密失败：' : '解密失败：'}${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    }

    function swap(): void {
      const t = input.value;
      input.value = output.value;
      output.value = t;
      setStatus(input.value ? '已交换输入与输出（参数不变）' : '已交换：输入为空', 'idle');
    }

    function clearAll(): void {
      input.value = '';
      output.value = '';
      envelopeEl.value = '';
      output.classList.remove('tool-error');
      setStatus('已清空', 'idle');
      input.focus();
    }

    async function copyResult(): Promise<void> {
      const text = output.value;
      if (!text) {
        setStatus('输出为空，没有可复制的内容', 'error');
        return;
      }
      const ok = await copyText(text);
      if (ok) toast('已复制到剪贴板', 'ok');
      else setStatus('复制失败：剪贴板不可用', 'error');
    }

    /** 随机密钥：Hex 给 32 位十六进制，Text 给 16 个可打印字符 */
    function randomKey(): void {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      const hex = keyFormatEl.value === 'hex';
      if (hex) {
        keyEl.value = SM4.bytesToHex(bytes);
      } else {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        let s = '';
        for (let i = 0; i < 16; i++) s += chars.charAt((bytes[i] ?? 0) % chars.length);
        keyEl.value = s;
      }
      setStatus(`已生成随机密钥（${hex ? 'Hex 32 位' : 'Text 16 字节'}）`, 'idle');
      savePrefs();
    }

    function restoreDefaults(): void {
      applyParams({ ...DEFAULTS });
      envelopeEl.value = '';
      savePrefs();
      setStatus('参数已恢复默认', 'idle');
    }

    q<HTMLButtonElement>(container, '#btn-sm4-encrypt').addEventListener('click', () => run('encrypt'));
    q<HTMLButtonElement>(container, '#btn-sm4-decrypt').addEventListener('click', () => run('decrypt'));
    q<HTMLButtonElement>(container, '#btn-sm4-swap').addEventListener('click', swap);
    q<HTMLButtonElement>(container, '#btn-sm4-clear').addEventListener('click', clearAll);
    q<HTMLButtonElement>(container, '#btn-sm4-copy').addEventListener('click', () => void copyResult());
    q<HTMLButtonElement>(container, '#btn-sm4-rand-key').addEventListener('click', randomKey);
    q<HTMLButtonElement>(container, '#btn-sm4-default').addEventListener('click', restoreDefaults);
    importBtn.addEventListener('click', () => void quickImportSdk());

    const onSdkChanged = (): void => {
      void checkSdkStatus();
    };
    document.addEventListener('officebox:sdk-changed', onSdkChanged);
    onCleanup(() => document.removeEventListener('officebox:sdk-changed', onSdkChanged));

    keySourceEl.addEventListener('change', () => {
      syncUi();
      savePrefs();
      if (keySourceEl.value === 'envelope') {
        void checkSdkStatus();
        setStatus('密钥信封模式：固定 SM4/CBC/PKCS#7 · Hex 密文，粘贴信封即可使用', 'idle');
      } else {
        setStatus('已切回裸密钥模式', 'idle');
      }
    });

    for (const id of FIELD_IDS) {
      q<HTMLSelectElement>(container, `#${id}`).addEventListener('change', () => {
        syncUi();
        savePrefs();
      });
    }
    for (const el of [keyEl, ivEl]) {
      el.addEventListener('change', savePrefs);
    }

    // Ctrl+Enter 加密；Ctrl+Shift+Enter 解密（输入框内直接可用）
    container.addEventListener('keydown', (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.key !== 'Enter') return;
      event.preventDefault();
      run(event.shiftKey ? 'decrypt' : 'encrypt');
    });

    applyParams(readPrefs());
    input.focus();
    void checkSdkStatus();
  },
};
