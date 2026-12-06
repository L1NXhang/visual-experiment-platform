// 模型页共用的物理常量与 2D 绘制工具
// ---------------------------------------------------------------------------
// 物理量一律用国际单位（m / s / kg）算，显示时才换成 km、km/s、天。
// 数值口径与 data/solar-system.js、physics/kepler.js 完全一致，不另起一套。

import { CONST, SUN, PLANET_BY_ID } from '../../data/solar-system.js';

export const G = CONST.G;
export const C = CONST.C;
export const AU = CONST.AU;
export const DAY = CONST.DAY;
export const GM_SUN = SUN.gm;
export const EARTH = PLANET_BY_ID.earth;
export const GM_EARTH = EARTH.gm;
export const R_EARTH = EARTH.radiusMean;
export const JUPITER = PLANET_BY_ID.jupiter;

export const num = (v, d = 2) =>
  Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

/** 科学计数法 → 带 <sup> 的 HTML */
export const sci = (v, d = 3) => {
  const [m, e] = Number(v).toExponential(d).split('e');
  return `${Number(m)}×10<sup>${e}</sup>`;
};

/** 画布按 DPR 放大，返回逻辑宽高与 ctx */
export function setupCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 800;
  const h = canvas.clientHeight || 600;
  const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h, dpr };
}

/** 确定性伪随机：同一 seed 下星图不变 */
function lcg(seed) {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

/** 深空底：暗径向渐变 + 星点（与全站暗调一致，不抢主体） */
export function paintSpace(ctx, w, h, seed = 20261205) {
  const g = ctx.createRadialGradient(w * 0.5, h * 0.45, 0, w * 0.5, h * 0.45, Math.max(w, h) * 0.75);
  g.addColorStop(0, '#0a1020');
  g.addColorStop(0.55, '#060912');
  g.addColorStop(1, '#03050a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  const rnd = lcg(seed);
  const n = Math.round((w * h) / 5200);
  for (let i = 0; i < n; i++) {
    const x = rnd() * w, y = rnd() * h;
    const m = rnd();
    const r = 0.3 + m * m * 1.1;
    const a = 0.15 + m * 0.6;
    const tint = rnd();
    const rgb = tint < 0.75 ? '255,255,255' : tint < 0.9 ? '190,215,255' : '255,228,190';
    ctx.fillStyle = `rgba(${rgb},${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** 带光晕的圆点 */
export function dot(ctx, x, y, r, color, glow = 0) {
  if (glow > 0) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r + glow);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r + glow, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** 文字标注 */
export function label(ctx, text, x, y, { color = '#a9b4c6', size = 12, align = 'left', weight = 500, mono = false } = {}) {
  ctx.font = `${weight} ${size}px ${mono ? 'var(--font-mono)' : 'var(--font-sans)'}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** 箭头 */
export function arrow(ctx, x1, y1, x2, y2, color, width = 1.5) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const head = Math.max(6, width * 4);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(ang - 0.42), y2 - head * Math.sin(ang - 0.42));
  ctx.lineTo(x2 - head * Math.cos(ang + 0.42), y2 - head * Math.sin(ang + 0.42));
  ctx.closePath();
  ctx.fill();
}

/** 椭圆轨道路径（焦点在原点时，中心要偏 a·e） */
export function ellipsePath(ctx, cx, cy, a, b, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(cx, cy, a, b, rot, 0, Math.PI * 2);
}

/** 天体表面：带受光渐变的球 */
export function planet(ctx, x, y, r, base = '#3d6ea8', shade = '#0b1524') {
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
  g.addColorStop(0, base);
  g.addColorStop(0.7, shade);
  g.addColorStop(1, '#04070d');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** 轨道虚线 */
export function dashed(ctx, color = 'rgba(255,255,255,0.22)', dash = [3, 4], width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
}
export function solid(ctx, color = 'rgba(255,255,255,0.35)', width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash([]);
}
