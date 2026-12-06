// M9 三体数值积分审计：质心守恒、能量稳定性、初值可复现、收敛性
// 用法：node scripts/verify-threebody.mjs
import {
  initialState, rk4Step, totalEnergy, centerOfMass, adaptiveStep, minPairDistance,
} from '../src/physics/threeBody.js';

const m = [1.5, 1.0, 0.8];
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
};

console.log('\n=== K. 三体数值积分（M9 混沌模式） ===');

// K1 初值确定性 + 质心归零
{
  const a = initialState(m, 1.2, 20261206);
  const b = initialState(m, 1.2, 20261206);
  const same = a.every((v, i) => v === b[i]);
  const cm = centerOfMass(a, m);
  ok('初值由种子确定性生成', same);
  ok('初始质心位置与速度均归零',
    Math.hypot(cm.x, cm.y) < 1e-10 && cm.v < 1e-10,
    `|r_cm|=${Math.hypot(cm.x, cm.y).toExponential(1)}, |v_cm|=${cm.v.toExponential(1)}`);
  const c = initialState(m, 1.2, 7);
  ok('不同种子给出不同初值', c.some((v, i) => Math.abs(v - a[i]) > 1e-6));
}

// K2 多组初值模拟 6 年：质心守恒、能量漂移、无NaN/逃逸
const seeds = [20261206, 1, 7, 42, 99];
let worstDrift = 0, worstCmv = 0;
for (const seed of seeds) {
  let y = initialState(m, 1.2, seed);
  const E0 = totalEnergy(y, m);
  let t = 0;
  while (t < 6) {
    const h = Math.min(adaptiveStep(y, m), 6 - t);
    y = rk4Step(y, m, h);
    t += h;
  }
  const E = totalEnergy(y, m);
  const drift = Math.abs((E - E0) / E0);
  const cm = centerOfMass(y, m);
  worstDrift = Math.max(worstDrift, drift);
  worstCmv = Math.max(worstCmv, cm.v);
  const finite = y.every(Number.isFinite);
  const rmax = Math.max(...[0, 1, 2].map((i) => Math.hypot(y[i * 2], y[i * 2 + 1])));
  ok(`seed=${seed} 6 年积分稳定`, finite && drift < 1e-4 && cm.v < 1e-10 && rmax < 40,
    `漂移 ${drift.toExponential(1)}, |v_cm| ${cm.v.toExponential(1)}, rmax ${rmax.toFixed(1)} au`);
}
ok('全部初值的最大能量漂移 < 1e-4', worstDrift < 1e-4, `worst=${worstDrift.toExponential(2)}`);
ok('全部初值的质心速度保持 < 1e-10 au/年', worstCmv < 1e-10, `worst=${worstCmv.toExponential(1)}`);

// K3 步长自适应：近距时步长必须显著缩小
{
  const y = initialState(m, 1.2, 20261206);
  const hFar = adaptiveStep(y, m);
  const close = y.slice();
  close[0] = 0; close[1] = 0;
  close[2] = 0.05; close[3] = 0; // ①②相距 0.05 au
  const hNear = adaptiveStep(close, m);
  ok('密近相遇时步长自动缩小', hNear < hFar / 10, `h_far=${hFar.toFixed(4)}, h_near=${hNear.toExponential(1)}`);
  ok('最近距离计算正确', Math.abs(minPairDistance(close) - 0.05) < 1e-9);
}

console.log(`\n三体审计：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
