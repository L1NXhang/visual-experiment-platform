// M4 卫星变轨
// ---------------------------------------------------------------------------
// 圆轨道 → 椭圆转移轨道 → 圆轨道。两次点火都在"速度方向"上加速：
// 近地点加速抬远地点，远地点加速圆化。全程用活力公式 v = √(GM(2/r − 1/a))。

import { GM_EARTH, R_EARTH, num, dot, label, planet, dashed, solid } from './kit.js';
import { solveKepler, DEG, RAD } from '../physics/kepler.js';

const GM = GM_EARTH;

export function orbit(s) {
  const r1 = s.r1 * 1000, r2 = s.r2 * 1000;
  const at = (r1 + r2) / 2;
  const Tt = 2 * Math.PI * Math.sqrt(at ** 3 / GM);
  return {
    r1, r2, at,
    bt: Math.sqrt(r1 * r2),
    et: (r2 - r1) / (r2 + r1),
    T1: 2 * Math.PI * Math.sqrt(r1 ** 3 / GM),
    T2: 2 * Math.PI * Math.sqrt(r2 ** 3 / GM),
    Tt,
    v1: Math.sqrt(GM / r1),
    v2: Math.sqrt(GM / r2),
    vp: Math.sqrt(GM * (2 / r1 - 1 / at)),
    va: Math.sqrt(GM * (2 / r2 - 1 / at)),
    rate: Tt / 2 / 5, // 画面时间流速：转移段正好 5 秒
  };
}

export default {
  id: 'M4',
  name: '卫星变轨',
  en: 'ORBIT TRANSFER',
  lede: '从低轨道变到高轨道要"加速"两次：近地点点火进入转移椭圆，到远地点再点火进入新的圆轨道。',
  formula: [
    { k: '圆轨道速度', v: 'v = √(GM/r)' },
    { k: '活力公式', v: 'v = √(GM(2/r − 1/a))', note: '椭圆轨道上任意位置的速度' },
    { k: '转移轨道半长轴', v: 'a = (r₁ + r₂) / 2' },
    { k: '第一次点火', v: 'Δv₁ = v<sub>近</sub> − v₁', note: '在近地点加速' },
    { k: '第二次点火', v: 'Δv₂ = v₂ − v<sub>远</sub>', note: '在远地点加速' },
  ],
  controls: [
    { id: 'r1', label: '低轨道半径 r₁', unit: 'km', min: 6800, max: 12000, step: 100, value: 8000, fmt: (v) => `${num(v, 0)} km` },
    { id: 'r2', label: '高轨道半径 r₂', unit: 'km', min: 9000, max: 42000, step: 500, value: 20000, fmt: (v) => `${num(v, 0)} km` },
  ],
  buttons(s) {
    const ready = s._phase === 'tr' && s._atApo;
    return [
      { id: 'burn1', label: '① 近地点加速', disabled: s._phase !== 'c1', primary: s._phase === 'c1' },
      { id: 'burn2', label: '② 远地点加速', disabled: !ready, primary: ready },
      { id: 'reset', label: '重置' },
    ];
  },
  init(s) {
    s._phase = 'c1';
    s._sim = 0;
    // Formal actions may arrive before the first rAF. Keep all angles finite
    // so burn1 does not copy an undefined _ang into the transfer rotation.
    s._ang = 0;
    s._rot = 0;
    s._ang2 = Math.PI;
    s._tb = 0;
    s._tb2 = 0;
    s._atApo = false;
    s._prevT = null;
  },
  onParam(id, s) {
    if (id === 'r2' && s.r2 <= s.r1) s.r2 = s.r1 + 500;
  },
  onButton(id, s, api) {
    const o = orbit(s);
    if (id === 'burn1' && s._phase === 'c1') {
      s._phase = 'tr';
      s._rot = s._ang;         // 在当前位置（近地点）点火，转移椭圆随之旋转
      s._tb = s._sim;
      s._atApo = false;
    } else if (id === 'burn2' && s._phase === 'tr' && s._atApo) {
      s._phase = 'c2';
      s._ang2 = s._rot + Math.PI;
      s._tb2 = s._sim;
    } else if (id === 'reset') {
      api.reset();
    }
  },
  quiz: {
    q: '卫星由低轨道变到高轨道，正确的操作是（　　）',
    options: [
      { t: '两次都加速：近地点加速进入椭圆轨道，到远地点再加速进入圆轨道', ok: true },
      { t: '两次都减速：近地点减速、远地点减速' },
      { t: '只需在近地点加速一次即可' },
      { t: '在远地点减速，使卫星做离心运动' },
    ],
    explain: '变轨要点：低轨→高轨靠"加速"。近地点加速后卫星做离心运动进入椭圆；到远地点时速度仍小于该高度的圆轨道速度，必须再加速才能圆化。',
  },

  draw(ctx, w, h, s, t, api) {
    const o = orbit(s);
    const dt = Math.min(0.05, Math.max(0, t - (s._prevT ?? t)));
    s._prevT = t;
    s._sim += dt * o.rate;

    const S = (0.4 * Math.min(w, h)) / Math.max(o.r1, o.r2);
    const cx = w * 0.5, cy = h * 0.54;

    // 两条圆轨道
    dashed(ctx, 'rgba(255,255,255,0.20)', [3, 5], 1);
    ctx.beginPath(); ctx.arc(cx, cy, o.r1 * S, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, o.r2 * S, 0, Math.PI * 2); ctx.stroke();

    // 转移椭圆（点火后常显）
    const cr = Math.cos(s._rot), sr = Math.sin(s._rot);
    const ex = cx + (o.r1 - o.r2) / 2 * cr * S;
    const ey = cy - (o.r1 - o.r2) / 2 * sr * S;
    if (s._phase !== 'c1') {
      dashed(ctx, 'rgba(243,184,102,0.55)', [5, 4], 1.2);
      ctx.beginPath();
      ctx.ellipse(ex, ey, o.at * S, o.bt * S, -s._rot, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    planet(ctx, cx, cy, Math.max(6, R_EARTH * S), '#3f76b5', '#0c1a2c');
    label(ctx, '地球', cx, cy + Math.max(6, R_EARTH * S) + 13, { align: 'center', color: '#a9b4c6', size: 11 });

    // 卫星位置
    let px, py, vNow;
    if (s._phase === 'c1') {
      s._ang = s._sim * ((2 * Math.PI) / o.T1);
      px = Math.cos(s._ang) * o.r1; py = Math.sin(s._ang) * o.r1;
      vNow = o.v1;
    } else if (s._phase === 'tr') {
      const el = s._sim - s._tb;
      const half = o.Tt / 2;
      const at = el >= half;
      if (at !== s._atApo) { s._atApo = at; if (api) api.refresh(); }
      const M = (2 * Math.PI * Math.min(el, half)) / o.Tt;
      const E = solveKepler(M * RAD, o.et) * DEG;
      const x0 = o.at * (Math.cos(E) - o.et), y0 = o.bt * Math.sin(E);
      px = x0 * cr - y0 * sr; py = x0 * sr + y0 * cr;
      const r = Math.hypot(px, py);
      vNow = Math.sqrt(GM * (2 / r - 1 / o.at));
    } else {
      const a2 = s._ang2 + (s._sim - s._tb2) * ((2 * Math.PI) / o.T2);
      px = Math.cos(a2) * o.r2; py = Math.sin(a2) * o.r2;
      vNow = o.v2;
    }
    s._v = vNow;

    // 速度矢量
    const X = cx + px * S, Y = cy - py * S;
    const r = Math.hypot(px, py);
    const tx = -py / r, ty = px / r; // 切向（逆时针）
    const L = Math.min(46, 8 + (vNow / 1000) * 3.2);
    solid(ctx, 'rgba(127,214,232,0.9)', 1.6);
    ctx.beginPath(); ctx.moveTo(X, Y); ctx.lineTo(X + tx * L, Y - ty * L); ctx.stroke();
    ctx.fillStyle = '#7fd6e8';
    ctx.beginPath();
    ctx.arc(X + tx * L, Y - ty * L, 2.6, 0, Math.PI * 2);
    ctx.fill();
    dot(ctx, X, Y, 4.5, '#ffffff', 10);

    // 标注
    label(ctx, `低轨道 r₁ = ${num(s.r1, 0)} km`, cx, cy + o.r1 * S + 14, { align: 'center', color: '#8f9bb0', size: 11 });
    label(ctx, `高轨道 r₂ = ${num(s.r2, 0)} km`, cx, cy - o.r2 * S - 12, { align: 'center', color: '#8f9bb0', size: 11 });
    const ph = { c1: '阶段 ①：低轨道圆周运动', tr: s._atApo ? '阶段 ②：已到远地点，可再次点火' : '阶段 ②：沿转移椭圆飞向远地点', c2: '阶段 ③：高轨道圆周运动' }[s._phase];
    label(ctx, ph, 18, h - 20, { color: '#f3b866', size: 12 });
  },

  readouts(s) {
    const o = orbit(s);
    return [
      { k: '低轨道速度 v₁', v: `${num(o.v1 / 1000, 3)} km/s` },
      { k: '转移轨道近地点 v<sub>近</sub>', v: `${num(o.vp / 1000, 3)} km/s` },
      { k: '转移轨道远地点 v<sub>远</sub>', v: `${num(o.va / 1000, 3)} km/s` },
      { k: '高轨道速度 v₂', v: `${num(o.v2 / 1000, 3)} km/s` },
      { k: '第一次点火 Δv₁', v: `+${num((o.vp - o.v1) / 1000, 3)} km/s`, hi: true },
      { k: '第二次点火 Δv₂', v: `+${num((o.v2 - o.va) / 1000, 3)} km/s`, hi: true },
      { k: '转移椭圆 a / e', v: `${num(o.at / 1000, 0)} km / ${num(o.et, 3)}` },
      { k: '转移时间 T<sub>t</sub>/2', v: `${num(o.Tt / 2 / 60, 1)} min` },
      { k: '当前速度', v: s._v ? `${num(s._v / 1000, 3)} km/s` : '—' },
    ];
  },
};
