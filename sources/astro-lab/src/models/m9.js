// M9 三星系统
// ---------------------------------------------------------------------------
// 三种情形：
//   ① 拉格朗日三角形解：三颗星位于等边三角形顶点，绕共同质心转动。
//      对任意质量比成立——每星所受两引力的矢量和恰好指向质心：
//        F_i = G·m_i·(m₁+m₂+m₃)·R_i / d³ ，ω² = G(m₁+m₂+m₃) / d³
//      等质量时 R = d/√3（外接圆半径），F = √3·Gm²/d²。
//   ② 等间距直线解（取等质量）：外侧星到质心 d，中星两引力抵消、停在质心。
//      外侧星：F = 5Gm²/4d² ，ω² = 5Gm/4d³。
//   ③ 一般三体（混沌）：没有解析通解，用 RK4 数值积分演示对初值的敏感性。
//      采用软化引力（ε=0.08 au）+ 自适应步长（密近相遇时自动缩小），
//      避免近距离强引力导致能量爆炸；质心初始化为静止。
// 解析部分物理量用 SI 计算；混沌部分用 au / M☉ / 年（G ≈ 4π²）。

import { G, AU, GM_SUN, DAY, num, sci, dot, label, dashed, solid, arrow } from './kit.js';
import {
  G_AU, EPS, accelerations, rk4Step, totalEnergy, centerOfMass,
  initialState, adaptiveStep,
} from '../physics/threeBody.js';

const YR = 365.25 * DAY;
const MSUN = GM_SUN / G;              // 1 M☉（kg），口径与 M6 一致

const COLORS = ['#ffd27a', '#9ecbff', '#a8f0c8'];
const NAMES = ['①', '②', '③'];
const MODES = { tri: '三角形解', line: '直线解', chaos: '混沌三体' };
const CHAOS_SPEED = 0.35;  // 模拟年 / 真实秒

// ------------------------------------------------------------------ 解析解
/** 当前构型下的解析几何与运动学（SI 单位） */
export function geometry(s) {
  const d = s.d * AU;
  const M = (s.m1 + s.m2 + s.m3) * MSUN;
  const m = [s.m1, s.m2, s.m3].map((v) => v * MSUN);

  if (s.config === 'tri') {
    const Rc0 = d / Math.sqrt(3);
    const verts = [0, 1, 2].map((i) => ({
      x: Rc0 * Math.cos((i * 2 * Math.PI) / 3),
      y: Rc0 * Math.sin((i * 2 * Math.PI) / 3),
    }));
    const cx = (m[0] * verts[0].x + m[1] * verts[1].x + m[2] * verts[2].x) / M;
    const cy = (m[0] * verts[0].y + m[1] * verts[1].y + m[2] * verts[2].y) / M;
    const stars = verts.map((v, i) => {
      const R = Math.hypot(v.x - cx, v.y - cy);
      return {
        R,
        phi0: Math.atan2(v.y - cy, v.x - cx),
        m: m[i],
        F: (G * m[i] * M * R) / d ** 3,
      };
    });
    const w = Math.sqrt((G * M) / d ** 3);
    return { cfg: 'tri', d, cx, cy, stars, w, T: (2 * Math.PI) / w, maxR: Math.max(...stars.map((x) => x.R)) };
  }

  const w = Math.sqrt((5 * G * m[0]) / (4 * d ** 3));
  const Fside = (5 * G * m[0] * m[0]) / (4 * d ** 2);
  const stars = [
    { R: d, phi0: Math.PI, m: m[0], F: Fside },
    { R: 0, phi0: 0, m: m[0], F: 0 },
    { R: d, phi0: 0, m: m[0], F: Fside },
  ];
  return { cfg: 'line', d, cx: 0, cy: 0, stars, w, T: (2 * Math.PI) / w, maxR: d };
}

/** 解析构型下每颗星受到的两个分力（N），方向沿另外两星 */
function pairForces(s, cfg) {
  const m = [s.m1, s.m2, s.m3].map((v) => v * MSUN);
  const d = s.d * AU;
  const out = [];
  for (let i = 0; i < 3; i++) {
    const parts = [];
    for (let j = 0; j < 3; j++) {
      if (i === j) continue;
      // 直线构型：间距按 |i-j|·d；三角形构型：任意两星间距都是 d
      const rij = cfg === 'line' ? Math.abs(i - j) * d : d;
      parts.push({ j, F: (G * m[i] * m[j]) / rij ** 2 });
    }
    out.push(parts);
  }
  return out;
}

// ------------------------------------------------------------------ 混沌状态
function massesOf(s) { return [s.m1, s.m2, s.m3]; }

export function initChaos(s) {
  const m = massesOf(s);
  const y = initialState(m, s.d, s.seed || 1, EPS);
  s._ch = {
    y, t: 0, trail: [[], [], []], E0: totalEnergy(y, m),
    viewR: 2.2 * s.d,
  };
}

// ------------------------------------------------------------------ 模型定义
export default {
  id: 'M9',
  name: '三星系统',
  en: 'TRIPLE STARS',
  lede: '三星系统一般没有解析解（三体问题）。这里演示两种可精确求解的特殊构型，以及一般情形下的混沌运动：注意看轨迹如何随时间分开。',
  formula(s) {
    if (s.config === 'chaos') {
      return [
        { k: '运动方程（数值积分）', v: 'mᵢaᵢ = Σⱼ G mᵢmⱼ (rⱼ − rᵢ) / |rᵢⱼ|³', note: '一般三体问题无解析通解；RK4 + 近距自适应步长' },
        { k: '质心守恒', v: 'Σ mᵢ rᵢ / M = 常量', note: '无外力时质心静止或匀速直线运动；本演示初始化为静止' },
        { k: '能量（软化势）', v: 'E = K − G Σ mᵢmⱼ / √(rᵢⱼ² + ε²)', note: `ε = ${EPS} au，仅用于避免近距相遇时数值爆炸` },
        { k: '混沌性', v: '对初值极端敏感', note: '「换一组初值」对比：初始位置的微小差异会被迅速放大' },
      ];
    }
    if (s.config === 'line') {
      return [
        { k: '直线解 · 角速度', v: 'ω² = 5Gm / 4d³', note: '三颗星等质量、相邻间距 d，中间星恰在质心' },
        { k: '外侧星向心力', v: 'F = Gm²/d² + Gm²/(2d)² = 5Gm²/4d²', note: '近星与另一外侧星的引力同向，均指向质心' },
        { k: '中间星', v: 'F = 0', note: '左右两引力大小相等、方向相反，中星停在质心' },
        { k: '外侧星轨道半径', v: 'R = d', note: '外侧星到质心的距离等于相邻间距 d' },
      ];
    }
    return [
      { k: '三角形解 · 角速度', v: 'ω² = G(m₁ + m₂ + m₃) / d³', note: 'd 为三角形边长；任意质量比都成立' },
      { k: '三角形解 · 每星受力', v: 'F = G·m·M·R / d³', note: '等质量时 F = √3·Gm²/d²，指向质心' },
      { k: '等质量三角形 · 轨道半径', v: 'R = d / √3', note: '质心恰在三角形中心（外接圆心）' },
      { k: '两引力的矢量和', v: 'F = 2·(Gm²/d²)·cos30°', note: '两个分力夹角 60°，合力沿角平分线指向质心' },
    ];
  },
  controls: [
    { id: 'm1', label: '恒星 ① 质量 m₁', unit: 'M☉', min: 0.5, max: 3, step: 0.05, value: 1.5, fmt: (v) => `${num(v, 2)} M☉` },
    { id: 'm2', label: '恒星 ② 质量 m₂', unit: 'M☉', min: 0.5, max: 3, step: 0.05, value: 1.0, fmt: (v) => `${num(v, 2)} M☉` },
    { id: 'm3', label: '恒星 ③ 质量 m₃', unit: 'M☉', min: 0.5, max: 3, step: 0.05, value: 0.8, fmt: (v) => `${num(v, 2)} M☉` },
    { id: 'd', label: '间距 / 初始尺度 d', unit: 'au', min: 0.5, max: 2.5, step: 0.05, value: 1.2, fmt: (v) => `${num(v, 2)} au` },
  ],
  buttons(s) {
    const list = [
      { id: 'cfg-tri', label: '三角形解', primary: s.config === 'tri' },
      { id: 'cfg-line', label: '直线解', primary: s.config === 'line' },
      { id: 'cfg-chaos', label: '混沌三体', primary: s.config === 'chaos' },
    ];
    if (s.config !== 'chaos') {
      list.push({ id: 'vec', label: s.vec ? '隐藏引力矢量' : '显示引力矢量' });
    } else {
      list.push({ id: 'vec', label: s.vec ? '隐藏合力' : '显示合力' });
      list.push({ id: 'frame', label: s.frame === 'cm' ? '参考系：质心' : `参考系：跟随${NAMES[s.frame]}星` });
      list.push({ id: 'reseed', label: '换一组初值' });
      list.push({ id: 'pause', label: s.paused ? '继续' : '暂停' });
    }
    return list;
  },
  onParam(id, s, api) {
    // 直线解要求等质量：动任一质量滑块，三颗一起联动
    if (s.config === 'line' && (id === 'm1' || id === 'm2' || id === 'm3')) {
      for (const k of ['m1', 'm2', 'm3']) if (k !== id) api.set(k, s[id]);
    }
    // 混沌中改变质量/尺度相当于中途修改系统：清空轨迹并以当前状态重设能量基准，
    // 避免把人为改参误报成积分漂移
    if (s.config === 'chaos' && s._ch) {
      if (id === 'd') {
        // 尺度只影响下一组初值；当前积分保持连续
        s._ch.viewR = Math.max(s._ch.viewR, 1.8 * s.d);
      } else {
        s._ch.E0 = totalEnergy(s._ch.y, massesOf(s));
        s._ch.trail = [[], [], []];
      }
    }
  },
  onButton(id, s, api) {
    if (id === 'cfg-tri' || id === 'cfg-line') {
      s.config = id === 'cfg-tri' ? 'tri' : 'line';
      if (id === 'cfg-line') {
        s.m2 = s.m3 = s.m1;
        api.set('m2', s.m1);
        api.set('m3', s.m1);
      }
      api.update();
    }
    if (id === 'cfg-chaos') {
      s.config = 'chaos';
      s.paused = false;
      initChaos(s);
      api.update();
    }
    if (id === 'vec') s.vec = !s.vec;
    if (id === 'frame') s.frame = s.frame === 'cm' ? 0 : s.frame === 0 ? 1 : s.frame === 1 ? 2 : 'cm';
    if (id === 'reseed') {
      s.seed = (Math.imul(s.seed || 1, 1664525) + 1013904223) >>> 0;
      initChaos(s);
    }
    if (id === 'pause') s.paused = !s.paused;
  },
  init(s) {
    s.config = 'tri';
    s.vec = false;
    s.paused = false;
    s.frame = 'cm';
    s.seed = 20261206;
    s._ph = 0;
    s._prevT = null;
  },
  quiz(s) {
    if (s.config === 'chaos') {
      return {
        q: '关于一般三体问题（三颗质量相近的恒星在万有引力作用下的运动），下列说法正确的是（　　）',
        options: [
          { t: '没有通用的解析通解，长期轨迹对初始条件极其敏感', ok: true },
          { t: '三颗星最终必然相撞' },
          { t: '无外力作用时，系统的质心一定静止不动' },
          { t: '只要初始条件相同，不同数值算法得到的长期轨迹就完全一致' },
        ],
        explain: '一般三体问题没有像二体问题那样的闭式通解，且是混沌系统：初值的微小差异会随时间被放大。无外力时质心做匀速直线运动，只有初始质心静止时才保持静止；数值积分存在误差，不同算法或步长在足够长时间后也会给出不同轨迹。',
      };
    }
    if (s.config === 'line') {
      return {
        q: '三颗质量均为 m 的恒星等间距排列在一条直线上，相邻间距为 d，中间星恰在质心。下列说法正确的是（　　）',
        options: [
          { t: '中间星所受两引力大小相等、方向相反，合力为零', ok: true },
          { t: '外侧星的向心力只由相邻中间星的引力提供' },
          { t: '外侧星绕质心运动的轨道半径为 2d' },
          { t: '系统角速度满足 ω² = Gm/d³' },
        ],
        explain: '外侧星同时受中间星的引力 Gm²/d² 和另一颗外侧星的引力 Gm²/(2d)²，两力同向且都指向质心，合计 5Gm²/(4d²)；由 mω²d = 5Gm²/(4d²) 得 ω² = 5Gm/(4d³)，外侧星轨道半径为 d。中间星左右对称，合力为零。',
      };
    }
    return {
      q: '三颗质量相同的恒星恰位于等边三角形的三个顶点，并绕它们的质心做匀速圆周运动（d 为三角形边长）。下列说法正确的是（　　）',
      options: [
        { t: '每颗星所受的合力都指向质心，大小为 √3·Gm²/d²', ok: true },
        { t: '每颗星的轨道半径都等于边长 d' },
        { t: '每颗星只受另外两颗星的引力之一，另一个力被质心提供' },
        { t: '若三颗星质量都变为原来的 2 倍，周期变为原来的 2 倍' },
      ],
      explain: '每颗星受另外两颗星的引力，两力大小均为 Gm²/d²、夹角 60°，矢量和大小为 √3·Gm²/d²、方向指向质心；轨道半径是外接圆半径 d/√3；由 ω² = G·3m/d³ 知质量加倍时 ω 变为 √2 倍，周期变为原来的 1/√2。',
    };
  },

  draw(ctx, w, h, s, t) {
    if (s.config === 'chaos') return drawChaos(ctx, w, h, s, t);
    drawAnalytic(ctx, w, h, s, t);
  },

  readouts(s) {
    if (s.config === 'chaos') {
      const ch = s._ch;
      if (!ch) return [{ k: '状态', v: '准备中…' }];
      const m = massesOf(s);
      const E = totalEnergy(ch.y, m);
      const drift = Math.abs((E - ch.E0) / (ch.E0 || 1));
      const cm = centerOfMass(ch.y, m);
      const rmax = Math.max(...[0, 1, 2].map((i) => Math.hypot(ch.y[i * 2], ch.y[i * 2 + 1])));
      return [
        { k: '模式', v: '混沌三体 · RK4 数值积分', hi: true },
        { k: '模拟时刻 t', v: `${num(ch.t, 3)} 年` },
        { k: '质心速度 |v_cm|', v: `${sci(cm.v, 2)} au/年（≈0）` },
        { k: '总能量 E（含软化势）', v: `${num(E, 3)} M☉·au²/年²` },
        { k: '能量相对漂移', v: `${sci(drift, 2)}（自适应步长）` },
        { k: '最远星距离', v: `${num(rmax, 2)} au` },
        { k: '当前视野半径', v: `${num(ch.viewR, 2)} au` },
        { k: '积分约定', v: `软化长度 ε = ${EPS} au` },
      ];
    }

    const geo = geometry(s);
    const rows = [
      { k: '构型', v: MODES[s.config], hi: true },
    ];
    geo.stars.forEach((st, i) => {
      rows.push({ k: `${NAMES[i]} 轨道半径 R${i + 1}`, v: `${num(st.R / AU, 4)} au`, hi: true });
    });
    geo.stars.forEach((st, i) => {
      rows.push({
        k: `${NAMES[i]} 所受合力`,
        v: st.F === 0 ? '0（两引力抵消）' : `${sci(st.F, 3)} N`,
      });
    });
    rows.push({ k: '角速度 ω（三星相同）', v: `${num(geo.w * YR, 4)} rad/年` });
    rows.push({ k: '周期 T（三星相同）', v: `${num(geo.T / YR, 4)} 年` });
    rows.push({ k: '总质量 m₁ + m₂ + m₃', v: `${num(s.m1 + s.m2 + s.m3, 2)} M☉` });
    if (geo.cfg === 'tri') {
      rows.push({ k: '边长与外接圆半径', v: `d / √3 = ${num(geo.d / Math.sqrt(3) / AU, 4)} au` });
    }
    return rows;
  },
};

// ------------------------------------------------------------------ 解析构型绘制
function drawAnalytic(ctx, w, h, s, t) {
  const geo = geometry(s);
  const dt = Math.min(0.05, Math.max(0, t - (s._prevT ?? t)));
  s._prevT = t;
  const Td = Math.min(20, Math.max(1.5, 5 * (geo.T / YR)));
  s._ph += (dt * 2 * Math.PI) / Td;
  const th = s._ph;

  // 窄屏两侧标签需要额外留白，否则质量文字会画出屏幕
  const narrow = w < 640;
  const S = ((narrow ? 0.34 : 0.42) * Math.min(w, h)) / geo.maxR;
  const ox = w * 0.5, oy = h * (narrow ? 0.56 : 0.53);
  const CCX = ox + geo.cx * S, CCY = oy - geo.cy * S;

  dashed(ctx, 'rgba(255,255,255,0.20)', [3, 5], 1);
  if (geo.cfg === 'tri') {
    for (const st of geo.stars) {
      if (st.R <= 0) continue;
      ctx.beginPath(); ctx.arc(CCX, CCY, st.R * S, 0, Math.PI * 2); ctx.stroke();
    }
  } else {
    ctx.beginPath(); ctx.arc(CCX, CCY, geo.d * S, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.setLineDash([]);

  const P = geo.stars.map((st) => {
    const px = geo.cx + st.R * Math.cos(th + st.phi0);
    const py = geo.cy + st.R * Math.sin(th + st.phi0);
    return { x: ox + px * S, y: oy - py * S };
  });

  solid(ctx, 'rgba(255,255,255,0.22)', 1);
  ctx.beginPath();
  ctx.moveTo(P[0].x, P[0].y); ctx.lineTo(P[1].x, P[1].y); ctx.lineTo(P[2].x, P[2].y);
  if (geo.cfg === 'tri') ctx.closePath();
  ctx.stroke();

  // 质心
  solid(ctx, 'rgba(127,214,232,0.9)', 1.2);
  ctx.beginPath();
  ctx.moveTo(CCX - 7, CCY); ctx.lineTo(CCX + 7, CCY);
  ctx.moveTo(CCX, CCY - 7); ctx.lineTo(CCX, CCY + 7);
  ctx.stroke();
  label(ctx, '质心', CCX + 10, CCY + 14, { color: '#7fd6e8', size: 11 });

  P.forEach((p, i) => {
    const c = COLORS[i];
    const sz = 9 + 5 * Math.cbrt(s['m' + (i + 1)]);
    dot(ctx, p.x, p.y, sz, c, sz * 1.6);
    let dx = p.x - CCX, dy = p.y - CCY;
    const L = Math.hypot(dx, dy) || 1;
    dx /= L; dy /= L;
    const lx = p.x + dx * (sz + 12), ly = p.y + dy * (sz + 12);
    label(ctx, `${NAMES[i]} ${num(s['m' + (i + 1)], 2)} M☉`,
      lx, ly, { color: c, size: 12, align: dx < 0 ? 'right' : 'left' });
  });

  // 引力矢量：虚线细箭头 = 另外两星各自的引力；白色粗箭头 = 合力
  if (s.vec) {
    const parts = pairForces(s, geo.cfg);
    let fmax = 1e-30;
    const resultant = [];
    for (let i = 0; i < 3; i++) {
      let fx = 0, fy = 0;
      for (const q of parts[i]) {
        const dx = P[q.j].x - P[i].x, dy = P[q.j].y - P[i].y;
        const L = Math.hypot(dx, dy) || 1;
        fx += (dx / L) * q.F; fy += (dy / L) * q.F;
        fmax = Math.max(fmax, q.F);
      }
      const F = Math.hypot(fx, fy);
      fmax = Math.max(fmax, F);
      resultant.push({ fx, fy });
    }
    const k = 62 / fmax; // px / N，所有星共用同一比例尺
    for (let i = 0; i < 3; i++) {
      for (const q of parts[i]) {
        const dx = P[q.j].x - P[i].x, dy = P[q.j].y - P[i].y;
        const L = Math.hypot(dx, dy) || 1;
        arrow(ctx, P[i].x, P[i].y,
          P[i].x + (dx / L) * q.F * k, P[i].y + (dy / L) * q.F * k,
          COLORS[q.j], 1.2);
      }
      const { fx, fy } = resultant[i];
      if (Math.hypot(fx, fy) > 0) {
        arrow(ctx, P[i].x, P[i].y, P[i].x + fx * k, P[i].y + fy * k, '#ffffff', 2);
      }
    }
    label(ctx, '彩色细箭头：各星引力　白色粗箭头：合力', 18, 44, { color: 'rgba(233,238,246,0.72)', size: 11 });
  }

  if (geo.cfg === 'line') {
    const mid = P[1];
    label(ctx, '中星：两引力抵消，合力为零', mid.x, mid.y + 26, { color: '#a8f0c8', size: 11, align: 'center' });
  }

  label(ctx, geo.cfg === 'tri' ? '等边三角形解（拉格朗日）' : '等间距直线解（等质量）', 18, narrow ? 30 : 22, { color: '#e9eef6', size: narrow ? 12 : 13, weight: 600 });
  label(ctx, `d = ${num(s.d, 2)} au`, 18, h - 16, { color: '#a9b4c6', size: 11, mono: true });
  label(ctx, `T = ${num(geo.T / YR, 3)} 年`, w - 18, h - 16, { align: 'right', color: '#e9eef6', size: 11, mono: true });
}

// ------------------------------------------------------------------ 混沌绘制
function drawChaos(ctx, w, h, s, t) {
  if (!s._ch) initChaos(s);
  const ch = s._ch;
  const dt = Math.min(0.05, Math.max(0, t - (s._prevT ?? t)));
  s._prevT = t;

  // 推进积分：约 0.35 模拟年 / 真实秒；步长随最近距离自适应，
  // 一帧内总时长固定，因此帧率变化不会改变模拟速度
  if (!s.paused && dt > 0) {
    let remain = dt * CHAOS_SPEED;
    const m = massesOf(s);
    let guard = 0;
    while (remain > 1e-9 && guard++ < 20000) {
      const h = Math.min(adaptiveStep(ch.y, m), remain);
      ch.y = rk4Step(ch.y, m, h);
      ch.t += h;
      remain -= h;
    }
    // 每帧记录一次轨迹，最多约 700 个点
    for (let i = 0; i < 3; i++) {
      ch.trail[i].push([ch.y[i * 2], ch.y[i * 2 + 1]]);
      if (ch.trail[i].length > 700) ch.trail[i].shift();
    }
  }

  // 参考系：质心系（默认，质心在画面中心）或跟随某颗星
  const m = massesOf(s);
  const cm = centerOfMass(ch.y, m);
  const focus = s.frame === 'cm'
    ? { x: cm.x, y: cm.y }
    : { x: ch.y[s.frame * 2], y: ch.y[s.frame * 2 + 1] };

  // 视野平滑跟随：保证逃逸中的星不会突然画出屏幕
  let maxR = 0;
  for (let i = 0; i < 3; i++) {
    maxR = Math.max(maxR, Math.hypot(ch.y[i * 2] - focus.x, ch.y[i * 2 + 1] - focus.y));
  }
  const targetR = Math.max(1.8 * s.d, maxR * 1.25);
  ch.viewR += (targetR - ch.viewR) * Math.min(1, dt * 2.2 || 0.08);

  const S = (0.40 * Math.min(w, h)) / ch.viewR;
  const ox = w * 0.5, oy = h * 0.53;
  const X = (x) => ox + (x - focus.x) * S;
  const Y = (y) => oy - (y - focus.y) * S;

  // 质心标记（质心系中位于画面中心；跟随模式下会移动）
  if (s.frame === 'cm') {
    solid(ctx, 'rgba(127,214,232,0.55)', 1);
    ctx.beginPath();
    ctx.moveTo(ox - 6, oy); ctx.lineTo(ox + 6, oy);
    ctx.moveTo(ox, oy - 6); ctx.lineTo(ox, oy + 6);
    ctx.stroke();
    label(ctx, '质心', ox + 10, oy + 14, { color: 'rgba(127,214,232,0.75)', size: 11 });
  }

  // 轨迹
  for (let i = 0; i < 3; i++) {
    const tr = ch.trail[i];
    if (tr.length < 2) continue;
    ctx.strokeStyle = COLORS[i];
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(X(tr[0][0]), Y(tr[0][1]));
    for (let k = 1; k < tr.length; k++) ctx.lineTo(X(tr[k][0]), Y(tr[k][1]));
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  const P = [];
  for (let i = 0; i < 3; i++) {
    const px = X(ch.y[i * 2]), py = Y(ch.y[i * 2 + 1]);
    P.push({ x: px, y: py });
    const sz = 9 + 5 * Math.cbrt(s['m' + (i + 1)]);
    dot(ctx, px, py, sz, COLORS[i], sz * 1.6);
    label(ctx, `${NAMES[i]}`, px + sz + 6, py - sz - 4, { color: COLORS[i], size: 12 });
  }

  // 合力矢量：统一按当前最大力归一，箭头长度只表示相对大小
  if (s.vec) {
    const a = accelerations(ch.y, m);
    const F = m.map((mi, i) => ({ fx: mi * a[0][i], fy: mi * a[1][i] }));
    let fmax = 1e-30;
    for (const f of F) fmax = Math.max(fmax, Math.hypot(f.fx, f.fy));
    const k = 62 / fmax;
    for (let i = 0; i < 3; i++) {
      arrow(ctx, P[i].x, P[i].y, P[i].x + F[i].fx * k, P[i].y - F[i].fy * k, '#ffffff', 2);
    }
    label(ctx, '白色箭头：每颗星所受合力', 18, 44, { color: 'rgba(233,238,246,0.72)', size: 11 });
  }

  label(ctx, '一般三体 · 混沌轨迹（数值积分，无解析解）', 18, 22, { color: '#e9eef6', size: 13, weight: 600 });
  const frameText = s.frame === 'cm' ? '质心系' : `跟随 ${NAMES[s.frame]} 星`;
  label(ctx, `t = ${num(ch.t, 2)} 年 · ${frameText}${s.paused ? '（已暂停）' : ''}`, 18, h - 20, { color: '#a9b4c6', size: 12, mono: true });
  label(ctx, `视野 ±${num(ch.viewR, 1)} au`, w - 18, h - 20, { align: 'right', color: '#e9eef6', size: 12, mono: true });
}
