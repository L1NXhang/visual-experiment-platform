// M6 双星系统
// ---------------------------------------------------------------------------
// 两颗星绕共同质心做匀速圆周运动：角速度相同、轨道半径与质量成反比。
//  G(m₁+m₂) = ω²(r₁+r₂)³ ，r₁/r₂ = m₂/m₁。

import { DAY, num, label, dashed, solid, dot, arrow } from './kit.js';
import { computeBinaryOrbit, BINARY_PHYSICAL_CONSTANTS } from '../physics/binaryOrbit.js';

const { G, AU, SOLAR_MASS_KG: MSUN } = BINARY_PHYSICAL_CONSTANTS;
const YR = 365.25 * DAY;

// 模型边界负责把现有控件字段 d 映射为契约字段 distance；不在数值核心里猜单位。
// 旧字段 r1/r2/w/T 仅供绘制与格式化读数使用，单位分别为 m、m、rad/s、s。
function orbit(s) {
  const o = computeBinaryOrbit({ m1: s.m1, m2: s.m2, distance: s.d });
  return {
    ...o,
    r1: o.radius1M,
    r2: o.radius2M,
    w: o.angularVelocity,
    T: o.period,
  };
}

export default {
  id: 'M6',
  name: '双星系统',
  en: 'BINARY STARS',
  lede: '两颗星都绕它们的共同质心转动：角速度相同，轨道半径与各自质量成反比，质心始终不动。',
  formula: [
    { k: '质心不动', v: 'm₁r₁ = m₂r₂', note: 'r₁ / r₂ = m₂ / m₁' },
    { k: '角速度相同', v: 'ω₁ = ω₂ = ω', note: '两星周期必然相同' },
    { k: '向心力来源', v: 'G m₁m₂ / d² = m₁ω²r₁' },
    { k: '周期', v: 'G(m₁ + m₂) = ω²(r₁ + r₂)³', note: 'd = r₁ + r₂' },
  ],
  controls: [
    { id: 'm1', label: '恒星 ① 质量 m₁', unit: 'M☉', min: 0.5, max: 3, step: 0.05, value: 1.5, fmt: (v) => `${num(v, 2)} M☉` },
    { id: 'm2', label: '恒星 ② 质量 m₂', unit: 'M☉', min: 0.5, max: 3, step: 0.05, value: 1.0, fmt: (v) => `${num(v, 2)} M☉` },
    { id: 'd', label: '两星间距 d', unit: 'au', min: 0.5, max: 2.5, step: 0.05, value: 1.2, fmt: (v) => `${num(v, 2)} au` },
  ],
  init(s) { s._ph = 0; s._prevT = null; s.vec = false; },
  buttons: (s) => [{ id: 'vec', label: s.vec ? '隐藏引力箭头' : '显示引力箭头' }],
  onButton(id, s) { if (id === 'vec') s.vec = !s.vec; },
  quiz: {
    q: '双星系统中两颗星绕共同质心做匀速圆周运动，下列说法正确的是（　　）',
    options: [
      { t: '两星的角速度相同，周期相同', ok: true },
      { t: '质量大的那颗星轨道半径大' },
      { t: '两星的线速度大小相等' },
      { t: '两星之间的万有引力大小不等' },
    ],
    explain: '双星绕质心转动，角速度相同；由 m₁ω²r₁ = m₂ω²r₂ 得 r₁/r₂ = m₂/m₁，质量大的轨道半径小；两星间引力是作用力与反作用力，大小相等。',
  },

  draw(ctx, w, h, s, t) {
    const o = orbit(s);
    const dt = Math.min(0.05, Math.max(0, t - (s._prevT ?? t)));
    s._prevT = t;
    const Td = Math.min(20, Math.max(1.2, 5 * (o.period / YR))); // 画面周期（秒），不是物理周期
    s._ph += (dt * 2 * Math.PI) / Td;

    const S = (0.42 * Math.min(w, h)) / o.distanceM;
    const cx = w * 0.5, cy = h * 0.53;
    const R1 = o.r1 * S, R2 = o.r2 * S;

    dashed(ctx, 'rgba(255,255,255,0.20)', [3, 5], 1);
    ctx.beginPath(); ctx.arc(cx, cy, R1, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, R2, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);

    const a = s._ph;
    const x1 = cx + Math.cos(a) * R1, y1 = cy - Math.sin(a) * R1;
    const x2 = cx - Math.cos(a) * R2, y2 = cy + Math.sin(a) * R2;

    // 连线（过质心）
    solid(ctx, 'rgba(255,255,255,0.22)', 1);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();

    // 质心
    solid(ctx, 'rgba(127,214,232,0.9)', 1.2);
    ctx.beginPath(); ctx.moveTo(cx - 7, cy); ctx.lineTo(cx + 7, cy); ctx.moveTo(cx, cy - 7); ctx.lineTo(cx, cy + 7); ctx.stroke();
    label(ctx, '质心', cx + 10, cy + 14, { color: '#7fd6e8', size: 11 });

    const sz1 = 9 + 5 * Math.cbrt(s.m1), sz2 = 9 + 5 * Math.cbrt(s.m2);
    dot(ctx, x1, y1, sz1, '#ffd27a', sz1 * 1.6);
    dot(ctx, x2, y2, sz2, '#9ecbff', sz2 * 1.6);

    // 两星间引力等大反向（作用力与反作用力），统一比例尺
    if (s.vec) {
      const F = (G * s.m1 * s.m2 * MSUN * MSUN) / (s.d * AU) ** 2;
      const k = 78 / F;
      const L = Math.hypot(x2 - x1, y2 - y1) || 1;
      const ux = (x2 - x1) / L;
      const uy = (y2 - y1) / L;
      arrow(ctx, x1, y1, x1 + ux * F * k, y1 + uy * F * k, '#ffffff', 2);
      arrow(ctx, x2, y2, x2 - ux * F * k, y2 - uy * F * k, '#ffffff', 2);
      label(ctx, '两引力等大反向，分别指向质心', 18, 22, { color: 'rgba(233,238,246,0.72)', size: 11 });
    }

    label(ctx, `① ${num(s.m1, 2)} M☉`, x1 + sz1 + 8, y1 - sz1 - 6, { color: '#ffd27a', size: 12 });
    label(ctx, `② ${num(s.m2, 2)} M☉`, x2 + sz2 + 8, y2 - sz2 - 6, { color: '#9ecbff', size: 12 });

    label(ctx, `r₁ = ${num(o.r1 / AU, 3)} au`, 18, h - 20, { color: '#ffd27a', size: 12, mono: true });
    label(ctx, `r₂ = ${num(o.r2 / AU, 3)} au`, 150, h - 20, { color: '#9ecbff', size: 12, mono: true });
    label(ctx, `T = ${num(o.T / YR, 3)} 年`, w - 18, h - 20, { align: 'right', color: '#e9eef6', size: 12, mono: true });
  },

  readouts(s) {
    const o = orbit(s);
    return [
      { k: '恒星 ① 轨道半径 r₁', v: `${num(o.radius1, 4)} au`, hi: true },
      { k: '恒星 ② 轨道半径 r₂', v: `${num(o.radius2, 4)} au`, hi: true },
      { k: '半径之比 r₁ / r₂', v: `${num(o.radiusRatio, 4)} = m₂ / m₁` },
      { k: '周期 T（两星相同）', v: `${num(o.period / YR, 4)} 年` },
      { k: '角速度 ω', v: `${num(o.angularVelocity * YR, 4)} rad/年` },
      { k: '总质量 m₁ + m₂', v: `${num(o.totalMass, 2)} M☉` },
      { k: '质心到 ① 的距离', v: `${num(o.radius1 / o.distance, 4)} × d` },
    ];
  },
};
