// M8 相对论初步与恒星演化
// ---------------------------------------------------------------------------
// 时间膨胀 Δt = γΔt'（γ = 1/√(1−v²/c²)）、长度收缩、史瓦西半径 R_s = 2GM/c²，
// 以及恒星一生的结局（白矮星 / 中子星 / 黑洞）由质量决定。

import { G, C, GM_SUN, num, sci, dot, label, solid, dashed } from './kit.js';

const MSUN = GM_SUN / G;
const RS_SUN = (2 * GM_SUN) / C ** 2; // 太阳的史瓦西半径 ≈ 2953 m

export function fate(M) {
  if (M < 0.5) return { seq: ['分子云', '红矮星', '白矮星'], end: '白矮星', note: '质量很小，寿命极长' };
  if (M < 8) return { seq: ['分子云', '主序星', '红巨星', '白矮星'], end: '白矮星', note: '与太阳同量级' };
  if (M < 20) return { seq: ['分子云', '主序星', '超巨星', '中子星'], end: '中子星', note: '大质量恒星，超新星爆发' };
  return { seq: ['分子云', '主序星', '超巨星', '黑洞'], end: '黑洞', note: '质量极大，核心坍缩成黑洞' };
}

function clock(ctx, x, y, r, ang, color, cap, sub) {
  ctx.save();
  ctx.fillStyle = 'rgba(8,12,20,0.75)';
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r * 0.86, y + Math.sin(a) * r * 0.86);
    ctx.lineTo(x + Math.cos(a) * r * 0.96, y + Math.sin(a) * r * 0.96);
    ctx.stroke();
  }
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(ang) * r * 0.78, y + Math.sin(ang) * r * 0.78); ctx.stroke();
  ctx.restore();
  label(ctx, cap, x, y + r + 14, { align: 'center', color, size: 12 });
  if (sub) label(ctx, sub, x, y + r + 30, { align: 'center', color: '#a9b4c6', size: 11, mono: true });
}

export default {
  id: 'M8',
  name: '相对论初步与恒星演化',
  en: 'RELATIVITY & STELLAR EVOLUTION',
  lede: '高速运动的时钟走得慢、尺子变短；恒星一生的结局由它的质量决定，大质量恒星最终可能坍缩成黑洞。',
  formula: [
    { k: '洛伦兹因子', v: 'γ = 1 / √(1 − v²/c²)' },
    { k: '时间膨胀', v: 'Δt = γ·Δt′', note: '运动时钟变慢' },
    { k: '长度收缩', v: 'L = L₀ / γ', note: '沿运动方向收缩' },
    { k: '史瓦西半径', v: 'R<sub>s</sub> = 2GM / c²', note: '质量为 M 的天体的黑洞半径' },
  ],
  controls: [
    { id: 'b', label: '速度 v / c', min: 0, max: 0.99, step: 0.01, value: 0.8, fmt: (v) => `${num(v, 2)} c` },
    { id: 'M', label: '恒星质量 M', unit: 'M☉', min: 0.1, max: 40, step: 0.1, value: 1, fmt: (v) => `${num(v, 1)} M☉` },
  ],
  init(s) { s._t = 0; s._prevT = null; },
  quiz: {
    q: '关于相对论与恒星演化，下列说法正确的是（　　）',
    options: [
      { t: '速度越接近光速，运动时钟走得越慢', ok: true },
      { t: '史瓦西半径与天体质量无关' },
      { t: '恒星质量越大，寿命越长' },
      { t: '太阳最终会演化成黑洞' },
    ],
    explain: '时间膨胀 Δt = γΔt′，γ = 1/√(1−v²/c²)；史瓦西半径 R_s = 2GM/c² 与质量成正比；恒星质量越大核燃烧越快、寿命越短。太阳质量偏小，最终形成白矮星。',
  },

  draw(ctx, w, h, s, t) {
    const dt = Math.min(0.05, Math.max(0, t - (s._prevT ?? t)));
    s._prevT = t;
    s._t += dt;

    const b = s.b;
    const g = 1 / Math.sqrt(1 - b * b);
    const y1 = 96;

    // --- 两个时钟：静止 vs 运动 ---
    const labT = s._t;
    const tau = s._t / g;
    clock(ctx, w * 0.2, y1, 38, (labT * 2 * Math.PI) / 4, '#7fd6e8', '静止时钟', `t = ${num(labT, 2)} s`);
    const span = w * 0.56;
    const mx = w * 0.38 + ((labT * b * (span / 6)) % span);
    clock(ctx, mx, y1, 38, (tau * 2 * Math.PI) / 4, '#f3b866', `运动时钟 v = ${num(b, 2)}c`, `τ = ${num(tau, 2)} s`);
    label(ctx, `γ = ${num(g, 4)}`, w * 0.38, y1 - 58, { color: '#e9eef6', size: 13, mono: true });

    // --- 史瓦西半径 ---
    const y2 = h * 0.55;
    const rs = (2 * G * s.M * MSUN) / C ** 2; // m
    const Rpx = Math.max(8, Math.min(0.10 * Math.min(w, h), 8 + Math.sqrt(rs / RS_SUN) * 26));
    const bx = w * 0.26;
    ctx.save();
    const gg = ctx.createRadialGradient(bx, y2, Rpx * 0.2, bx, y2, Rpx * 2.2);
    gg.addColorStop(0, 'rgba(0,0,0,1)');
    gg.addColorStop(0.45, 'rgba(0,0,0,0.95)');
    gg.addColorStop(0.62, 'rgba(243,184,102,0.55)');
    gg.addColorStop(1, 'rgba(243,184,102,0)');
    ctx.fillStyle = gg;
    ctx.beginPath(); ctx.arc(bx, y2, Rpx * 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    dashed(ctx, 'rgba(255,255,255,0.45)', [3, 4], 1);
    ctx.beginPath(); ctx.arc(bx, y2, Rpx, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    label(ctx, `R_s = ${num(rs / 1000, 2)} km`, bx, y2 + Rpx * 2.2 + 14, { align: 'center', color: '#f3b866', size: 12, mono: true });

    // --- 恒星一生 ---
    const f = fate(s.M);
    const ty = h - 46;
    const x0 = w * 0.44, x1 = w * 0.92;
    const n = f.seq.length;
    solid(ctx, 'rgba(255,255,255,0.22)', 1.2);
    ctx.beginPath(); ctx.moveTo(x0, ty); ctx.lineTo(x1, ty); ctx.stroke();
    f.seq.forEach((name, i) => {
      const x = x0 + ((x1 - x0) * i) / (n - 1);
      const last = i === n - 1;
      dot(ctx, x, ty, last ? 7 : 5, last ? '#f3b866' : 'rgba(255,255,255,0.6)', last ? 12 : 0);
      label(ctx, name, x, ty - 18, { align: 'center', color: last ? '#f3b866' : '#a9b4c6', size: 12, weight: last ? 700 : 500 });
    });
    label(ctx, `恒星一生（M = ${num(s.M, 1)} M☉）：${f.note}`, (x0 + x1) / 2, ty + 22, { align: 'center', color: '#8f9bb0', size: 11 });
  },

  readouts(s) {
    const b = s.b;
    const g = 1 / Math.sqrt(1 - b * b);
    const rs = (2 * G * s.M * MSUN) / C ** 2;
    const f = fate(s.M);
    return [
      { k: '洛伦兹因子 γ', v: `${num(g, 4)}`, hi: true },
      { k: '时间膨胀 Δt / Δt′', v: `${num(g, 4)} 倍`, hi: true },
      { k: '长度收缩 L / L₀', v: `${num(1 / g, 4)}` },
      { k: '1 秒静止时间 → 运动钟走', v: `${num(1 / g, 4)} s` },
      { k: '史瓦西半径 R<sub>s</sub>', v: `${num(rs / 1000, 2)} km` },
      { k: '恒星演化结局', v: f.end, hi: true },
      { k: '演化路径', v: f.seq.join(' → ') },
    ];
  },
};
