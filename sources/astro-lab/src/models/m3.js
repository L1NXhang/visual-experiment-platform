// M3 宇宙速度
// ---------------------------------------------------------------------------
// 发射速度 v 连续可调，轨迹用二体问题的数值积分（辛欧拉）实算：
//   v < v₁ 落回地面 / v = v₁ 圆轨道 / v₁ < v < v₂ 椭圆 / v ≥ v₂ 抛物线·双曲线。

import { GM_EARTH, R_EARTH, GM_SUN, AU, num, dot, label, planet, dashed, solid } from './kit.js';

export const V1 = Math.sqrt(GM_EARTH / R_EARTH) / 1000;       // 7.91 km/s
export const V2 = Math.SQRT2 * V1;                            // 11.19 km/s
export const VESC_SUN = Math.sqrt((2 * GM_SUN) / AU) / 1000;   // 42.12 km/s
export const VEARTH = Math.sqrt(GM_SUN / AU) / 1000;           // 29.78 km/s
export const V3 = Math.sqrt(V2 ** 2 + (VESC_SUN - VEARTH) ** 2); // 16.65 km/s
export const SPEED_PRESETS = Object.freeze({ v1: V1, v2: V2, v3: V3 });

const R0 = R_EARTH * 1.02;   // 发射点高度（示意，略高于地表）
const DT = 4;                // 积分步长 [s]

export function launch(s) {
  let x = 0, y = R0;
  let vx = s.v * 1000, vy = 0;
  const pts = [[x, y]];
  let t = 0, maxR = R0, landed = false, escaped = false;
  for (let i = 0; i < 40000; i++) {
    const rr = Math.hypot(x, y);
    const k = -GM_EARTH / rr ** 3;
    vx += k * x * DT; vy += k * y * DT;
    x += vx * DT; y += vy * DT;
    t += DT;
    const r2 = Math.hypot(x, y);
    if (r2 > maxR) maxR = r2;
    pts.push([x, y]);
    if (r2 < R_EARTH) { landed = true; break; }
    if (r2 > 60 * R_EARTH) { escaped = true; break; }
    if (t > 6e5) break;
  }
  s._pts = pts;
  s._maxR = maxR;
  s._landed = landed;
  s._escaped = escaped;
}

export function kind(s) {
  const v = s.v;
  if (Math.abs(v - V1) < 0.02) return '圆轨道';
  if (v < V1) return '落回地面（亚轨道）';
  if (v < V2) return '椭圆轨道';
  if (Math.abs(v - V2) < 0.02) return '抛物线（恰好脱离）';
  return '双曲线（脱离地球）';
}

export default {
  id: 'M3',
  name: '宇宙速度',
  en: 'COSMIC VELOCITIES',
  lede: '第一宇宙速度是环绕地球的最小速度，第二宇宙速度是脱离地球的最小速度，第三宇宙速度才能飞出太阳系。',
  formula: [
    { k: '第一宇宙速度', v: 'v₁ = √(GM/R) ≈ 7.9 km/s', note: '贴近地表做匀速圆周运动 · 本模型自约 127 km 高度发射' },
    { k: '第二宇宙速度', v: 'v₂ = √2·v₁ ≈ 11.2 km/s', note: '机械能恰好为零，抛物线轨道' },
    { k: '第三宇宙速度', v: 'v₃ = √(v₂² + (v<sub>esc☉</sub> − v<sub>⊕</sub>)²) ≈ 16.7 km/s', note: '脱离太阳系' },
    { k: '机械能判据', v: 'ε = v²/2 − GM/r', note: 'ε<0 束缚，ε=0 抛物线，ε>0 双曲线' },
  ],
  controls: [
    { id: 'v', label: '发射速度 v', unit: 'km/s', min: 2, max: 18, step: 0.01, value: 9.6, fmt: (x) => `${num(x, 2)} km/s` },
  ],
  buttons: (s) => [
    { id: 'v1', label: `v₁ = ${num(V1, 2)}`, primary: Math.abs(s.v - V1) < 0.02 },
    { id: 'v2', label: `v₂ = ${num(V2, 2)}`, primary: Math.abs(s.v - V2) < 0.02 },
    { id: 'v3', label: `v₃ = ${num(V3, 2)}`, primary: Math.abs(s.v - V3) < 0.02 },
  ],
  init(s) { launch(s); },
  onParam(id, s) { if (id === 'v') launch(s); },
  onButton(id, s, api) {
    const map = { v1: V1, v2: V2, v3: V3 };
    api.set('v', Number(map[id].toFixed(2)));
    launch(s);
  },
  quiz: {
    q: '关于地球的三个宇宙速度，下列说法正确的是（　　）',
    options: [
      { t: 'v₂ = √2·v₁', ok: true },
      { t: 'v = v₁ 时卫星沿椭圆轨道运行' },
      { t: 'v₃ 是脱离地球的最小速度' },
      { t: 'v < v₁ 时卫星仍能绕地球做圆周运动' },
    ],
    explain: 'v₁ ≈ 7.9 km/s 是圆轨道速度；v₂ = √2·v₁ ≈ 11.2 km/s 才能脱离地球；v₃ ≈ 16.7 km/s 才能脱离太阳系。',
  },

  draw(ctx, w, h, s, t) {
    const ext = Math.min(24 * R_EARTH, Math.max(3 * R_EARTH, s._maxR * 1.15));
    const S = (0.42 * Math.min(w, h)) / ext; // px / m
    const cx = w * 0.5, cy = h * 0.54;
    const X = (x) => cx + x * S, Y = (y) => cy - y * S;

    planet(ctx, cx, cy, Math.max(5, R_EARTH * S), '#3f76b5', '#0c1a2c');
    label(ctx, '地球', cx, cy + Math.max(5, R_EARTH * S) + 14, { align: 'center', color: '#a9b4c6', size: 11 });

    // 发射点
    const lx = X(0), ly = Y(R0);
    dot(ctx, lx, ly, 3, '#ffffff');

    // 轨迹
    const pts = s._pts;
    solid(ctx, s._landed ? 'rgba(255,120,120,0.85)' : s._escaped ? 'rgba(127,214,232,0.9)' : 'rgba(243,184,102,0.9)', 1.4);
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) {
      const [x, y] = pts[i];
      if (i === 0) ctx.moveTo(X(x), Y(y)); else ctx.lineTo(X(x), Y(y));
    }
    ctx.stroke();

    // 运动中的飞行器
    const rate = Math.max(200, pts.length / 12);
    const i = Math.max(0, Math.min(pts.length - 1, Math.floor(t * rate) % pts.length));
    const [mx, my] = pts[i];
    dot(ctx, X(mx), Y(my), 4, '#ffffff', 10);

    // 三个速度刻度
    const y0 = h - 20;
    label(ctx, `v₁ ${num(V1, 2)}`, 18, y0, { color: '#7fd6e8', size: 11, mono: true });
    label(ctx, `v₂ ${num(V2, 2)}`, 96, y0, { color: '#f3b866', size: 11, mono: true });
    label(ctx, `v₃ ${num(V3, 2)}`, 176, y0, { color: '#c9a2ff', size: 11, mono: true });
    label(ctx, kind(s), w - 18, y0, { align: 'right', color: '#e9eef6', size: 12 });
  },

  readouts(s) {
    const v = s.v * 1000;
    const eps = (v * v) / 2 - GM_EARTH / R0;
    const a = eps < 0 ? -GM_EARTH / (2 * eps) : Infinity;
    const rows = [
      { k: '发射速度 v', v: `${num(s.v, 2)} km/s`, hi: true },
      { k: '轨道类型', v: kind(s), hi: true },
      { k: '第一宇宙速度 v₁', v: `${num(V1, 2)} km/s` },
      { k: '第二宇宙速度 v₂', v: `${num(V2, 2)} km/s` },
      { k: '第三宇宙速度 v₃', v: `${num(V3, 2)} km/s` },
      { k: '机械能 ε', v: `${num(eps / 1e6, 2)} MJ/kg` },
    ];
    if (eps < 0 && Number.isFinite(a)) {
      const e = 1 - R0 / a;
      if (e > 0.03) {
        rows.push({ k: '远地点高度', v: `${num((a * (1 + e) - R_EARTH) / 1000, 0)} km` });
      } else {
        rows.push({ k: '远地点高度', v: '≈ 发射高度（近圆）' });
      }
      rows.push({ k: '周期 T', v: `${num((2 * Math.PI * Math.sqrt(a ** 3 / GM_EARTH)) / 3600, 2)} h` });
    }
    return rows;
  },
};
