// 一般三体问题的数值积分（纯函数，可被 Node 审计脚本直接调用）
// ---------------------------------------------------------------------------
// 单位：位置 au、速度 au/年、质量 M☉、时间 年。
// 采用软化引力：a_i = G Σ m_j (r_j − r_i) / (r_ij² + ε²)^(3/2)
// ε 取 0.08 au：在 ~1 au 的典型间距下影响 <1%，但能避免密近相遇时
// 加速度发散、固定步长 RK4 能量爆炸。软化势对应的总能量守恒。

import { CONST, SUN } from '../../data/solar-system.js';

const AU = CONST.AU;
const DAY = CONST.DAY;
const YR = 365.25 * DAY;

export const G_AU = (SUN.gm * YR * YR) / AU ** 3; // ≈ 4π² au³/(M☉·年²)
export const EPS = 0.08;                           // au

/** 加速度（au/年²） */
export function accelerations(y, m, eps = EPS) {
  const ax = [0, 0, 0], ay = [0, 0, 0];
  const e2 = eps * eps;
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 3; j++) {
      const dx = y[j * 2] - y[i * 2];
      const dy = y[j * 2 + 1] - y[i * 2 + 1];
      const r2 = dx * dx + dy * dy + e2;
      const k = G_AU / (r2 * Math.sqrt(r2));
      ax[i] += k * m[j] * dx; ay[i] += k * m[j] * dy;
      ax[j] -= k * m[i] * dx; ay[j] -= k * m[i] * dy;
    }
  }
  return [ax, ay];
}

function derive(y, m, eps) {
  const [ax, ay] = accelerations(y, m, eps);
  const d = new Array(12);
  for (let i = 0; i < 3; i++) {
    d[i * 2] = y[6 + i * 2];
    d[i * 2 + 1] = y[7 + i * 2];
    d[6 + i * 2] = ax[i];
    d[7 + i * 2] = ay[i];
  }
  return d;
}

/** 经典 RK4 一步，h 单位年 */
export function rk4Step(y, m, h, eps = EPS) {
  const k1 = derive(y, m, eps);
  const k2 = derive(y.map((v, i) => v + (h / 2) * k1[i]), m, eps);
  const k3 = derive(y.map((v, i) => v + (h / 2) * k2[i]), m, eps);
  const k4 = derive(y.map((v, i) => v + h * k3[i]), m, eps);
  return y.map((v, i) => v + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
}

/** 总能量（动能 + 软化引力势能，M☉·au²/年²） */
export function totalEnergy(y, m, eps = EPS) {
  let K = 0;
  for (let i = 0; i < 3; i++) {
    K += 0.5 * m[i] * (y[6 + i * 2] ** 2 + y[7 + i * 2] ** 2);
  }
  let U = 0;
  const e2 = eps * eps;
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 3; j++) {
      const dx = y[j * 2] - y[i * 2];
      const dy = y[j * 2 + 1] - y[i * 2 + 1];
      U -= (G_AU * m[i] * m[j]) / Math.sqrt(dx * dx + dy * dy + e2);
    }
  }
  return K + U;
}

/** 质心位置与速度 */
export function centerOfMass(y, m) {
  const M = m[0] + m[1] + m[2];
  let x = 0, yy = 0, vx = 0, vy = 0;
  for (let i = 0; i < 3; i++) {
    x += m[i] * y[i * 2];
    yy += m[i] * y[i * 2 + 1];
    vx += m[i] * y[6 + i * 2];
    vy += m[i] * y[7 + i * 2];
  }
  vx /= M; vy /= M;
  return { x: x / M, y: yy / M, vx, vy, v: Math.hypot(vx, vy) };
}

function lcg(seed) {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

/**
 * 随机初值：近似等边分布 + 角度/径向抖动，切向速度；
 * 换到质心系后做维里归一（K = 0.5|U|），避免开局立即解散或相撞。
 */
export function initialState(m, d, seed = 1, eps = EPS) {
  const rnd = lcg(seed);
  const y = new Array(12).fill(0);

  for (let i = 0; i < 3; i++) {
    const ang = (i * 2 * Math.PI) / 3 + (rnd() - 0.5) * 1.1;
    const rad = d * (0.45 + 0.35 * rnd());
    y[i * 2] = rad * Math.cos(ang);
    y[i * 2 + 1] = rad * Math.sin(ang);
    const sp = 2 * Math.PI * (0.35 + 0.4 * rnd());
    const dir = rnd() < 0.5 ? -1 : 1;
    y[6 + i * 2] = -Math.sin(ang) * sp * dir + (rnd() - 0.5) * sp * 0.35;
    y[7 + i * 2] = Math.cos(ang) * sp * dir + (rnd() - 0.5) * sp * 0.35;
  }

  // 质心系：位置与速度都扣除质量加权平均
  const cm = centerOfMass(y, m);
  for (let i = 0; i < 3; i++) {
    y[i * 2] -= cm.x; y[i * 2 + 1] -= cm.y;
    y[6 + i * 2] -= cm.vx; y[7 + i * 2] -= cm.vy;
  }

  // 维里归一
  let K = 0, U = 0;
  for (let i = 0; i < 3; i++) K += 0.5 * m[i] * (y[6 + i * 2] ** 2 + y[7 + i * 2] ** 2);
  const e2 = eps * eps;
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 3; j++) {
      const dx = y[j * 2] - y[i * 2], dy = y[j * 2 + 1] - y[i * 2 + 1];
      U -= (G_AU * m[i] * m[j]) / Math.sqrt(dx * dx + dy * dy + e2);
    }
  }
  if (K > 1e-9) {
    const k = Math.sqrt((0.5 * Math.abs(U)) / K);
    for (let i = 6; i < 12; i++) y[i] *= k;
  }
  return y;
}

/** 最近一对天体的距离（au，不含软化） */
export function minPairDistance(y) {
  let dmin = Infinity;
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 3; j++) {
      dmin = Math.min(dmin, Math.hypot(y[j * 2] - y[i * 2], y[j * 2 + 1] - y[i * 2 + 1]));
    }
  }
  return dmin;
}

/**
 * 由最近距离估计安全步长：相遇越近走得越慢。
 * t_dyn ≈ √((r²+ε²)^(3/2)/(G·M)) 是该尺度下的动力学时标。
 */
export function adaptiveStep(y, m, hmax = 0.004, eps = EPS) {
  const r = minPairDistance(y);
  const M = m[0] + m[1] + m[2];
  const tDyn = Math.sqrt((r * r + eps * eps) ** 1.5 / (G_AU * M));
  return Math.max(2e-5, Math.min(hmax, 0.02 * tDyn));
}
