// 太阳系数据审计
// ---------------------------------------------------------------------------
// 沿用化学平台的规矩：数据改动必须过审计，审计区分「通过 / 警告 / 错误」。
// 这里审的是「我们用的公式 + NASA/JPL 的数据」是否自洽，以及是否复现高中课本的数值。
//
//   node scripts/verify-orbits.mjs
//
// 判定口径（偏差 = |算 - 文献| / 文献）：
//   ≤ tol 通过；tol ~ 2×tol 警告；> 2×tol 错误
// ---------------------------------------------------------------------------

import { CONST, SUN, PLANETS, DWARF_PLANETS, MOON } from '../data/solar-system.js';
import {
  DEG, julianDate, centuriesFromJ2000, elementsAt, heliocentricEcliptic,
  circularSpeed, escapeSpeed, periodFromA,
} from '../src/physics/kepler.js';

let pass = 0, warn = 0, err = 0;
const warns = [];
const errs = [];

function check(name, got, ref, tol, note = '') {
  const dev = Math.abs(got - ref) / Math.abs(ref);
  const pct = (dev * 100).toFixed(2) + '%';
  let tag;
  if (dev <= tol) { tag = '通过'; pass++; }
  else if (dev <= 2 * tol) { tag = '警告'; warn++; warns.push(`${name}  算 ${fmt(got)} / 文献 ${fmt(ref)}  偏差 ${pct}  ${note}`); }
  else { tag = '错误'; err++; errs.push(`${name}  算 ${fmt(got)} / 文献 ${fmt(ref)}  偏差 ${pct}  ${note}`); }
  return { name, got, ref, dev, tag };
}
function fmt(v) {
  if (!isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a >= 1e6) return v.toExponential(4);
  if (a >= 100) return v.toFixed(2);
  return v.toFixed(4);
}
function section(t) { console.log(`\n=== ${t} ===`); }

// ---------------------------------------------------------------------------
section('A. 根数合法性（1800–2050 全区间抽样）');
{
  const T0 = centuriesFromJ2000(julianDate(new Date('1800-01-01T00:00:00Z')));
  const T1 = centuriesFromJ2000(julianDate(new Date('2050-01-01T00:00:00Z')));
  let bad = 0;
  for (const p of PLANETS) {
    for (let i = 0; i <= 10; i++) {
      const T = T0 + ((T1 - T0) * i) / 10;
      const e = elementsAt(p, T);
      if (!(e.a > 0) || !(e.e >= 0 && e.e < 1) || !isFinite(e.I) || !isFinite(e.L)) {
        bad++;
        errs.push(`${p.cn} T=${T.toFixed(3)} 根数越界 a=${e.a} e=${e.e}`);
      }
    }
  }
  if (bad === 0) { console.log(`  ✓ 8 颗行星 × 11 个时刻，a>0 且 0≤e<1`); pass++; }
  else { err += bad; }
}

// ---------------------------------------------------------------------------
section('B. 开普勒第三定律  T = 2π√(a³/GM☉)  对比 [NASA] 周期');
for (const p of PLANETS) {
  const a = p.el.a * CONST.AU;
  const T = periodFromA(a, SUN.gm) / CONST.DAY;
  const r = check(`${p.cn} 周期`, T, p.nasa.periodD, 0.01);
  console.log(`  ${r.tag === '通过' ? '✓' : r.tag === '警告' ? '!' : '✗'} ${p.cn}  ${T.toFixed(2)} d  (NASA ${p.nasa.periodD} d)  偏差 ${(r.dev * 100).toFixed(2)}%`);
}

// ---------------------------------------------------------------------------
section('C. 平黄经变率自洽  T = 360/LDot  对比 [NASA] 周期');
for (const p of PLANETS) {
  const T = (360 / p.el.LDot) * 36525; // 世纪 → 天
  const r = check(`${p.cn} LDot`, T, p.nasa.periodD, 0.01);
  console.log(`  ${r.tag === '通过' ? '✓' : r.tag === '警告' ? '!' : '✗'} ${p.cn}  ${T.toFixed(2)} d  偏差 ${(r.dev * 100).toFixed(2)}%`);
}

// ---------------------------------------------------------------------------
section('D. 近日点 / 远日点  a(1∓e)  对比 [NASA]');
for (const p of PLANETS) {
  const q = p.el.a * (1 - p.el.e) * CONST.AU;
  const Q = p.el.a * (1 + p.el.e) * CONST.AU;
  const r1 = check(`${p.cn} 近日点`, q, p.nasa.perihelion, 0.015);
  const r2 = check(`${p.cn} 远日点`, Q, p.nasa.aphelion, 0.015);
  console.log(`  ${r1.tag === '通过' && r2.tag === '通过' ? '✓' : '!'} ${p.cn}  ${(q / 1e9).toFixed(1)} / ${(Q / 1e9).toFixed(1)} ×10⁹ m  (NASA ${p.nasa.perihelion / 1e9} / ${p.nasa.aphelion / 1e9})  偏差 ${(r1.dev * 100).toFixed(2)}% / ${(r2.dev * 100).toFixed(2)}%`);
}

// ---------------------------------------------------------------------------
section('E. 圆轨道速度  v = √(GM☉/a)  对比 [NASA] 平均轨道速度');
for (const p of PLANETS) {
  const v = circularSpeed(SUN.gm, p.el.a * CONST.AU);
  const r = check(`${p.cn} 轨道速度`, v, p.nasa.velocity, 0.03);
  console.log(`  ${r.tag === '通过' ? '✓' : r.tag === '警告' ? '!' : '✗'} ${p.cn}  ${(v / 1e3).toFixed(2)} km/s  (NASA ${p.nasa.velocity / 1e3})  偏差 ${(r.dev * 100).toFixed(2)}%`);
}

// ---------------------------------------------------------------------------
section('F. 表面重力  g = GM/R² − ω²R  对比 [NASA]');
// 说明：NASA 的 Gravity 对快速自转的气态行星是「有效重力」（含自转离心项），
// 所以这里必须减 ω²R，否则木星/土星会假报错。纯引力项同时打印，供教学对照。
const allBodies = [...PLANETS, ...DWARF_PLANETS, MOON, { ...SUN, id: 'sun', cn: '太阳' }];
// 半径优先用体积平均半径，没有就用赤道直径的一半
const bodyRadius = (b) => b.radiusMean ?? b.radius ?? b.diameterEq / 2;
const bodyGm = (b) => b.gm ?? CONST.G * b.mass;
for (const b of allBodies) {
  const R = bodyRadius(b);
  const gm = bodyGm(b);
  const gPure = gm / (R * R);
  const omega = b.rotationPeriodH ? (2 * Math.PI) / (Math.abs(b.rotationPeriodH) * 3600) : 0;
  const gEff = gPure - omega * omega * R;
  const r = check(`${b.cn} 表面重力`, gEff, b.gravity, 0.03, '(含自转离心项)');
  console.log(`  ${r.tag === '通过' ? '✓' : r.tag === '警告' ? '!' : '✗'} ${b.cn}  引力项 ${gPure.toFixed(3)}  有效 ${gEff.toFixed(3)} m/s²  (NASA ${b.gravity})  偏差 ${(r.dev * 100).toFixed(2)}%`);
}

// ---------------------------------------------------------------------------
section('G. 逃逸速度  v = √(2GM/R)  对比 [NASA]');
for (const b of allBodies) {
  const R = bodyRadius(b);
  const gm = bodyGm(b);
  const v = escapeSpeed(gm, R);
  const r = check(`${b.cn} 逃逸速度`, v, b.escapeVelocity, 0.03);
  console.log(`  ${r.tag === '通过' ? '✓' : r.tag === '警告' ? '!' : '✗'} ${b.cn}  ${(v / 1e3).toFixed(2)} km/s  (NASA ${b.escapeVelocity / 1e3})  偏差 ${(r.dev * 100).toFixed(2)}%`);
}

// ---------------------------------------------------------------------------
section('H. 月球轨道（开普勒第三定律，用地月总质量）');
{
  const gmEM = CONST.G * (5.9722e24 + MOON.mass);
  const T = periodFromA(MOON.a, gmEM) / CONST.DAY;
  const v = circularSpeed(gmEM, MOON.a);
  const r1 = check('月球周期', T, MOON.periodD, 0.01);
  const r2 = check('月球轨道速度', v, MOON.nasa.velocity, 0.03, '(NASA 只给 1.0 km/s)');
  console.log(`  ${r1.tag === '通过' ? '✓' : '!'} 周期 ${T.toFixed(3)} d  (常用值 ${MOON.periodD} d)  偏差 ${(r1.dev * 100).toFixed(2)}%`);
  console.log(`  ${r2.tag === '通过' ? '✓' : '!'} 速度 ${(v / 1e3).toFixed(3)} km/s  (NASA ${MOON.nasa.velocity / 1e3})  偏差 ${(r2.dev * 100).toFixed(2)}%`);
}

// ---------------------------------------------------------------------------
section('I. 高中课本数值基线（必须复现）');
{
  const R_E = 6371e3, gmE = 3.9860e14;
  const v1 = circularSpeed(gmE, R_E);
  const v2 = escapeSpeed(gmE, R_E);
  const vEscSunAtEarth = escapeSpeed(SUN.gm, CONST.AU);
  const vEarth = circularSpeed(SUN.gm, CONST.AU);
  const v3 = Math.sqrt(v2 * v2 + (vEscSunAtEarth - vEarth) ** 2);
  const Tsync = 86164.0905; // 恒星日 [s]
  const rsync = Math.cbrt((gmE * Tsync * Tsync) / (4 * Math.PI * Math.PI));
  const hsync = rsync - R_E;

  const rows = [
    ['第一宇宙速度 v₁ = √(GM/R)', v1 / 1e3, 7.9, 0.02],
    ['第二宇宙速度 v₂ = √2·v₁', v2 / 1e3, 11.2, 0.02],
    ['第三宇宙速度 v₃', v3 / 1e3, 16.7, 0.02],
    ['同步卫星轨道高度 h', hsync / 1e3, 35790, 0.01],
    ['同步卫星轨道半径 r', rsync / 1e3, 42164, 0.01],
  ];
  for (const [name, got, ref, tol] of rows) {
    const r = check(name, got, ref, tol);
    console.log(`  ${r.tag === '通过' ? '✓' : r.tag === '警告' ? '!' : '✗'} ${name} = ${got.toFixed(3)} km  (课本 ${ref})  偏差 ${(r.dev * 100).toFixed(2)}%`);
  }
}

// ---------------------------------------------------------------------------
section('J. 仿真引擎自检（JPL 近似算法）');
{
  // 1) 开普勒方程残差：M - (E - e*·sinE) 应 ≈ 0
  let maxRes = 0;
  for (const p of PLANETS) {
    for (let k = 0; k < 360; k += 15) {
      const jd = 2451545.0 + k;
      const s = heliocentricEcliptic(p, jd);
      const eStar = s.e * 180 / Math.PI;
      const res = Math.abs(s.M - (s.E - eStar * Math.sin(s.E * DEG)));
      if (res > maxRes) maxRes = res;
    }
  }
  if (maxRes < 1e-6) { console.log(`  ✓ 开普勒方程残差最大 ${maxRes.toExponential(2)}°（< 1e-6°）`); pass++; }
  else { err++; errs.push(`开普勒方程残差过大 ${maxRes}`); }

  // 2) 日心距应落在 [a(1-e), a(1+e)]
  let viol = 0;
  for (const p of PLANETS) {
    for (let k = 0; k < 720; k += 20) {
      const s = heliocentricEcliptic(p, 2451545.0 + k);
      if (s.r < s.a * (1 - s.e) * 0.9999 || s.r > s.a * (1 + s.e) * 1.0001) viol++;
    }
  }
  if (viol === 0) { console.log('  ✓ 8 颗行星 × 36 个时刻，日心距全部落在 a(1∓e) 内'); pass++; }
  else { err++; errs.push(`日心距越界 ${viol} 处`); }

  // 3) 地球在 J2000 附近应接近 1 au、速度接近 29.8 km/s
  const sE = heliocentricEcliptic(PLANETS.find((p) => p.id === 'earth'), 2451545.0);
  const okR = Math.abs(sE.r - 0.9833) < 0.001; // J2000 时地球在近日点附近
  console.log(`  ${okR ? '✓' : '!'} 地球 J2000 日心距 r = ${sE.r.toFixed(5)} au（近日点 0.9833 au 附近）`);
  if (okR) pass++; else warn++;
}

// ---------------------------------------------------------------------------
console.log('\n================ 审计汇总 ================');
console.log(`通过 ${pass} / 警告 ${warn} / 错误 ${err}`);
if (warns.length) { console.log('\n警告明细：'); warns.forEach((w) => console.log('  ! ' + w)); }
if (errs.length) { console.log('\n错误明细：'); errs.forEach((e) => console.log('  ✗ ' + e)); }
process.exit(err > 0 ? 1 : 0);
