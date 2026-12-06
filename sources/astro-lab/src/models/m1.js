// M1 开普勒三定律
// ---------------------------------------------------------------------------
// 椭圆轨道 + 等时间扫过等面积 + T²–a³ 直线。全部用太阳的真实 GM，
// 行星位置由开普勒方程解出（不是"假装匀速"），面积用鞋带公式实算。

import { GM_SUN, AU, DAY, num, sci, dot, label, ellipsePath, dashed, solid } from './kit.js';
import { PLANETS } from '../../data/solar-system.js';
import { solveKepler, periodFromA, visViva, DEG, RAD } from '../physics/kepler.js';

const YR = 365.25 * DAY;
const SPEED = 60 * DAY; // 画面时间流速：1 秒 = 60 天
const DOTS = PLANETS.map((p) => ({
  cn: p.cn,
  a: p.el.a,
  T: periodFromA(p.el.a * AU, GM_SUN) / YR,
}));

function stateAt(a, e, T, time) {
  const M = (2 * Math.PI * (((time % T) + T) % T)) / T;
  const E = solveKepler(M * RAD, e) * DEG;
  return [a * (Math.cos(E) - e), a * Math.sqrt(1 - e * e) * Math.sin(E)];
}

/** 扇形：焦点 → 弧上各点；返回实算面积（au²，鞋带公式） */
function sector(ctx, at, t1, t2, sx, sy, px, py) {
  const N = 32;
  const pts = [];
  for (let i = 0; i <= N; i++) pts.push(at(t1 + ((t2 - t1) * i) / N));
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  for (const [x, y] of pts) ctx.lineTo(px(x), py(y));
  ctx.closePath();
  let A = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    A += x1 * y2 - x2 * y1;
  }
  return Math.abs(A) / 2;
}

export default {
  id: 'M1',
  name: '开普勒三定律',
  en: "KEPLER'S LAWS",
  lede: '轨道是椭圆、太阳在焦点上；相等时间内连线扫过相等的面积；周期的平方与半长轴的立方成正比。',
  formula: [
    { k: '第一定律 · 轨道方程', v: 'r = a(1 − e²) / (1 + e·cos θ)', note: '太阳位于椭圆的一个焦点上' },
    { k: '第二定律 · 面积速度', v: 'ΔA / Δt = 常量', note: '近日点快、远日点慢' },
    { k: '第三定律 · 周期', v: 'T² / a³ = 4π² / GM', note: '同绕一个中心天体时为常量' },
  ],
  controls: [
    { id: 'a', label: '半长轴 a', unit: 'au', min: 0.4, max: 2.2, step: 0.05, value: 1.6 },
    { id: 'e', label: '离心率 e', min: 0, max: 0.85, step: 0.01, value: 0.6 },
    { id: 'dt', label: '扫掠时长 Δt', unit: '天', min: 5, max: 90, step: 5, value: 30 },
  ],
  quiz: {
    q: '行星绕太阳沿椭圆轨道运动，下列说法正确的是（　　）',
    options: [
      { t: '行星在近日点的速度小于远日点的速度' },
      { t: '行星与太阳的连线在相等时间内扫过相等的面积', ok: true },
      { t: '轨道半长轴越大，公转周期越短' },
      { t: '对绕太阳的不同行星，T²/a³ 取不同的值' },
    ],
    explain: '第二定律：面积速度恒定，所以近日点快、远日点慢；第三定律：T²/a³ = 4π²/GM，绕同一个中心天体时是常量，半长轴越大周期越长。',
  },

  draw(ctx, w, h, s, t) {
    const { a, e, dt } = s;
    const S = 0.2 * Math.min(w, h); // px / au
    const cx = w * 0.5, cy = h * 0.54;
    const b = a * Math.sqrt(1 - e * e);
    const T = periodFromA(a * AU, GM_SUN);
    const px = (x) => cx + (x + a * e) * S; // 焦点（太阳）在 x=0，椭圆中心右移 a·e
    const py = (y) => cy - y * S;
    const at = (time) => stateAt(a, e, T, time);
    const now = t * SPEED;

    // 轨道
    dashed(ctx, 'rgba(255,255,255,0.28)', [4, 5], 1.1);
    ellipsePath(ctx, cx, cy, a * S, b * S);
    ctx.stroke();
    ctx.setLineDash([]);

    // 两段等时扫掠：当前时刻、以及半周期后的对侧
    const dT = dt * DAY;
    const sx = px(0), sy = py(0);
    const A1 = sector(ctx, at, now - dT, now, sx, sy, px, py);
    ctx.fillStyle = 'rgba(243,184,102,0.20)';
    ctx.fill();
    const A2 = sector(ctx, at, now + T / 2 - dT, now + T / 2, sx, sy, px, py);
    ctx.fillStyle = 'rgba(127,214,232,0.18)';
    ctx.fill();

    // 太阳
    dot(ctx, sx, sy, 7, '#ffd27a', 16);
    label(ctx, '太阳', sx, sy - 22, { align: 'center', color: '#ffd27a', size: 12 });

    // 行星（两个：当前位置 + 对侧位置）
    const [x1, y1] = at(now);
    dot(ctx, px(x1), py(y1), 6, '#f3b866', 12);
    label(ctx, '行星', px(x1) + 12, py(y1) - 12, { color: '#f3b866', size: 12 });
    const [x2, y2] = at(now + T / 2);
    dot(ctx, px(x2), py(y2), 5, '#7fd6e8', 10);

    // 近日点 / 远日点标记
    label(ctx, '近日点', px(a * (1 - e)) + 6, py(0) + 18, { align: 'left', color: '#8f9bb0', size: 11 });
    label(ctx, '远日点', px(-a * (1 + e)) - 6, py(0) + 18, { align: 'right', color: '#8f9bb0', size: 11 });

    // 右上角：T²–a³ 对数坐标拟合
    inset(ctx, w, a, T / YR);
  },

  readouts(s) {
    const { a, e } = s;
    const b = a * Math.sqrt(1 - e * e);
    const T = periodFromA(a * AU, GM_SUN);
    const rp = a * (1 - e) * AU, ra = a * (1 + e) * AU;
    const vp = visViva(GM_SUN, rp, a * AU) / 1000;
    const va = visViva(GM_SUN, ra, a * AU) / 1000;
    const k = (T / YR) ** 2 / a ** 3;
    return [
      { k: '周期 T', v: `${num(T / DAY, 1)} 天 ≈ ${num(T / YR, 3)} 年`, hi: true },
      { k: '半短轴 b', v: `${num(b, 3)} au` },
      { k: '近日点距 r<sub>p</sub>', v: `${num(rp / AU, 3)} au` },
      { k: '远日点距 r<sub>a</sub>', v: `${num(ra / AU, 3)} au` },
      { k: '近日点速度 v<sub>p</sub>', v: `${num(vp, 2)} km/s` },
      { k: '远日点速度 v<sub>a</sub>', v: `${num(va, 2)} km/s` },
      { k: 'T² / a³', v: `${num(k, 4)} 年²/au³`, hi: true },
    ];
  },
};

function inset(ctx, w, a, Tyr) {
  const W = 208, H = 132, x0 = w - W - 18, y0 = 16;
  ctx.save();
  ctx.fillStyle = 'rgba(8,12,20,0.72)';
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x0, y0, W, H, 8);
  ctx.fill();
  ctx.stroke();

  const gx = (la) => x0 + 30 + ((la + 0.6) / 2.2) * (W - 44);
  const gy = (lt) => y0 + H - 24 - ((lt + 0.9) / 3.3) * (H - 42);

  solid(ctx, 'rgba(255,255,255,0.18)', 1);
  ctx.beginPath();
  ctx.moveTo(gx(-0.6), gy(-0.9));
  ctx.lineTo(gx(1.6), gy(-0.9));
  ctx.lineTo(gx(1.6), gy(2.4));
  ctx.stroke();

  // 理论直线 log T = 1.5 log a
  solid(ctx, 'rgba(243,184,102,0.55)', 1.2);
  ctx.beginPath();
  ctx.moveTo(gx(-0.6), gy(1.5 * -0.6));
  ctx.lineTo(gx(1.6), gy(1.5 * 1.6));
  ctx.stroke();

  for (const p of DOTS) {
    const la = Math.log10(p.a), lt = Math.log10(p.T);
    dot(ctx, gx(la), gy(lt), 2.2, 'rgba(255,255,255,0.55)');
  }
  dot(ctx, gx(Math.log10(a)), gy(Math.log10(Tyr)), 4, '#7fd6e8', 8);

  label(ctx, 'T² ∝ a³', x0 + 12, y0 + 14, { color: '#f3b866', size: 11 });
  label(ctx, 'log a →', x0 + W - 12, y0 + H - 10, { align: 'right', color: '#7c8798', size: 10 });
  label(ctx, 'log T ↑', x0 + 10, y0 + 30, { color: '#7c8798', size: 10 });
  label(ctx, '八大行星', x0 + 12, y0 + H - 10, { color: '#7c8798', size: 10 });
  ctx.restore();
}
