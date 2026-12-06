// 开普勒轨道近似算法
// ---------------------------------------------------------------------------
// 严格按 JPL "Approximate Positions of the Planets" 的公式实现：
//   https://ssd.jpl.nasa.gov/planets/approx_pos.html
// 适用区间：Table 1 根数 → 1800 AD – 2050 AD（教学足够；更高精度用 Horizons 星历）
//
// 步骤（原文）：
//   1. T = (JD - 2451545.0) / 36525，六个根数各取 a = a0 + aDot·T
//   2. ω = ϖ - Ω；M = L - ϖ（+ Table 2b 修正项，Table 1 不需要）
//   3. M 归一到 [-180°, 180°]，解开普勒方程 M = E - e*·sin E（e* = 180/π·e）
//   4. 轨道面内坐标 x' = a(cos E - e)，y' = a√(1-e²)·sin E
//   5. 旋转到 J2000 黄道坐标：r_ecl = Rz(-Ω)·Rx(-I)·Rz(-ω)·r'
// ---------------------------------------------------------------------------

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

/** 儒略日（UTC 近似，忽略闰秒；教学足够） */
export function julianDate(date) {
  return date.getTime() / 86400000 + 2440587.5;
}

/** T = 距 J2000.0 的儒略世纪数 */
export function centuriesFromJ2000(jd) {
  return (jd - 2451545.0) / 36525;
}

/** 某时刻的六个轨道根数 */
export function elementsAt(planet, T) {
  const e = planet.el;
  return {
    a: e.a + e.aDot * T,
    e: e.e + e.eDot * T,
    I: e.I + e.IDot * T,
    L: e.L + e.LDot * T,
    longPeri: e.longPeri + e.longPeriDot * T,
    longNode: e.longNode + e.longNodeDot * T,
  };
}

/** 把角度归一到 [-180, 180) */
export function wrap180(deg) {
  return ((((deg + 180) % 360) + 360) % 360) - 180;
}

/**
 * 解开普勒方程 M = E - e*·sin E（M、E 为度，e* = 180/π·e）
 * 用 JPL 给出的牛顿迭代格式，容差 1e-9 度（远严于官方建议的 1e-6）
 */
export function solveKepler(Mdeg, e) {
  const eStar = e * RAD;
  let E = Mdeg + eStar * Math.sin(Mdeg * DEG);
  for (let i = 0; i < 100; i++) {
    const dM = Mdeg - (E - eStar * Math.sin(E * DEG));
    const dE = dM / (1 - e * Math.cos(E * DEG));
    E += dE;
    if (Math.abs(dE) < 1e-9) return E;
  }
  return E;
}

/**
 * 行星在给定儒略日的日心黄道坐标（J2000 平黄道与春分点）
 * 返回 { x, y, z, r }（单位 au）以及中间量，供教学面板展示
 */
export function heliocentricEcliptic(planet, jd) {
  const T = centuriesFromJ2000(jd);
  const el = elementsAt(planet, T);
  const omega = el.longPeri - el.longNode;      // 近日点幅角 ω
  const M = wrap180(el.L - el.longPeri);        // 平近点角
  const E = solveKepler(M, el.e);               // 偏近点角

  const xp = el.a * (Math.cos(E * DEG) - el.e);
  const yp = el.a * Math.sqrt(1 - el.e * el.e) * Math.sin(E * DEG);

  const cw = Math.cos(omega * DEG), sw = Math.sin(omega * DEG);
  const cO = Math.cos(el.longNode * DEG), sO = Math.sin(el.longNode * DEG);
  const cI = Math.cos(el.I * DEG), sI = Math.sin(el.I * DEG);

  const x = (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp;
  const y = (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp;
  const z = sw * sI * xp + cw * sI * yp;

  return {
    x, y, z,
    r: Math.hypot(x, y, z),
    a: el.a, e: el.e, I: el.I,
    M, E, omega,
    longPeri: el.longPeri,
    longNode: el.longNode,
    T,
  };
}

/** 黄道坐标 → 赤道坐标（ICRF/J2000），ε = 23.43928° */
export function eclipticToEquatorial({ x, y, z }, epsDeg = 23.43928) {
  const ce = Math.cos(epsDeg * DEG), se = Math.sin(epsDeg * DEG);
  return { x, y: ce * y - se * z, z: se * y + ce * z };
}

/** 圆轨道速度 v = √(GM/r) [m/s] */
export function circularSpeed(gm, r) {
  return Math.sqrt(gm / r);
}

/** 逃逸速度 v = √(2GM/r) [m/s] */
export function escapeSpeed(gm, r) {
  return Math.sqrt((2 * gm) / r);
}

/** 开普勒第三定律：周期 T = 2π√(a³/GM) [s] */
export function periodFromA(a, gm) {
  return 2 * Math.PI * Math.sqrt((a * a * a) / gm);
}

/** 椭圆轨道上距中心 r 处的速度（活力公式）v = √(GM(2/r - 1/a)) [m/s] */
export function visViva(gm, r, a) {
  return Math.sqrt(gm * (2 / r - 1 / a));
}
