/*!
 * SM4 加解密核心（纯前端实现，无第三方依赖）
 * 算法依据：GB/T 32907-2016《信息安全技术 SM4 分组密码算法》
 *
 * 支持能力：
 *  - 分组模式：ECB / CBC / CFB(128) / OFB / CTR
 *  - 填充方式：PKCS7 / None / Zeros / ANSIX923 / ISO10126
 *  - 输入输出编码：Hex / Base64；文本编码：UTF-8 / Hex
 */
const SM4 = (function () {
  'use strict';

  var MODES = ['CBC', 'ECB', 'CFB', 'OFB', 'CTR'];
  var PADDINGS = ['PKCS7', 'None', 'Zeros', 'ANSIX923', 'ISO10126'];
  /** 流式模式：不补位，密文长度与明文相同 */
  var STREAM_MODES = { CFB: 1, OFB: 1, CTR: 1 };

  /* ---------------- 常量表 ---------------- */

  var SBOX = new Uint8Array([
    0xd6, 0x90, 0xe9, 0xfe, 0xcc, 0xe1, 0x3d, 0xb7, 0x16, 0xb6, 0x14, 0xc2, 0x28, 0xfb, 0x2c, 0x05,
    0x2b, 0x67, 0x9a, 0x76, 0x2a, 0xbe, 0x04, 0xc3, 0xaa, 0x44, 0x13, 0x26, 0x49, 0x86, 0x06, 0x99,
    0x9c, 0x42, 0x50, 0xf4, 0x91, 0xef, 0x98, 0x7a, 0x33, 0x54, 0x0b, 0x43, 0xed, 0xcf, 0xac, 0x62,
    0xe4, 0xb3, 0x1c, 0xa9, 0xc9, 0x08, 0xe8, 0x95, 0x80, 0xdf, 0x94, 0xfa, 0x75, 0x8f, 0x3f, 0xa6,
    0x47, 0x07, 0xa7, 0xfc, 0xf3, 0x73, 0x17, 0xba, 0x83, 0x59, 0x3c, 0x19, 0xe6, 0x85, 0x4f, 0xa8,
    0x68, 0x6b, 0x81, 0xb2, 0x71, 0x64, 0xda, 0x8b, 0xf8, 0xeb, 0x0f, 0x4b, 0x70, 0x56, 0x9d, 0x35,
    0x1e, 0x24, 0x0e, 0x5e, 0x63, 0x58, 0xd1, 0xa2, 0x25, 0x22, 0x7c, 0x3b, 0x01, 0x21, 0x78, 0x87,
    0xd4, 0x00, 0x46, 0x57, 0x9f, 0xd3, 0x27, 0x52, 0x4c, 0x36, 0x02, 0xe7, 0xa0, 0xc4, 0xc8, 0x9e,
    0xea, 0xbf, 0x8a, 0xd2, 0x40, 0xc7, 0x38, 0xb5, 0xa3, 0xf7, 0xf2, 0xce, 0xf9, 0x61, 0x15, 0xa1,
    0xe0, 0xae, 0x5d, 0xa4, 0x9b, 0x34, 0x1a, 0x55, 0xad, 0x93, 0x32, 0x30, 0xf5, 0x8c, 0xb1, 0xe3,
    0x1d, 0xf6, 0xe2, 0x2e, 0x82, 0x66, 0xca, 0x60, 0xc0, 0x29, 0x23, 0xab, 0x0d, 0x53, 0x4e, 0x6f,
    0xd5, 0xdb, 0x37, 0x45, 0xde, 0xfd, 0x8e, 0x2f, 0x03, 0xff, 0x6a, 0x72, 0x6d, 0x6c, 0x5b, 0x51,
    0x8d, 0x1b, 0xaf, 0x92, 0xbb, 0xdd, 0xbc, 0x7f, 0x11, 0xd9, 0x5c, 0x41, 0x1f, 0x10, 0x5a, 0xd8,
    0x0a, 0xc1, 0x31, 0x88, 0xa5, 0xcd, 0x7b, 0xbd, 0x2d, 0x74, 0xd0, 0x12, 0xb8, 0xe5, 0xb4, 0xb0,
    0x89, 0x69, 0x97, 0x4a, 0x0c, 0x96, 0x77, 0x7e, 0x65, 0xb9, 0xf1, 0x09, 0xc5, 0x6e, 0xc6, 0x84,
    0x18, 0xf0, 0x7d, 0xec, 0x3a, 0xdc, 0x4d, 0x20, 0x79, 0xee, 0x5f, 0x3e, 0xd7, 0xcb, 0x39, 0x48,
  ]);

  var FK = [0xa3b1bac6, 0x56aa3350, 0x677d9197, 0xb27022dc];

  /** 系统参数 CK[0..31]：ck[i][j] = (4i + j) * 7 mod 256 */
  var CK = (function () {
    var ck = new Uint32Array(32);
    for (var i = 0; i < 32; i++) {
      ck[i] =
        ((((4 * i) * 7) & 0xff) << 24) |
        ((((4 * i + 1) * 7) & 0xff) << 16) |
        ((((4 * i + 2) * 7) & 0xff) << 8) |
        (((4 * i + 3) * 7) & 0xff);
      ck[i] = ck[i] >>> 0;
    }
    return ck;
  })();

  /* ---------------- 基础运算 ---------------- */

  function rotl(x, n) {
    return ((x << n) | (x >>> (32 - n))) >>> 0;
  }

  /** 非线性变换 τ：4 个字节分别过 S 盒 */
  function tau(a) {
    return (
      ((SBOX[(a >>> 24) & 0xff] << 24) |
        (SBOX[(a >>> 16) & 0xff] << 16) |
        (SBOX[(a >>> 8) & 0xff] << 8) |
        SBOX[a & 0xff]) >>>
      0
    );
  }

  /** 合成置换 T（用于加密 / 解密轮） */
  function tRound(a) {
    var b = tau(a);
    return (b ^ rotl(b, 2) ^ rotl(b, 10) ^ rotl(b, 18) ^ rotl(b, 24)) >>> 0;
  }

  /** 合成置换 T'（用于密钥扩展） */
  function tKey(a) {
    var b = tau(a);
    return (b ^ rotl(b, 13) ^ rotl(b, 23)) >>> 0;
  }

  function readWord(b, o) {
    return (((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0);
  }

  function writeWord(b, o, w) {
    b[o] = (w >>> 24) & 0xff;
    b[o + 1] = (w >>> 16) & 0xff;
    b[o + 2] = (w >>> 8) & 0xff;
    b[o + 3] = w & 0xff;
  }

  /** 密钥扩展：16 字节密钥 → 32 个轮密钥 */
  function expandKey(key) {
    if (!key || key.length !== 16) {
      throw new Error('密钥必须是 16 字节（当前 ' + (key ? key.length : 0) + ' 字节）');
    }
    var k = [
      (readWord(key, 0) ^ FK[0]) >>> 0,
      (readWord(key, 4) ^ FK[1]) >>> 0,
      (readWord(key, 8) ^ FK[2]) >>> 0,
      (readWord(key, 12) ^ FK[3]) >>> 0,
    ];
    var rk = new Uint32Array(32);
    for (var i = 0; i < 32; i++) {
      var t = (k[i + 1] ^ k[i + 2] ^ k[i + 3] ^ CK[i]) >>> 0;
      var r = (k[i] ^ tKey(t)) >>> 0;
      rk[i] = r;
      k.push(r);
    }
    return rk;
  }

  /** 单块加/解密：input[inOff..+16] → output[outOff..+16] */
  function cryptBlock(rk, input, inOff, output, outOff) {
    var x = [readWord(input, inOff), readWord(input, inOff + 4), readWord(input, inOff + 8), readWord(input, inOff + 12)];
    for (var i = 0; i < 32; i++) {
      var t = (x[i + 1] ^ x[i + 2] ^ x[i + 3] ^ rk[i]) >>> 0;
      x.push((x[i] ^ tRound(t)) >>> 0);
    }
    // 反序变换 R
    writeWord(output, outOff, x[35]);
    writeWord(output, outOff + 4, x[34]);
    writeWord(output, outOff + 8, x[33]);
    writeWord(output, outOff + 12, x[32]);
  }

  /** 128 位大端计数器 +1（CTR 用） */
  function incCounter(ctr) {
    for (var i = 15; i >= 0; i--) {
      ctr[i] = (ctr[i] + 1) & 0xff;
      if (ctr[i] !== 0) return;
    }
  }

  /* ---------------- 分组模式 ---------------- */

  /**
   * 跑完整数据（input 长度：分组模式须为 16 的倍数；流式模式任意）
   * @param {Uint32Array} rk 轮密钥（解密时传倒序）
   */
  function runMode(rk, mode, iv, input, encrypt) {
    var n = input.length;
    var out = new Uint8Array(n);
    var ks = new Uint8Array(16);
    var prev = new Uint8Array(16);
    for (var i = 0; i < 16; i++) prev[i] = iv[i];
    var ctr = new Uint8Array(16);
    var i2, j, k;

    if (mode === 'ECB') {
      for (i2 = 0; i2 < n; i2 += 16) cryptBlock(rk, input, i2, out, i2);
      return out;
    }

    if (mode === 'CBC') {
      if (encrypt) {
        for (i2 = 0; i2 < n; i2 += 16) {
          for (j = 0; j < 16; j++) ks[j] = input[i2 + j] ^ prev[j];
          cryptBlock(rk, ks, 0, out, i2);
          for (j = 0; j < 16; j++) prev[j] = out[i2 + j];
        }
      } else {
        for (i2 = 0; i2 < n; i2 += 16) {
          cryptBlock(rk, input, i2, ks, 0);
          for (j = 0; j < 16; j++) out[i2 + j] = ks[j] ^ prev[j];
          for (j = 0; j < 16; j++) prev[j] = input[i2 + j];
        }
      }
      return out;
    }

    if (mode === 'CFB') {
      // CFB128：密钥流 = E(上一段密文)，最后一段可不足 16 字节
      for (i2 = 0; i2 < n; i2 += 16) {
        cryptBlock(rk, prev, 0, ks, 0);
        var len = Math.min(16, n - i2);
        for (k = 0; k < len; k++) out[i2 + k] = input[i2 + k] ^ ks[k];
        // 加密时用刚产生的密文做反馈；解密时用输入的密文做反馈
        for (k = 0; k < len; k++) prev[k] = encrypt ? out[i2 + k] : input[i2 + k];
      }
      return out;
    }

    if (mode === 'OFB') {
      // 密钥流独立于数据：O[i] = E(O[i-1])
      for (i2 = 0; i2 < n; i2 += 16) {
        cryptBlock(rk, prev, 0, ks, 0);
        for (k = 0; k < 16; k++) prev[k] = ks[k];
        var len2 = Math.min(16, n - i2);
        for (k = 0; k < len2; k++) out[i2 + k] = input[i2 + k] ^ ks[k];
      }
      return out;
    }

    if (mode === 'CTR') {
      for (i2 = 0; i2 < n; i2 += 16) {
        for (k = 0; k < 16; k++) ctr[k] = prev[k];
        cryptBlock(rk, ctr, 0, ks, 0);
        incCounter(prev);
        var len3 = Math.min(16, n - i2);
        for (k = 0; k < len3; k++) out[i2 + k] = input[i2 + k] ^ ks[k];
      }
      return out;
    }

    throw new Error('不支持的运算模式：' + mode);
  }

  /* ---------------- 填充 ---------------- */

  function padBytes(data, padding) {
    var n = data.length;
    var rem = n % 16;
    if (padding === 'None') {
      if (rem !== 0) throw new Error('填充为 None 时数据长度必须是 16 的倍数（当前 ' + n + ' 字节）');
      return data;
    }
    if (padding === 'Zeros') {
      if (rem === 0) return data;
      var z = new Uint8Array(n + (16 - rem));
      z.set(data);
      return z;
    }
    var fill = 16 - rem; // PKCS7 风格：整倍数时也补一整块
    var out = new Uint8Array(n + fill);
    out.set(data);
    if (padding === 'PKCS7') {
      for (var i = n; i < out.length; i++) out[i] = fill;
    } else if (padding === 'ANSIX923') {
      for (var i2 = n; i2 < out.length - 1; i2++) out[i2] = 0;
      out[out.length - 1] = fill;
    } else if (padding === 'ISO10126') {
      for (var i3 = n; i3 < out.length - 1; i3++) out[i3] = Math.floor(Math.random() * 256);
      out[out.length - 1] = fill;
    } else {
      throw new Error('不支持的填充模式：' + padding);
    }
    return out;
  }

  function unpadBytes(data, padding) {
    if (padding === 'None' || !data.length) return data;
    if (padding === 'Zeros') {
      var end = data.length;
      while (end > 0 && data[end - 1] === 0) end--;
      return data.subarray(0, end);
    }
    var fill = data[data.length - 1];
    if (fill < 1 || fill > 16 || fill > data.length) {
      throw new Error('填充校验失败：末尾字节为 ' + fill + '，密钥 / 偏移 / 模式可能不匹配');
    }
    if (padding === 'PKCS7') {
      for (var i = data.length - fill; i < data.length; i++) {
        if (data[i] !== fill) throw new Error('填充校验失败：PKCS7 填充不合法，密钥 / 偏移 / 模式可能不匹配');
      }
    } else if (padding === 'ANSIX923') {
      for (var j = data.length - fill; j < data.length - 1; j++) {
        if (data[j] !== 0) throw new Error('填充校验失败：ANSIX923 填充不合法，密钥 / 偏移 / 模式可能不匹配');
      }
    }
    return data.subarray(0, data.length - fill);
  }

  /* ---------------- 编码 ---------------- */

  function bytesToHex(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return s.toUpperCase();
  }

  /** Hex → 字节；容忍空格 / 0x / 换行，长度为奇数或含非法字符时报错 */
  function hexToBytes(text) {
    var s = String(text == null ? '' : text)
      .replace(/0x/gi, '')
      .replace(/[\s,]/g, '');
    if (!s) return new Uint8Array(0);
    if (!/^[0-9a-fA-F]+$/.test(s)) throw new Error('Hex 格式不合法：含非十六进制字符');
    if (s.length % 2) throw new Error('Hex 格式不合法：长度为奇数（' + s.length + ' 个字符）');
    var out = new Uint8Array(s.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
    return out;
  }

  function bytesToBase64(bytes) {
    var bin = '';
    var CHUNK = 0x8000;
    for (var i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  function base64ToBytes(text) {
    var s = String(text == null ? '' : text).replace(/[\s]/g, '');
    if (!s) return new Uint8Array(0);
    var bin;
    try {
      bin = atob(s);
    } catch (e) {
      throw new Error('Base64 格式不合法：无法解码');
    }
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function utf8ToBytes(text) {
    return new TextEncoder().encode(String(text == null ? '' : text));
  }

  function bytesToUtf8(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (e) {
      throw new Error('解密结果不是合法的 UTF-8 文本，可把「明文编码」切到 Hex 查看原始字节');
    }
  }

  /** 按格式解出字节（格式为 hex / base64） */
  function decodeFormat(text, format) {
    return String(format).toLowerCase() === 'hex' ? hexToBytes(text) : base64ToBytes(text);
  }

  function encodeFormat(bytes, format) {
    return String(format).toLowerCase() === 'hex' ? bytesToHex(bytes) : bytesToBase64(bytes);
  }

  /* ---------------- 对外：密钥 / 偏移解析 ---------------- */

  function toKeyOrIv(raw, format, label, allowEmpty) {
    var text = String(raw == null ? '' : raw);
    if (!text) {
      if (allowEmpty) return new Uint8Array(16); // 留空按全零
      throw new Error('请填写' + label);
    }
    var bytes = String(format).toLowerCase() === 'hex' ? hexToBytes(text) : utf8ToBytes(text);
    if (allowEmpty && bytes.length === 0) return new Uint8Array(16);
    if (bytes.length !== 16) {
      throw new Error(
        label + '必须是 16 字节（' + (format === 'hex' ? '32 位 Hex' : '16 个字符') + '），当前 ' + bytes.length + ' 字节'
      );
    }
    return bytes;
  }

  /* ---------------- 对外：加密 / 解密 ---------------- */

  /**
   * @param {object} o
   *  text            输入文本
   *  key / keyFormat 密钥、密钥格式（text|hex）
   *  iv / ivFormat   偏移、偏移格式（text|hex）；留空按全零
   *  mode            运算模式
   *  padding         填充方式
   *  textEncoding    明文编码（utf8|hex）
   *  outputFormat    密文格式（base64|hex）
   * @returns {{ data: string, plainBytes: number, dataBytes: number, mode: string, padding: string, noPadding: boolean }}
   */
  function encrypt(o) {
    var mode = String(o.mode || 'CBC').toUpperCase();
    var padding = o.padding || 'PKCS7';
    if (MODES.indexOf(mode) < 0) throw new Error('不支持的运算模式：' + mode);

    var key = toKeyOrIv(o.key, o.keyFormat || 'text', '密钥', false);
    var iv = toKeyOrIv(o.iv, o.ivFormat || 'text', '偏移', true);
    var plain =
      String(o.textEncoding || 'utf8').toLowerCase() === 'hex' ? hexToBytes(o.text) : utf8ToBytes(o.text);

    var stream = !!STREAM_MODES[mode];
    var padded = stream ? plain : padBytes(plain, padding);
    var rk = expandKey(key);
    var cipher = runMode(rk, mode, iv, padded, true);

    return {
      data: encodeFormat(cipher, o.outputFormat || 'base64'),
      plainBytes: plain.length,
      dataBytes: cipher.length,
      mode: mode,
      padding: stream ? 'N/A（流模式不填充）' : padding,
      noPadding: stream,
    };
  }

  function decrypt(o) {
    var mode = String(o.mode || 'CBC').toUpperCase();
    var padding = o.padding || 'PKCS7';
    if (MODES.indexOf(mode) < 0) throw new Error('不支持的运算模式：' + mode);

    var key = toKeyOrIv(o.key, o.keyFormat || 'text', '密钥', false);
    var iv = toKeyOrIv(o.iv, o.ivFormat || 'text', '偏移', true);
    var cipher = decodeFormat(o.text, o.outputFormat || 'base64');

    var stream = !!STREAM_MODES[mode];
    if (!stream && cipher.length % 16 !== 0) {
      throw new Error('密文长度必须是 16 的倍数（当前 ' + cipher.length + ' 字节），请检查格式是否选对');
    }

    var rk = expandKey(key);
    var rkRev = new Uint32Array(rk.length);
    for (var i = 0; i < rk.length; i++) rkRev[i] = rk[rk.length - 1 - i];

    // ECB / CBC 解密要走解密轮（倒序轮密钥）；CFB / OFB / CTR 只是拿分组算法做密钥流，
    // 永远是正向加密 —— 这里传倒序会让密钥流全错，密文解不回来。
    var raw = runMode(stream ? rk : rkRev, mode, iv, cipher, false);
    var plain = stream ? raw : unpadBytes(raw, padding);

    return {
      data: String(o.textEncoding || 'utf8').toLowerCase() === 'hex' ? bytesToHex(plain) : bytesToUtf8(plain),
      plainBytes: plain.length,
      dataBytes: cipher.length,
      mode: mode,
      padding: stream ? 'N/A（流模式不填充）' : padding,
      noPadding: stream,
    };
  }

  return {
    MODES: MODES,
    PADDINGS: PADDINGS,
    STREAM_MODES: STREAM_MODES,
    expandKey: expandKey,
    encrypt: encrypt,
    decrypt: decrypt,
    // 工具（UI 与测试都会用到）
    bytesToHex: bytesToHex,
    hexToBytes: hexToBytes,
    bytesToBase64: bytesToBase64,
    base64ToBytes: base64ToBytes,
    utf8ToBytes: utf8ToBytes,
    bytesToUtf8: bytesToUtf8,
  };
})();

export default SM4;
