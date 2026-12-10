// M2 中心天体质量与密度
// ---------------------------------------------------------------------------
// 由卫星的轨道半径 r、周期 T 反推中心天体的质量 M 与平均密度 ρ。
// 核心式：GM = 4π²r³/T² ；ρ = 3πr³/(G T² R³) ；黄金代换 GM = gR²。

import { G, num, sci, dot, label, planet, dashed, solid, arrow } from './kit.js';

export const PRESETS = [
  { id: 'moon', label: '月球绕地球', r: 384400, T: 655.7, R: 6371 },
  { id: 'geo', label: '地球同步卫星', r: 42164, T: 23.93, R: 6371 },
  { id: 'io', label: '木卫一绕木星', r: 421800, T: 42.46, R: 69911 },
];

export const gmOf = (rKm, Th) => (4 * Math.PI ** 2 * (rKm * 1000) ** 3) / ((Th * 3600) ** 2);

export default {
  id: 'M2',
  name: '中心天体质量与密度',
  en: 'CENTRAL MASS & DENSITY',
  lede: '只要测出一颗卫星的轨道半径和周期，就能反推出中心天体的质量；再量出它的半径，就能算出平均密度。',
  formula: [
    { k: '万有引力提供向心力', v: 'GMm / r² = m·4π²r / T²' },
    { k: '中心天体质量', v: 'M = 4π²r³ / (G T²)', note: '与卫星质量 m 无关' },
    { k: '平均密度', v: 'ρ = 3πr³ / (G T² R³)', note: '由 M = ρ·4πR³/3 代入' },
    { k: '黄金代换', v: 'GM = gR²', note: '地表重力加速度 g 与质量 M 互换' },
  ],
  controls: [
    { id: 'r', label: '卫星轨道半径 r', unit: 'km', min: 20000, max: 500000, step: 1, value: 384400, fmt: (v) => `${num(v, 0)} km` },
    { id: 'T', label: '卫星周期 T', unit: 'h', min: 10, max: 700, step: 0.01, value: 655.7, fmt: (v) => `${num(v, 1)} h` },
    { id: 'R', label: '中心天体半径 R', unit: 'km', min: 3000, max: 80000, step: 1, value: 6371, fmt: (v) => `${num(v, 0)} km` },
  ],
  buttons: () => PRESETS.map((p) => ({ id: p.id, label: p.label })),
  onButton(id, s, api) {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    api.set('r', p.r);
    api.set('T', p.T);
    api.set('R', p.R);
  },
  quiz: {
    q: '已知一颗卫星绕某行星做匀速圆周运动，轨道半径为 r、周期为 T，则该行星的质量为（　　）',
    options: [
      { t: '4π²r³ / (G T²)', ok: true },
      { t: '4π²r² / (G T)' },
      { t: 'G T² / (4π² r³)' },
      { t: '4π²r³ / (G T)' },
    ],
    explain: '由 GMm/r² = m·4π²r/T²，约去卫星质量 m，得 M = 4π²r³/(GT²)——只与 r、T 有关。',
  },

  draw(ctx, w, h, s, t) {
    const { r, T, R } = s;
    const cx = w * 0.5, cy = h * 0.52;
    const S = (0.36 * Math.min(w, h)) / r; // px / km
    const Rp = Math.max(7, R * S);
    const orbit = r * S;

    dashed(ctx, 'rgba(255,255,255,0.26)', [4, 5], 1.1);
    ctx.beginPath();
    ctx.arc(cx, cy, orbit, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    planet(ctx, cx, cy, Rp, '#4d7fb8', '#0d1b2e');

    const ang = (t * 2 * Math.PI) / 8; // 示意：8 秒一圈
    const sx = cx + Math.cos(ang) * orbit, sy = cy - Math.sin(ang) * orbit;
    dot(ctx, sx, sy, 4.5, '#f3b866', 11);
    label(ctx, '卫星', sx + 10, sy - 12, { color: '#f3b866', size: 12 });

    // 半径 r 标注
    solid(ctx, 'rgba(127,214,232,0.55)', 1);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(sx, sy);
    ctx.stroke();
    label(ctx, `r = ${num(r, 0)} km`, (cx + sx) / 2, (cy + sy) / 2 - 10, { color: '#7fd6e8', size: 11, align: 'center' });

    // 中心天体半径 R 标注
    arrow(ctx, cx, cy + Rp + 26, cx, cy + Rp + 2, 'rgba(255,255,255,0.45)', 1);
    label(ctx, `R = ${num(R, 0)} km`, cx, cy + Rp + 38, { color: '#a9b4c6', size: 11, align: 'center' });
    label(ctx, `T = ${num(T, 1)} h`, cx, cy - orbit - 16, { color: '#a9b4c6', size: 11, align: 'center' });
  },

  readouts(s) {
    const { r, T, R } = s;
    const gm = gmOf(r, T);
    const M = gm / G;
    const rho = (3 * M) / (4 * Math.PI * (R * 1000) ** 3);
    const g = gm / (R * 1000) ** 2;
    return [
      { k: '中心天体质量 M', v: `${sci(M, 3)} kg`, hi: true },
      { k: 'GM', v: `${sci(gm, 3)} m³/s²` },
      { k: '平均密度 ρ', v: `${num(rho, 0)} kg/m³`, hi: true },
      { k: '表面重力 g = GM/R²', v: `${num(g, 2)} m/s²` },
      { k: '黄金代换校验 gR²', v: `${sci(g * (R * 1000) ** 2, 3)} m³/s²` },
      { k: '周期 T', v: `${num(T, 1)} h = ${num(T / 24, 2)} 天` },
    ];
  },
};
