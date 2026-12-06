// 验证波函数：归一化、节点数、Z_eff 趋势
import { radial, realY, psi, zeffFromConfig, sampleOrbital, mostProbableR, radialDistribution } from '../src/orbital.js';
import { ELEMENTS, BY_Z } from '../src/elements.js';

let fail = 0;
const ok = (c, msg) => { if (!c) { fail++; console.log('  ✗', msg); } };

// 1) 径向波函数数值归一化：∫ r²|R|² dr = 1
console.log('=== 径向归一化 ∫r²|R|²dr = 1 ===');
for (const [n, l] of [[1, 0], [2, 0], [2, 1], [3, 0], [3, 1], [3, 2], [4, 0], [4, 3]]) {
  const Z = 1;
  const N = 40000, rmax = n * n * 6;
  let sum = 0;
  for (let i = 1; i <= N; i++) {
    const r = (i - 0.5) / N * rmax;
    const R = radial(n, l, Z, r);
    sum += r * r * R * R * (rmax / N);
  }
  const err = Math.abs(sum - 1);
  console.log(`  ${n}${'spdf'[l]}  积分=${sum.toFixed(5)}  误差=${err.toExponential(2)}`);
  ok(err < 0.02, `${n}${'spdf'[l]} 未归一化`);
}

// 2) 径向节点数 = n - l - 1
console.log('\n=== 径向节点数 = n-l-1 ===');
for (const [n, l] of [[1, 0], [2, 0], [2, 1], [3, 0], [3, 1], [3, 2], [4, 0], [4, 1], [4, 2], [4, 3]]) {
  // 统计符号变化次数。用 sign 数组避免采样点恰好落在节点上（此时 R=0，prev*cur<0 判不到）
  const rmax = n * n * 12;
  const NS = 400000;
  const signs = [];
  for (let i = 1; i <= NS; i++) {
    const r = (i / NS) * rmax;
    const v = radial(n, l, 1, r);
    if (v !== 0) signs.push(Math.sign(v));
  }
  let nodes = 0;
  for (let i = 1; i < signs.length; i++) if (signs[i] !== signs[i - 1]) nodes++;
  const want = n - l - 1;
  console.log(`  ${n}${'spdf'[l]}  节点=${nodes}  期望=${want}  ${nodes === want ? '✓' : '✗'}`);
  ok(nodes === want, `${n}${'spdf'[l]} 节点数错`);
}

// 3) 球谐函数角度归一化（数值积分 ∫|Y|² sinθ dθ dφ = 1）
console.log('\n=== 球谐归一化 ∫|Y|²dΩ = 1 ===');
for (const [l, m] of [[0, 0], [1, 0], [1, 1], [1, -1], [2, 0], [2, 1], [2, 2], [2, -2], [3, 0], [3, 3]]) {
  const NT = 400, NP = 800;
  let sum = 0;
  for (let i = 0; i < NT; i++) {
    const th = (i + 0.5) / NT * Math.PI;
    for (let j = 0; j < NP; j++) {
      const ph = (j + 0.5) / NP * 2 * Math.PI;
      const v = realY(l, m, th, ph);
      sum += v * v * Math.sin(th);
    }
  }
  sum *= (Math.PI / NT) * (2 * Math.PI / NP);
  const err = Math.abs(sum - 1);
  console.log(`  ${'spdf'[l]} m=${String(m).padStart(2)}  积分=${sum.toFixed(5)}  ${err < 0.01 ? '✓' : '✗'}`);
  ok(err < 0.01, `${l},${m} 未归一化`);
}

// 4) 正交性抽查：1s 与 2s、2p_z 与 2p_x
console.log('\n=== 正交性抽查 ===');
{
  const N = 30000, rmax = 30;
  let s = 0;
  for (let i = 1; i <= N; i++) {
    const r = (i - 0.5) / N * rmax;
    s += r * r * radial(1, 0, 1, r) * radial(2, 0, 1, r) * (rmax / N);
  }
  console.log(`  <1s|2s> = ${s.toExponential(2)}  ${Math.abs(s) < 0.01 ? '✓' : '✗'}`);
  ok(Math.abs(s) < 0.01, '1s/2s 不正交');
}

// 5) Z_eff 趋势检查
console.log('\n=== Z_eff（Slater）与最概然半径 ===');
for (const [z, n, l] of [[1, 1, 0], [6, 1, 0], [6, 2, 0], [6, 2, 1], [8, 2, 1], [11, 3, 0], [17, 3, 1], [26, 3, 2], [26, 4, 0], [79, 6, 0]]) {
  const e = BY_Z[z];
  const ze = zeffFromConfig(e.config, n, l);
  const r = mostProbableR(n, l, ze);
  console.log(`  ${e.sym.padEnd(3)} ${n}${'spdf'[l]}  Z_eff=${ze.toFixed(2).padStart(6)}  最概然半径=${(r * 0.529).toFixed(2)} Å`);
  ok(ze > 0 && ze <= z, `${e.sym} Z_eff 异常`);
  // Slater 屏蔽后 Z_eff 不应超过核电荷（对多电子原子必须严格小于）
  if (z > 1) ok(ze < z, `${e.sym} 多电子原子 Z_eff 应小于 Z`);
}
// 同周期 Z_eff 应递增
{
  const p2 = [3, 4, 5, 6, 7, 8, 9, 10].map((z) => zeffFromConfig(BY_Z[z].config, 2, 1));
  console.log('  第2周期 2p 的 Z_eff:', p2.map((v) => v.toFixed(2)).join(' → '));
  for (let i = 1; i < p2.length; i++) ok(p2[i] > p2[i - 1], `第2周期 Z_eff 未递增 @${i}`);
}

// 6) 采样测试：碳 2p_z
console.log('\n=== 电子云采样 ===');
for (const [sym, n, l, m] of [['H', 1, 0, 0], ['C', 2, 0, 0], ['C', 2, 1, 0], ['O', 2, 1, 1], ['Fe', 3, 2, 0]]) {
  const e = BY_SYM(sym);
  const ze = zeffFromConfig(e.config, n, l);
  const t0 = Date.now();
  const s = sampleOrbital(n, l, m, ze, 20000);
  const ms = Date.now() - t0;
  // 统计：沿 z 轴的分布（p_z 应集中在两极）
  let zsum = 0, rsum = 0;
  for (let i = 0; i < s.n; i++) { zsum += Math.abs(s.pos[i * 3 + 2]); rsum += Math.hypot(s.pos[i*3], s.pos[i*3+1], s.pos[i*3+2]); }
  console.log(`  ${sym} ${n}${'spdf'[l]}  采样 ${s.n}/20000  ${ms}ms  <|z|>=${(zsum / s.n).toFixed(3)}  <r>=${(rsum / s.n).toFixed(3)} a₀`);
  ok(s.n === 20000, `${sym} 采样不足`);
  // 采样点应在合理范围内
  const rmaxExpected = (n * n / ze) * 4;
  ok(rsum / s.n < rmaxExpected, `${sym} 采样半径异常大`);
}
function BY_SYM(s) { return ELEMENTS.find((e) => e.sym === s); }

console.log('\n失败项:', fail);
process.exit(fail ? 1 : 0);
