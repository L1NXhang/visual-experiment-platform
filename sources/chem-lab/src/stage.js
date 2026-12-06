import * as THREE from 'three';

function paintWorkbench(g, w, h) {
  const glow = g.createRadialGradient(w * .48, h * .46, 0, w * .48, h * .46, Math.max(w, h) * .74);
  glow.addColorStop(0, '#253847');
  glow.addColorStop(.58, '#17242f');
  glow.addColorStop(1, '#101820');
  g.fillStyle = glow;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#a4c8dc14';
  g.beginPath();
  const step = Math.max(24, Math.round(Math.min(w, h) / 24));
  for (let x = w / 2 % step; x < w; x += step) { g.moveTo(x, 0); g.lineTo(x, h); }
  for (let y = h / 2 % step; y < h; y += step) { g.moveTo(0, y); g.lineTo(w, y); }
  g.stroke();
}

/** 生成背景纹理（尺寸跟着视口走，上限 2048） */
export function makeStageTexture(opts = {}) {
  const w = Math.max(2, Math.min(2048, Math.round(opts.w || 1600)));
  const h = Math.max(2, Math.min(2048, Math.round(opts.h || 900)));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paintWorkbench(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  // 渐变是 sRGB 颜色，必须标成 sRGB，否则会被当线性值再编码一次而发灰
  if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 场景背景按视口比例（重新）生成：比例变了才重画 */
export function syncStageBackground(scene, w, h) {
  const aspect = (w || 1600) / (h || 900);
  const cur = scene.userData.__voidBg;
  if (cur && Math.abs(cur.aspect - aspect) < 0.02) return cur.tex;
  if (cur?.tex?.dispose) cur.tex.dispose();
  const tex = makeStageTexture({ w, h });
  scene.userData.__voidBg = { tex, aspect };
  scene.background = tex;
  return tex;
}

/** Canvas 2D（反应网络图）用同一套背景；每帧都调，所以缓存成一张离屏图 */
let cache = null, cacheW = 0, cacheH = 0;
export function fillStageGradient(g, w, h) {
  const cw = Math.max(2, Math.round(w)), ch = Math.max(2, Math.round(h));
  if (!cache || cacheW !== cw || cacheH !== ch) {
    cache = document.createElement('canvas');
    cache.width = cw;
    cache.height = ch;
    paintWorkbench(cache.getContext('2d'), cw, ch);
    cacheW = cw;
    cacheH = ch;
  }
  g.drawImage(cache, 0, 0, w, h);
}
