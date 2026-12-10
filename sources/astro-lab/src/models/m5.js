// M5 同步卫星
// ---------------------------------------------------------------------------
// 周期锁定地球自转周期（23.93 h）的卫星相对地面静止。
// 由 T = 2π√(r³/GM) 反解 r ≈ 42164 km，高度约 35793 km。

import { GM_EARTH, R_EARTH, num, dot, label, planet, dashed, solid } from './kit.js';

const GM = GM_EARTH;
export const T_ROT = 23.9345;                // 恒星日 [h]
export const R_SYNC = Math.cbrt((GM * (T_ROT * 3600) ** 2) / (4 * Math.PI ** 2)) / 1000; // ≈42164 km
export const R_LEO = R_EARTH / 1000 + 300;   // 近地卫星 300 km 高
export const T_OF = (rKm) => (2 * Math.PI * Math.sqrt((rKm * 1000) ** 3 / GM)) / 3600;
export const V_OF = (rKm) => Math.sqrt(GM / (rKm * 1000)) / 1000;
const SPAN = 8;                              // 地球自转一圈的画面秒数

export default {
  id: 'M5',
  name: '同步卫星',
  en: 'GEOSTATIONARY ORBIT',
  lede: '周期等于地球自转周期的卫星，从地面看始终停在同一位置上方。轨道半径由周期唯一确定。',
  formula: [
    { k: '周期公式', v: 'T = 2π√(r³ / GM)' },
    { k: '同步条件', v: 'T = T<sub>自转</sub> ≈ 23.93 h' },
    { k: '同步轨道半径', v: 'r = (GM T² / 4π²)<sup>1/3</sup> ≈ 42164 km', note: '高度 h ≈ 35793 km' },
    { k: '线速度', v: 'v = √(GM / r) ≈ 3.07 km/s' },
  ],
  controls: [
    { id: 'r', label: '轨道半径 r', unit: 'km', min: 7000, max: 60000, step: 1, value: 42164, fmt: (v) => `${num(v, 0)} km` },
  ],
  buttons: (s) => [
    { id: 'sync', label: '一键同步轨道', primary: Math.abs(s.r - R_SYNC) < 50 },
    { id: 'leo', label: s._leo ? '隐藏近地卫星' : '对比近地卫星' },
  ],
  init(s) { s._leo = true; },
  onButton(id, s, api) {
    if (id === 'sync') api.set('r', Math.round(R_SYNC));
    if (id === 'leo') s._leo = !s._leo;
  },
  quiz: {
    q: '关于地球同步卫星，下列说法正确的是（　　）',
    options: [
      { t: '周期约 24 小时，轨道高度约 3.6 万千米', ok: true },
      { t: '运行速度大于近地卫星' },
      { t: '向心加速度大于近地卫星' },
      { t: '轨道半径越大，周期越短' },
    ],
    explain: '由 T = 2π√(r³/GM)，T 取 23.93 h 时 r ≈ 42164 km，高度约 35793 km。轨道越高，线速度越小、向心加速度越小、周期越长。',
  },

  draw(ctx, w, h, s, t) {
    const S = (0.4 * Math.min(w, h)) / Math.max(s.r, s._leo ? R_LEO : 0);
    const cx = w * 0.5, cy = h * 0.53;
    const Rp = Math.max(8, (R_EARTH / 1000) * S); // S 的单位是 px/km，这里必须用 km
    const T = T_OF(s.r);
    const sync = Math.abs(T - T_ROT) / T_ROT < 0.002;

    // 轨道
    dashed(ctx, sync ? 'rgba(243,184,102,0.6)' : 'rgba(255,255,255,0.24)', [4, 5], 1.1);
    ctx.beginPath(); ctx.arc(cx, cy, s.r * S, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);

    planet(ctx, cx, cy, Rp, '#3f76b5', '#0c1a2c');

    // 地面标记（随地球自转）
    const ea = (t * 2 * Math.PI) / SPAN;
    const gx = cx + Math.cos(ea) * Rp, gy = cy - Math.sin(ea) * Rp;
    solid(ctx, 'rgba(255,255,255,0.85)', 1.4);
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(gx, gy); ctx.stroke();
    dot(ctx, gx, gy, 3, '#ffffff');

    // 同步卫星
    const sa = ea * (T_ROT / T);
    const sx = cx + Math.cos(sa) * s.r * S, sy = cy - Math.sin(sa) * s.r * S;
    if (sync) {
      solid(ctx, 'rgba(243,184,102,0.55)', 1);
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(sx, sy); ctx.stroke();
    }
    dot(ctx, sx, sy, 5, '#f3b866', 12);
    label(ctx, sync ? '同步卫星（相对地面静止）' : '卫星', sx + 10, sy - 12, { color: '#f3b866', size: 12 });

    // 近地卫星对比
    if (s._leo) {
      const TL = T_OF(R_LEO);
      const la = ea * (T_ROT / TL);
      const lx = cx + Math.cos(la) * R_LEO * S, ly = cy - Math.sin(la) * R_LEO * S;
      dot(ctx, lx, ly, 3.5, '#7fd6e8', 8);
      label(ctx, '近地卫星', lx + 9, ly - 10, { color: '#7fd6e8', size: 11 });
    }

    label(ctx, `T = ${num(T, 2)} h`, 18, h - 20, { color: sync ? '#f3b866' : '#a9b4c6', size: 12, mono: true });
    label(ctx, sync ? '✔ 与地球自转同步' : `与自转周期之比 ${num(T / T_ROT, 3)}`, w - 18, h - 20, { align: 'right', color: sync ? '#f3b866' : '#8f9bb0', size: 12 });
  },

  readouts(s) {
    const T = T_OF(s.r);
    const sync = Math.abs(T - T_ROT) / T_ROT < 0.002;
    const TL = T_OF(R_LEO);
    return [
      { k: '周期 T', v: `${num(T, 3)} h`, hi: true },
      { k: '轨道高度 h', v: `${num(s.r - R_EARTH / 1000, 0)} km`, hi: true },
      { k: '线速度 v', v: `${num(V_OF(s.r), 3)} km/s` },
      { k: '与自转周期之比', v: `${num(T / T_ROT, 4)}` },
      { k: '同步状态', v: sync ? '同步（相对地面静止）' : '非同步（相对地面漂移）' },
      { k: '同步轨道半径', v: `${num(R_SYNC, 0)} km` },
      { k: '近地卫星周期 / 速度', v: `${num(TL, 2)} h / ${num(V_OF(R_LEO), 2)} km/s` },
    ];
  },
};
