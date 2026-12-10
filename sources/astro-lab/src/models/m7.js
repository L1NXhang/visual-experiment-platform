// M7 表面重力与有效重力
// ---------------------------------------------------------------------------
// 星球自转时，赤道上的物体还受一个背离自转轴的离心加速度，
// 所以赤道处的"有效重力"比 GM/R² 小：g = GM/R² − ω²R。

import { G, EARTH, GM_EARTH, num, dot, label, planet, solid, arrow } from './kit.js';

const ME = EARTH.mass;
export const PRESETS = [
  { id: 'earth', label: '地球', M: 1, R: 6378, P: 23.93 },
  { id: 'jupiter', label: '木星', M: 317.8, R: 71492, P: 9.9 },
  { id: 'mars', label: '火星', M: 0.107, R: 3396, P: 24.6 },
];

export function calc(s) {
  const M = s.M * ME;
  const R = s.R * 1000;
  const w = (2 * Math.PI) / (s.P * 3600);
  const g0 = (G * M) / R ** 2;
  const ac = w * w * R;
  return { g0, ac, geff: g0 - ac, w, vesc: Math.sqrt((2 * G * M) / R) };
}

export default {
  id: 'M7',
  name: '表面重力与有效重力',
  en: 'SURFACE & EFFECTIVE GRAVITY',
  lede: '自转的星球上，赤道处的物体会被"甩"一点：有效重力等于引力减去离心加速度，两极则没有这一项。',
  formula: [
    { k: '引力（不自转）', v: 'g₀ = GM / R²' },
    { k: '离心加速度', v: 'a<sub>c</sub> = ω²R = (2π/T)²R', note: '赤道处最大，两极为零' },
    { k: '赤道有效重力', v: 'g = GM/R² − ω²R', note: '两极 g = GM/R²' },
    { k: '逃逸速度', v: 'v<sub>esc</sub> = √(2GM/R)' },
  ],
  controls: [
    { id: 'M', label: '质量 M', unit: 'M⊕', min: 0.1, max: 320, step: 0.001, value: 317.8, fmt: (v) => `${num(v, 1)} M⊕` },
    { id: 'R', label: '赤道半径 R', unit: 'km', min: 3000, max: 75000, step: 1, value: 71492, fmt: (v) => `${num(v, 0)} km` },
    { id: 'P', label: '自转周期 T', unit: 'h', min: 5, max: 100, step: 0.01, value: 9.9, fmt: (v) => `${num(v, 1)} h` },
  ],
  buttons: () => PRESETS.map((p) => ({ id: p.id, label: p.label })),
  init(s) { s._ph = 0; s._prevT = null; },
  onButton(id, s, api) {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    api.set('M', p.M); api.set('R', p.R); api.set('P', p.P);
  },
  quiz: {
    q: '木星赤道处的重力加速度比 GM/R² 略小，主要原因是（　　）',
    options: [
      { t: '木星自转产生的离心效应', ok: true },
      { t: '木星质量比地球小' },
      { t: '木星半径比地球小' },
      { t: '万有引力常量在木星处变小' },
    ],
    explain: '有效重力 g = GM/R² − ω²R。木星自转周期只有约 9.9 h，离心项 ω²R 约 2 m/s²，所以赤道重力比 GM/R² 小。',
  },

  draw(ctx, w, h, s, t) {
    const c = calc(s);
    const dt = Math.min(0.05, Math.max(0, t - (s._prevT ?? t)));
    s._prevT = t;
    const Td = Math.min(16, Math.max(2.5, (s.P / 23.93) * 8)); // 画面自转周期（秒）
    s._ph += (dt * 2 * Math.PI) / Td;

    const cx = w * 0.5, cy = h * 0.52;
    const Rp = 0.22 * Math.min(w, h);
    planet(ctx, cx, cy, Rp, '#3f76b5', '#0c1a2c');

    // 自转方向弧线
    solid(ctx, 'rgba(255,255,255,0.28)', 1);
    ctx.beginPath(); ctx.arc(cx, cy, Rp + 14, -0.9, 0.5); ctx.stroke();
    arrow(ctx, cx + Math.cos(0.5) * (Rp + 14), cy - Math.sin(0.5) * (Rp + 14),
      cx + Math.cos(0.5 + 0.06) * (Rp + 14), cy - Math.sin(0.5 + 0.06) * (Rp + 14), 'rgba(255,255,255,0.5)', 1);
    label(ctx, `自转 T = ${num(s.P, 1)} h`, cx + Rp + 24, cy - 8, { color: '#8f9bb0', size: 11 });

    // 赤道上的一个物块
    const a = s._ph;
    const ux = Math.cos(a), uy = -Math.sin(a);
    const px = cx + ux * Rp, py = cy + uy * Rp;
    dot(ctx, px, py, 5, '#ffffff', 10);

    // 三个矢量（长度 ∝ 加速度）
    const k = (0.2 * Math.min(w, h)) / Math.max(c.g0, 1e-6);
    const L0 = c.g0 * k, Lc = c.ac * k, Le = c.geff * k;
    arrow(ctx, px, py, px - ux * L0, py - uy * L0, '#f3b866', 2.2);
    arrow(ctx, px, py, px + ux * Lc, py + uy * Lc, '#7fd6e8', 2.2);
    arrow(ctx, px - ux * 6, py - uy * 6, px - ux * (6 + Le), py - uy * (6 + Le), '#9df0b0', 2.2);

    label(ctx, `引力 g₀ = ${num(c.g0, 2)}`, 18, h - 44, { color: '#f3b866', size: 12, mono: true });
    label(ctx, `离心 ω²R = ${num(c.ac, 3)}`, 18, h - 26, { color: '#7fd6e8', size: 12, mono: true });
    label(ctx, `有效重力 g = ${num(c.geff, 3)}`, 18, h - 8, { color: '#9df0b0', size: 12, mono: true });
    label(ctx, '两极 g = g₀（无离心项）', w - 18, h - 8, { align: 'right', color: '#8f9bb0', size: 11 });
  },

  readouts(s) {
    const c = calc(s);
    return [
      { k: '引力 g₀ = GM/R²', v: `${num(c.g0, 3)} m/s²`, hi: true },
      { k: '离心加速度 ω²R', v: `${num(c.ac, 4)} m/s²` },
      { k: '赤道有效重力 g', v: `${num(c.geff, 3)} m/s²`, hi: true },
      { k: '两极重力', v: `${num(c.g0, 3)} m/s²` },
      { k: '离心项占比', v: `${num((c.ac / c.g0) * 100, 2)} %` },
      { k: '自转角速度 ω', v: `${c.w.toExponential(3)} rad/s` },
      { k: '逃逸速度', v: `${num(c.vesc / 1000, 2)} km/s` },
    ];
  },
};
