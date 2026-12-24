'use strict';

/**
 * 品牌图形：低饱和蓝灰圆角方块 + 白色「工具箱」。
 * 纯像素绘制（BGRA），供 make-icons.cjs 生成 PNG/ICO，自包含、不依赖其他工程。
 */

const BRAND = { b: 0xee, g: 0x82, r: 0x52, a: 255 }; // #5282EE 偏柔和蓝，与界面 accent 协调

function inRoundRect(x, y, cx, cy, halfW, halfH, r) {
  if (Math.abs(x - cx) > halfW || Math.abs(y - cy) > halfH) return false;
  if (Math.abs(x - cx) <= halfW - r || Math.abs(y - cy) <= halfH - r) return true;
  const dx = Math.abs(x - cx) - (halfW - r);
  const dy = Math.abs(y - cy) - (halfH - r);
  return dx * dx + dy * dy <= r * r;
}

function drawIconPixels(size) {
  const buf = Buffer.alloc(size * size * 4);
  const W = size;
  const bgRadius = Math.round(W * 0.2);
  const WHITE = { b: 255, g: 255, r: 255, a: 255 };

  const setPixel = (i, color) => {
    buf[i] = color.b;
    buf[i + 1] = color.g;
    buf[i + 2] = color.r;
    buf[i + 3] = color.a;
  };

  const box = {
    handle: { cx: 0.5, cy: 0.21, hw: 0.14, hh: 0.045, r: 0.045 },
    body: { cx: 0.5, cy: 0.53, hw: 0.235, hh: 0.265, r: 0.07 },
    seamY0: 0.495,
    seamY1: 0.55,
    seamX0: 0.27,
    seamX1: 0.73,
    lock: { cx: 0.5, cy: 0.5225, hw: 0.05, hh: 0.026 },
  };

  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (!inRoundRect(x, y, W / 2, W / 2, W / 2, W / 2, bgRadius)) {
        buf[i] = 0;
        buf[i + 1] = 0;
        buf[i + 2] = 0;
        buf[i + 3] = 0;
        continue;
      }
      setPixel(i, BRAND);

      const nx = x / W;
      const ny = y / W;

      const onHandle = inRoundRect(x, y, box.handle.cx * W, box.handle.cy * W, box.handle.hw * W, box.handle.hh * W, box.handle.r * W);
      const onBody = inRoundRect(x, y, box.body.cx * W, box.body.cy * W, box.body.hw * W, box.body.hh * W, box.body.r * W);
      if (onHandle || onBody) {
        setPixel(i, WHITE);
      }

      if (ny >= box.seamY0 && ny <= box.seamY1 && nx >= box.seamX0 && nx <= box.seamX1) {
        setPixel(i, BRAND);
      }
      if (
        Math.abs(x - box.lock.cx * W) <= box.lock.hw * W &&
        Math.abs(y - box.lock.cy * W) <= box.lock.hh * W
      ) {
        setPixel(i, WHITE);
      }
    }
  }
  return buf;
}

module.exports = { drawIconPixels, BRAND };
