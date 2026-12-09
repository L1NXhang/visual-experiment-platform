// M6 双星共享数值核心的 Node 确定性夹具。
// 运行：node scripts/test-binary-orbit.mjs
// 不需要浏览器、DOM、THREE、requestAnimationFrame 或任何动画等待。

import assert from 'node:assert/strict';
import {
  computeBinaryOrbit,
  validateBinaryParams,
  assertValidBinaryParams,
  BINARY_ERROR_CODES,
  BINARY_PARAM_SPECS,
  BINARY_PHYSICAL_CONSTANTS,
} from '../sources/astro-lab/src/physics/binaryOrbit.js';
import m6 from '../sources/astro-lab/src/models/m6.js';

const C = BINARY_ERROR_CODES;
const base = Object.freeze({ m1: 1.5, m2: 1.0, distance: 1.2 });
const closeTo = (actual, expected, tolerance, message) => {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message ?? '数值不相等'}: actual=${actual}, expected=${expected}, `
      + `|Δ|=${Math.abs(actual - expected)}, tolerance=${tolerance}`,
  );
};
const relativeClose = (actual, expected, relTol, message) => {
  closeTo(actual, expected, Math.abs(expected) * relTol, message);
};

let assertions = 0;
const check = (name, fn) => {
  fn();
  assertions++;
  console.log(`  ✓ ${name}`);
};

function expectError(fn, code, field = undefined) {
  assert.throws(fn, (error) => {
    assert.equal(error.name, 'BinaryParameterError');
    assert.equal(error.code, code);
    if (field !== undefined) assert.equal(error.field, field);
    assert.equal(typeof error.message, 'string');
    assert.ok(error.message.length > 0);
    assert.ok(Array.isArray(error.errors) && error.errors.length > 0);
    return true;
  });
}

console.log('\n=== M6 双星 · 共享数值核心 Node 夹具 ===');

// 1. SDD §8.2 标准确定性夹具。
let orbit;
check('同步立即调用，无需等待动画', () => {
  orbit = computeBinaryOrbit(base);
  assert.equal(orbit.provenance, 'client_simulation');
});

check('m1=1.5, m2=1.0, d=1.2 au → r1=0.48 au, r2=0.72 au（1e-9）', () => {
  closeTo(orbit.radius1, 0.48, 1e-9, 'r1');
  closeTo(orbit.radius2, 0.72, 1e-9, 'r2');
  closeTo(orbit.radius1Au, 0.48, 1e-9, 'r1Au alias');
  closeTo(orbit.radius2Au, 0.72, 1e-9, 'r2Au alias');
  closeTo(orbit.radius1 + orbit.radius2, 1.2, 1e-12, 'r1+r2=d');
});

check('米制半径与 au 输出及 IAU AU 定义一致', () => {
  const { AU } = BINARY_PHYSICAL_CONSTANTS;
  relativeClose(orbit.radius1M, 0.48 * AU, 1e-12, 'r1 m');
  relativeClose(orbit.radius2M, 0.72 * AU, 1e-12, 'r2 m');
});

// 独立按题面公式复算，而不是拿模块自己的 period 推 angularVelocity 后自证。
const G = 6.67430e-11;
const AU = 1.495978707e11;
const GM_SUN = 1.32712e20;
const MSUN = GM_SUN / G;
const distanceM = 1.2 * AU;
const totalMassKg = 2.5 * MSUN;
const expectedOmega = Math.sqrt((G * totalMassKg) / distanceM ** 3);
const expectedPeriod = (2 * Math.PI) / expectedOmega;

check('period(s) 与开普勒第三定律公式一致，且不是动画画面周期', () => {
  relativeClose(orbit.angularVelocity, expectedOmega, 1e-12, 'ω');
  relativeClose(orbit.period, expectedPeriod, 1e-12, 'T');
  // 2.5 M☉、d=1.2 au 时 T≈0.831 年；动画绘制另行使用 1.2–20 秒画面周期。
  assert.ok(orbit.period > 0.8 * 365.25 * 86400, '真实物理周期数量级应约为 0.83 地球年');
  assert.ok(orbit.period < 0.9 * 365.25 * 86400, '真实物理周期不能被画面秒数替代');
  closeTo(orbit.period * orbit.angularVelocity, 2 * Math.PI, 1e-12, 'Tω=2π');
});

check('radiusRatio、totalMass 与来源字段正确', () => {
  closeTo(orbit.radiusRatio, 2 / 3, 1e-12, 'r1/r2=m2/m1');
  closeTo(1 / orbit.radiusRatio, 1.5, 1e-12, 'r2/r1=m1/m2');
  assert.equal(orbit.totalMass, 2.5);
  relativeClose(orbit.totalMassKg, totalMassKg, 1e-12, 'totalMassKg');
  assert.equal(orbit.model, 'circular_two_body');
});

// 2. 交换质量：半径对调、总质量与周期不变。
check('交换 m1/m2 后半径对调，周期保持', () => {
  const swapped = computeBinaryOrbit({ ...base, m1: 1.0, m2: 1.5 });
  closeTo(swapped.radius1, orbit.radius2, 1e-12, 'swapped r1');
  closeTo(swapped.radius2, orbit.radius1, 1e-12, 'swapped r2');
  relativeClose(swapped.period, orbit.period, 1e-12, 'swapped T');
  relativeClose(swapped.angularVelocity, orbit.angularVelocity, 1e-12, 'swapped ω');
  assert.equal(swapped.totalMass, orbit.totalMass);
});

// 3. 范围、步长、有限数与缺失字段。
check('范围内的端点与 0.05 步长可通过', () => {
  for (const [m1, m2, distance] of [
    [0.5, 0.5, 0.5],
    [3, 3, 2.5],
    [1.15, 2.2, 1.25],
  ]) {
    const result = validateBinaryParams({ m1, m2, distance });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(result.params, { m1, m2, distance });
  }
  assert.equal(BINARY_PARAM_SPECS.m1.unit, 'solar_mass');
  assert.equal(BINARY_PARAM_SPECS.distance.unit, 'au');
});

check('超界质量/距离报 OUT_OF_RANGE，不 clamp', () => {
  for (const [patch, field] of [
    [{ m1: 3.05 }, 'm1'],
    [{ m2: 0.45 }, 'm2'],
    [{ distance: 0.49 }, 'distance'],
    [{ distance: 2.55 }, 'distance'],
  ]) {
    const input = { ...base, ...patch };
    const before = JSON.stringify(input);
    const result = validateBinaryParams(input);
    assert.equal(result.ok, false);
    assert.equal(result.params, null);
    assert.equal(result.errors[0].code, C.OUT_OF_RANGE);
    assert.equal(result.errors[0].field, field);
    assert.equal(JSON.stringify(input), before, '校验不得修改或夹取原输入');
    expectError(() => computeBinaryOrbit(input), C.OUT_OF_RANGE, field);
  }
});

check('NaN / Infinity / 数字字符串报明确错误', () => {
  for (const [value, code] of [
    [NaN, C.NON_FINITE_NUMBER],
    [Infinity, C.NON_FINITE_NUMBER],
    [-Infinity, C.NON_FINITE_NUMBER],
    ['1.2', C.INVALID_NUMBER],
    [null, C.INVALID_NUMBER],
  ]) {
    const result = validateBinaryParams({ ...base, distance: value });
    assert.equal(result.ok, false);
    assert.equal(result.errors[0].code, code);
    assert.equal(result.errors[0].field, 'distance');
  }
  expectError(() => assertValidBinaryParams({ ...base, m1: NaN }), C.NON_FINITE_NUMBER, 'm1');
});

check('缺参数、非对象与偏离步长均失败', () => {
  let result = validateBinaryParams({ m1: 1.5, m2: 1.0 });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === C.MISSING_PARAMETER && e.field === 'distance'));

  result = validateBinaryParams(null);
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].code, C.INVALID_INPUT);

  result = validateBinaryParams({ ...base, distance: 1.22 });
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].code, C.STEP_MISMATCH);
  assert.equal(result.errors[0].field, 'distance');

  result = validateBinaryParams({ ...base, m1: 1.52 });
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].code, C.STEP_MISMATCH);
});

// 4. 单位：默认按契约单位；任何其他单位均拒绝，不静默换算。
check('未知质量/距离单位报 UNKNOWN_UNIT', () => {
  const invalidInputs = [
    [{ ...base, distanceUnit: 'km' }, 'distance'],
    [{ ...base, m1Unit: 'kg' }, 'm1'],
    [{ ...base, m2: { value: 1, unit: 'M_sun' } }, 'm2'],
    [{ ...base, units: { mass: 'kg' } }, 'm1'],
    [{ ...base, units: { distance: 'm' } }, 'distance'],
    [{ ...base, unit: 'parsec' }, 'unit'],
  ];
  for (const [input, field] of invalidInputs) {
    const result = validateBinaryParams(input);
    assert.equal(result.ok, false, JSON.stringify(input));
    assert.ok(
      result.errors.some((e) => e.code === C.UNKNOWN_UNIT),
      JSON.stringify(result.errors),
    );
    expectError(
      () => computeBinaryOrbit(input),
      C.UNKNOWN_UNIT,
      field === 'unit' ? 'unit' : field,
    );
  }
});

check('显式契约单位 solar_mass / au 可用，混合歧义单位被拒绝', () => {
  const ok = validateBinaryParams({
    ...base,
    units: { m1: 'solar_mass', m2: 'solar_mass', distance: 'au' },
  });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));

  const ambiguous = validateBinaryParams({ ...base, unit: 'au' });
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.errors[0].code, C.AMBIGUOUS_UNIT);

  const conflicting = validateBinaryParams({ ...base, distanceUnit: 'au', units: { distance: 'm' } });
  assert.equal(conflicting.ok, false);
  assert.ok(conflicting.errors.some((e) => e.code === C.AMBIGUOUS_UNIT));
});

// 5. 中心间距与单星半径含混时，先要求澄清，而不是把半径当 d。
check('缺少 distance 且给出 r1/r2，或声明 distance 为半径时，报 AMBIGUOUS_DISTANCE', () => {
  let result = validateBinaryParams({ m1: 1.5, m2: 1.0, r1: 0.48 });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === C.AMBIGUOUS_DISTANCE));

  result = validateBinaryParams({ ...base, distanceKind: 'radius1' });
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].code, C.AMBIGUOUS_DISTANCE);
  expectError(
    () => computeBinaryOrbit({ ...base, distanceKind: 'orbital_radius' }),
    C.AMBIGUOUS_DISTANCE,
    'distance',
  );
});

// 6. M6 视图边界使用同一数值核心：d→distance，格式化读数来自共享输出。
check('M6 readouts 使用同一半径、周期与角速度数值', () => {
  const rows = m6.readouts({ m1: 1.5, m2: 1.0, d: 1.2 });
  assert.equal(rows[0].v, '0.4800 au');
  assert.equal(rows[1].v, '0.7200 au');
  assert.equal(rows[2].v, '0.6667 = m₂ / m₁');
  assert.equal(rows[5].v, '2.50 M☉');
  assert.equal(rows[6].v, '0.4000 × d');
  assert.ok(rows[3].v.includes('年'));
  assert.ok(rows[4].v.includes('rad/年'));
});

console.log(`\n双星 Node 夹具通过：${assertions} 组断言。`);
console.log(`标准样例：r1=${orbit.radius1.toFixed(12)} au, r2=${orbit.radius2.toFixed(12)} au`);
console.log(`T=${orbit.period.toPrecision(12)} s, ω=${orbit.angularVelocity.toPrecision(12)} rad/s`);
