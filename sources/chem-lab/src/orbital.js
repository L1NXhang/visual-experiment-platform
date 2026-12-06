/**
 * orbital.js — 类氢原子波函数与电子云采样
 *
 * 波函数 ψ(n,l,m)(r,θ,φ) = R_nl(r) · Y_lm(θ,φ)
 * 概率密度 ρ = |ψ|²
 *
 * 多电子原子用 Slater 屏蔽规则算有效核电荷 Z_eff，
 * 各亚层仍用类氢波函数（这是教学级近似，足够看出真实的壳层/轨道形状）。
 *
 * 单位：玻尔半径 a₀ = 0.529 Å
 */

/* ------------------------------------------------------------------ 阶乘 */
const FACT = [1];
for (let i = 1; i <= 30; i++) FACT[i] = FACT[i - 1] * i;
const fact = (n) => FACT[n];

/* ------------------------------------------------- 连带勒让德多项式 P_l^m */
function assocLegendre(l, m, x) {
  // m >= 0
  let pmm = 1;
  if (m > 0) {
    const somx2 = Math.sqrt(Math.max(0, 1 - x * x));
    let f = 1;
    for (let i = 1; i <= m; i++) {
      pmm *= -f * somx2;
      f += 2;
    }
  }
  if (l === m) return pmm;
  let pmmp1 = x * (2 * m + 1) * pmm;
  if (l === m + 1) return pmmp1;
  let pll = 0;
  for (let ll = m + 2; ll <= l; ll++) {
    pll = ((2 * ll - 1) * x * pmmp1 - (ll + m - 1) * pmm) / (ll - m);
    pmm = pmmp1;
    pmmp1 = pll;
  }
  return pll;
}

/** 归一化系数，使 ∫|Y|²dΩ = 1 */
function normY(l, m) {
  const am = Math.abs(m);
  const k = (2 * l + 1) / (4 * Math.PI) * fact(l - am) / fact(l + am);
  return Math.sqrt(k);
}

/**
 * 实球谐函数（化学常用的实轨道）
 * m=0 → 沿 z 轴；m=+1 → x；m=-1 → y
 */
export function realY(l, m, theta, phi) {
  const ct = Math.cos(theta);
  const st = Math.sin(theta);
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  const N = normY(l, m);
  if (l === 0) return 0.28209479177387814; // 1/sqrt(4π)

  if (l === 1) {
    const k = 0.4886025119029199; // sqrt(3/4π)
    if (m === 0) return k * ct;
    if (m === 1) return k * st * cp;
    return k * st * sp;
  }
  if (l === 2) {
    if (m === 0) return 0.31539156525252005 * (3 * ct * ct - 1); // sqrt(5/16π)
    if (m === 1) return 1.0925484305920792 * st * ct * cp;       // sqrt(15/4π)
    if (m === -1) return 1.0925484305920792 * st * ct * sp;
    if (m === 2) return 0.5462742152960396 * st * st * (cp * cp - sp * sp); // sqrt(15/16π)
    return 0.5462742152960396 * st * st * (2 * sp * cp);
  }
  if (l === 3) {
    if (m === 0) return 0.3731763325901154 * ct * (5 * ct * ct - 3);
    if (m === 1) return 0.4570457994644658 * st * (5 * ct * ct - 1) * cp;
    if (m === -1) return 0.4570457994644658 * st * (5 * ct * ct - 1) * sp;
    if (m === 2) return 2.890611442640554 * st * st * ct * (cp * cp - sp * sp);
    if (m === -2) return 2.890611442640554 * st * st * ct * (2 * sp * cp);
    if (m === 3) return 0.5900435899266435 * st * st * st * (cp * cp * cp - 3 * cp * sp * sp);
    return 0.5900435899266435 * st * st * st * (3 * cp * cp * sp - sp * sp * sp);
  }
  // l >= 4 用通用式（实部）
  const P = assocLegendre(l, Math.abs(m), ct);
  const n = N * P;
  if (m === 0) return n;
  if (m > 0) return Math.SQRT2 * n * Math.cos(m * phi);
  return Math.SQRT2 * n * Math.sin(Math.abs(m) * phi);
}

/* ---------------------------------------------------------- 径向波函数 R_nl */
/** 拉盖尔多项式 L_k^α(x) */
function laguerre(k, alpha, x) {
  if (k === 0) return 1;
  let L0 = 1;
  let L1 = 1 + alpha - x;
  for (let i = 2; i <= k; i++) {
    const L2 = ((2 * i - 1 + alpha - x) * L1 - (i - 1 + alpha) * L0) / i;
    L0 = L1;
    L1 = L2;
  }
  return L1;
}

export function radial(n, l, Zeff, r) {
  const rho = (2 * Zeff * r) / n;
  const k = n - l - 1;
  const alpha = 2 * l + 1;
  const norm = Math.sqrt(
    Math.pow((2 * Zeff) / n, 3) * (fact(k) / (2 * n * fact(n + l)))
  );
  return norm * Math.exp(-rho / 2) * Math.pow(rho, l) * laguerre(k, alpha, rho);
}

/** 完整波函数 ψ */
export function psi(n, l, m, Zeff, x, y, z) {
  const r = Math.hypot(x, y, z);
  if (r < 1e-9) return n === 1 && l === 0 ? radial(n, l, Zeff, 0) : 0;
  const theta = Math.acos(Math.max(-1, Math.min(1, z / r)));
  const phi = Math.atan2(y, x);
  return radial(n, l, Zeff, r) * realY(l, m, theta, phi);
}

/* -------------------------------------------------- Slater 屏蔽常数 → Z_eff */
/**
 * Slater 规则（按 (1s)(2s,2p)(3s,3p)(3d)(4s,4p)(4d)(4f)(5s,5p)... 分组）
 * 同组内屏蔽 0.35（1s 为 0.30），紧邻左组 0.85，更左 1.00。
 * 供可视化用的教学级近似，保证壳层大小差异明显且符合周期趋势。
 *
 * @param {Array} config  [[n,l,count],...]
 */
export function zeffFromConfig(config, n, l) {
  const grp = (nn, ll) => (ll <= 1 ? nn * 10 : nn * 10 + ll);
  const me = grp(n, l);
  const total = config.reduce((s, [, , c]) => s + c, 0);
  let S = 0;
  for (const [nn, ll, c] of config) {
    if (c <= 0) continue;
    const g = grp(nn, ll);
    if (g === me) {
      // 同组：1s 自身屏蔽 0.30，其余 0.35；扣除自己这个电子
      S += (c - 1) * (nn === 1 ? 0.30 : 0.35);
    } else if (g < me) {
      if (me === 10) continue; // 1s 没有更内的组
      const isPrevSP = ll <= 1 && g === grp(n - 1, 0);
      const isPrevD = ll === 2 && l <= 1 && g === grp(n - 1, 2);
      // 对 s/p：紧邻的 (n-1)s/p 与 (n-1)d 记 0.85；更内层 1.00
      // 对 d/f：紧邻内层记 1.00
      S += c * ((isPrevSP || isPrevD) ? 0.85 : 1.00);
    }
    // 外层电子不屏蔽内层，忽略
  }
  return Math.max(0.6, total - S);
}

/** 轨道标签 */
export function orbitalLabel(n, l, m) {
  const L = 'spdf'[l];
  if (l === 0) return `${n}s`;
  const sub = { 0: 'z', 1: 'x', '-1': 'y', 2: 'x²-y²', '-2': 'xy', 3: 'x(x²-3y²)', '-3': 'y(3x²-y²)' }[m];
  if (l === 1) return `${n}p${sub}`;
  if (l === 2) return `${n}d${sub}`;
  return `${n}f${sub}`;
}

/** 某亚层在原子内的填充顺序：m 的填充顺序（洪特规则：先单占） */
export function fillOrder(l, count) {
  const ms = l === 0 ? [0]
    : l === 1 ? [1, 0, -1]
    : l === 2 ? [2, 1, 0, -1, -2]
    : [3, 2, 1, 0, -1, -2, -3];
  const out = [];
  let left = count;
  // 先每个轨道单占，再配对
  while (left > 0) {
    for (const m of ms) {
      if (left <= 0) break;
      out.push(m);
      left--;
    }
  }
  return out;
}

/**
 * 采样一个轨道的电子云点云（拒绝采样）
 * @returns {{pos: Float32Array, sign: Int8Array, n: number}}
 */
export function sampleOrbital(n, l, m, Zeff, count, maxR) {
  // 先估计 ψ² 的最大值，用于拒绝采样
  let pmax = 0;
  const NR = 60, NT = 30;
  const rGuess = (n * n) / Zeff;
  for (let i = 1; i <= NR; i++) {
    const r = (i / NR) * rGuess * 3.2;
    for (let j = 0; j <= NT; j++) {
      const th = (j / NT) * Math.PI;
      const v = radial(n, l, Zeff, r) * realY(l, m, th, 0.3);
      pmax = Math.max(pmax, v * v);
    }
  }
  // 径向体积元 r² 会放大远端，补偿
  const rmax = maxR || rGuess * 3.6;
  let gmax = 0;
  for (let i = 1; i <= 80; i++) {
    const r = (i / 80) * rmax;
    for (let j = 0; j <= 24; j++) {
      const th = (j / 24) * Math.PI;
      const v = radial(n, l, Zeff, r) * realY(l, m, th, 0.3);
      gmax = Math.max(gmax, v * v * r * r);
    }
  }
  gmax *= 1.15;

  const pos = new Float32Array(count * 3);
  const sign = new Int8Array(count);
  let got = 0;
  let guard = 0;
  const maxTry = count * 400;
  while (got < count && guard < maxTry) {
    guard++;
    const x = (Math.random() * 2 - 1) * rmax;
    const y = (Math.random() * 2 - 1) * rmax;
    const z = (Math.random() * 2 - 1) * rmax;
    const r = Math.hypot(x, y, z);
    if (r > rmax) continue;
    const th = Math.acos(z / r);
    const ph = Math.atan2(y, x);
    const v = radial(n, l, Zeff, r) * realY(l, m, th, ph);
    const p = v * v * r * r;
    if (Math.random() * gmax <= p) {
      pos[got * 3] = x;
      pos[got * 3 + 1] = y;
      pos[got * 3 + 2] = z;
      sign[got] = v >= 0 ? 1 : -1;
      got++;
    }
  }
  return { pos, sign, n: got };
}

/** 径向分布函数 P(r) = r²|R|²，用于画径向分布曲线 */
export function radialDistribution(n, l, Zeff, samples = 120) {
  const rmax = ((n * n) / Zeff) * 4.5;
  const out = [];
  let max = 0;
  for (let i = 1; i <= samples; i++) {
    const r = (i / samples) * rmax;
    const R = radial(n, l, Zeff, r);
    const p = r * r * R * R;
    out.push([r, p]);
    if (p > max) max = p;
  }
  return { points: out, max, rmax };
}

/** 轨道的最概然半径（径向分布峰值位置） */
export function mostProbableR(n, l, Zeff) {
  const { points, max } = radialDistribution(n, l, Zeff, 400);
  for (const [r, p] of points) if (p >= max * 0.9999) return r;
  return 1;
}
