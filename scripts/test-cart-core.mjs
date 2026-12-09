#!/usr/bin/env node
/**
 * 小车实验纯计算核心回归：node scripts/test-cart-core.mjs
 * 不启动浏览器、不访问网络，也不重新生成注册表或实验产物。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CART_DEFAULTS,
  CART_PARAM_SCHEMA,
  CartParameterError,
  analyzeSegments,
  balanceAngle,
  computeCartRun,
  createDefaultCartInput,
  gramsToKilograms,
  parseCartParams,
} from '../experiments/physics/student-07-acceleration-force-mass/cart-core.mjs';

const DEFAULT_SEED = CART_DEFAULTS.seed;

function forceInput(overrides = {}) {
  return {
    ...createDefaultCartInput('force'),
    seed: DEFAULT_SEED,
    ...overrides,
  };
}

function massInput(overrides = {}) {
  return {
    ...createDefaultCartInput('mass'),
    seed: DEFAULT_SEED,
    ...overrides,
  };
}

function expectClose(actual, expected, tolerance = 1e-10, label = 'value') {
  assert.equal(typeof actual, 'number', `${label} should be a number, got ${actual}`);
  assert.ok(Number.isFinite(actual), `${label} should be finite, got ${actual}`);
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: ${actual} != ${expected} within ${tolerance}`,
  );
}

function expectArrayClose(actual, expected, tolerance = 1e-10, label = 'array') {
  assert.ok(Array.isArray(actual), `${label} should be an array`);
  assert.equal(actual.length, expected.length, `${label} length`);
  actual.forEach((value, index) => expectClose(value, expected[index], tolerance, `${label}[${index}]`));
}

function expectStructuredError(result, code, field) {
  assert.equal(result.ok, false);
  assert.ok(result.error, 'result.error is required');
  assert.equal(result.error.code, code);
  if (field !== undefined) assert.equal(result.error.field, field);
  assert.ok(Array.isArray(result.errors) && result.errors.length >= 1);
  assert.equal(result.errors[0].code, code);
  assert.equal(result.params, null);
  assert.equal(result.accelerationModel, null);
  assert.equal(result.accelerationByDifference, null);
  assert.equal(result.accelerationByFit, null);
  return result.error;
}

test('schema: kg/degree ranges, steps and fixed advanced conditions are explicit', () => {
  assert.equal(CART_PARAM_SCHEMA.cartMass.unit, 'kg');
  assert.deepEqual(
    [CART_PARAM_SCHEMA.cartMass.min, CART_PARAM_SCHEMA.cartMass.max, CART_PARAM_SCHEMA.cartMass.step],
    [0.15, 0.45, 0.05],
  );
  assert.deepEqual(
    [CART_PARAM_SCHEMA.hangerMass.min, CART_PARAM_SCHEMA.hangerMass.max, CART_PARAM_SCHEMA.hangerMass.step],
    [0.01, 0.1, 0.005],
  );
  assert.equal(CART_PARAM_SCHEMA.rampAngle.unit, 'degree');
  assert.deepEqual(
    [CART_PARAM_SCHEMA.rampAngle.min, CART_PARAM_SCHEMA.rampAngle.max, CART_PARAM_SCHEMA.rampAngle.step],
    [0, 5, 0.1],
  );
  assert.deepEqual(CART_PARAM_SCHEMA.stage.values, ['balance', 'force', 'mass']);
  assert.equal(CART_PARAM_SCHEMA.frictionCoefficient.fixedByDefault, true);
  assert.equal(CART_PARAM_SCHEMA.tapeResistance.fixedByDefault, true);
  assert.deepEqual(createDefaultCartInput('force'), {
    ...CART_DEFAULTS,
    stage: 'force',
  });
});

test('regular 200 g cart / 50 g hanger: model and fixed-seed measurement snapshot', () => {
  const result = computeCartRun(forceInput({ cartMass: 0.2, hangerMass: 0.05 }), { runId: 'regular-200-50' });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.runId, 'regular-200-50');
  assert.equal(result.params.cartMass, 0.2);
  assert.equal(result.params.hangerMass, 0.05);
  assert.equal(result.params.rampAngle, 0);
  assert.equal(result.params.frictionCoefficient, 0.05);
  assert.equal(result.params.tapeResistance, 0.02);

  // (0.05*9.8 - 0.05*0.2*9.8 - 0.02) / 0.25 = 1.488 exactly in decimal intent.
  expectClose(result.accelerationModel, 1.488, 1e-12, 'accelerationModel');

  // Snapshot from the original page mulberry32 + segment-measurement sequence.
  expectClose(result.accelerationByDifference, 1.4922222222222217, 1e-12, 'aDiff');
  expectClose(result.accelerationByFit, 1.4920000000000009, 1e-12, 'aFit');
  expectArrayClose(result.measurements.segmentsMeters, [
    0.0219, 0.0371, 0.0519, 0.0669, 0.0819, 0.0964,
  ], 1e-12, 'segmentsMeters');
  assert.deepEqual(result.countingPoints.indices, [20, 25, 30, 35, 40, 45, 50]);
  assert.equal(result.countingPoints.count, 7);
  assert.equal(result.countingPoints.intervals, 6);
  expectClose(result.countingPoints.timeStepSeconds, 0.1, 1e-15, 'T');
  assert.equal(result.stopReason, 'block');
  assert.equal(result.analysis.m, 6);
  assert.equal(result.analysis.k, 3);
  expectClose(result.analysis.s1, 0.1109, 1e-12, 's1');
  expectClose(result.analysis.s2, 0.2452, 1e-12, 's2');
  expectClose(result.analysis.r2, 0.9999919140444962, 1e-12, 'r2');
  assert.ok(Array.isArray(result.legacy.notes));
  assert.deepEqual(result.legacy.notes, result.notes);
  assert.equal(result.legacy.a, result.accelerationModel);
  assert.equal(result.legacy.res.aDiff, result.accelerationByDifference);
  assert.equal(result.legacy.dots.length, 64);
  expectClose(result.motion.totalRecordDurationSeconds, 1.269979492078963, 1e-12, 'record T');

  assert.equal(result.source, 'client_simulation');
  assert.equal(result.provenance.kind, 'client_simulation');
  assert.equal(result.provenance.observationUsesAnimationClock, false);
  assert.match(result.hangerGravityApproximation.message, /m′g/);
  assert.equal(result.hangerGravityApproximation.exceededOneFifth, true);
  assert.ok(result.warnings.some((w) => w.code === 'HANGER_MASS_APPROXIMATION_LIMIT'));
});

test('ideal read mode recovers model acceleration without hiding approximation note', () => {
  const result = computeCartRun(forceInput(), { mode: 'ideal', readMode: 'seg' });
  assert.equal(result.ok, true);
  expectClose(result.accelerationByDifference, 1.488, 1e-12, 'ideal aDiff');
  expectClose(result.accelerationByFit, 1.488, 1e-12, 'ideal aFit');
  assert.equal(result.params.measurementMode, 'ideal');
  assert.equal(result.provenance.measurementMode, 'ideal');
  assert.equal(result.unavailableReasons.accelerationByDifference, null);
  assert.equal(result.unavailableReasons.accelerationByFit, null);
});

test('0.8 kg is a structured out-of-range error and is never clamped to 0.45 kg', () => {
  const result = computeCartRun(forceInput({ cartMass: 0.8 }));
  const error = expectStructuredError(result, 'CART_MASS_OUT_OF_RANGE', 'cartMass');
  assert.equal(error.details.received, 0.8);
  assert.equal(error.details.max, 0.45);
  assert.equal(error.details.clamped, false);
  assert.doesNotMatch(error.message, /0\.450?\s*kg 代替|已截断|clamp 为/i);
  assert.equal(result.params, null);

  let thrown = null;
  try {
    parseCartParams(forceInput({ cartMass: 0.8 }));
    assert.fail('parseCartParams should have thrown');
  } catch (err) {
    thrown = err;
  }
  assert.ok(thrown instanceof CartParameterError);
  assert.equal(thrown.code, 'CART_MASS_OUT_OF_RANGE');
  assert.equal(thrown.field, 'cartMass');
  assert.equal(thrown.details.received, 0.8);
});

test('other range/step/type errors remain strict and structured', () => {
  expectStructuredError(
    computeCartRun(forceInput({ cartMass: 0.1 })),
    'CART_MASS_OUT_OF_RANGE', 'cartMass',
  );
  expectStructuredError(
    computeCartRun(forceInput({ cartMass: 0.23 })),
    'CART_MASS_STEP_MISMATCH', 'cartMass',
  );
  expectStructuredError(
    computeCartRun(forceInput({ hangerMass: 0.105 })),
    'HANGER_MASS_OUT_OF_RANGE', 'hangerMass',
  );
  expectStructuredError(
    computeCartRun(forceInput({ hangerMass: 0.052 })),
    'HANGER_MASS_STEP_MISMATCH', 'hangerMass',
  );
  expectStructuredError(
    computeCartRun(forceInput({ rampAngle: 5.2 })),
    'RAMP_ANGLE_OUT_OF_RANGE', 'rampAngle',
  );
  expectStructuredError(
    computeCartRun(forceInput({ rampAngle: 0.15 })),
    'RAMP_ANGLE_STEP_MISMATCH', 'rampAngle',
  );
  expectStructuredError(
    computeCartRun(forceInput({ cartMass: Number.NaN })),
    'INVALID_NUMBER', 'cartMass',
  );
  expectStructuredError(
    computeCartRun(forceInput({ cartMass: '0.2' })),
    'INVALID_NUMBER', 'cartMass',
  );
  expectStructuredError(
    computeCartRun(forceInput({ stage: 'friction' })),
    'INVALID_STAGE', 'stage',
  );
  expectStructuredError(
    computeCartRun(forceInput({ seed: -1 })),
    'INVALID_SEED', 'seed',
  );
});

test('50 g caller conversion yields 0.050 kg; g-labeled core fields are rejected', () => {
  assert.equal(gramsToKilograms(50), 0.05);
  const converted = gramsToKilograms(50);
  const result = computeCartRun(forceInput({ hangerMass: converted }));
  assert.equal(result.ok, true);
  assert.equal(result.params.hangerMass, 0.05);
  expectClose(result.accelerationModel, 1.488, 1e-12);

  const gramsField = computeCartRun({
    ...forceInput(),
    hangerMass: undefined,
    hangerMassG: 50,
  });
  const error = expectStructuredError(gramsField, 'MASS_UNIT_MUST_BE_KG', 'hangerMass');
  assert.equal(error.details.conversion, 'kg = g / 1000');

  const unitObject = computeCartRun(forceInput({
    cartMass: { value: 200, unit: 'g' },
  }));
  expectStructuredError(unitObject, 'INVALID_NUMBER', 'cartMass');
});

test('stage conflicts: balance rejects hanger; force/mass require their study variable', () => {
  const balancedWithHanger = computeCartRun(createDefaultCartInput('balance'));
  assert.equal(balancedWithHanger.ok, true, JSON.stringify(balancedWithHanger.errors));
  const explicitHangerInBalance = computeCartRun({
    ...createDefaultCartInput('balance'),
    hangerMass: 0.05,
  });
  expectStructuredError(explicitHangerInBalance, 'BALANCE_HANGER_MASS_CONFLICT', 'hangerMass');

  const balanced = computeCartRun({ stage: 'balance' });
  assert.equal(balanced.ok, true, JSON.stringify(balanced.errors));
  assert.equal(balanced.params.hangerMass, 0);

  const forceWithoutHanger = forceInput();
  delete forceWithoutHanger.hangerMass;
  expectStructuredError(
    computeCartRun(forceWithoutHanger),
    'MISSING_STUDY_VARIABLE', 'hangerMass',
  );

  const massWithoutCart = massInput();
  delete massWithoutCart.cartMass;
  expectStructuredError(
    computeCartRun(massWithoutCart),
    'MISSING_STUDY_VARIABLE', 'cartMass',
  );

  const massWithoutCartButNull = computeCartRun(massInput({ cartMass: null }));
  expectStructuredError(massWithoutCartButNull, 'MISSING_STUDY_VARIABLE', 'cartMass');
});

test('baseline repeated trials change only the current-stage study variable', () => {
  const first = computeCartRun(forceInput());
  assert.equal(first.ok, true);

  const nextForce = computeCartRun({
    stage: 'force',
    hangerMass: 0.055,
  }, { baseline: first });
  assert.equal(nextForce.ok, true, JSON.stringify(nextForce.errors));
  assert.equal(nextForce.params.cartMass, 0.2);
  assert.equal(nextForce.params.rampAngle, 0);
  assert.equal(nextForce.params.seed, DEFAULT_SEED);

  const changedMassInForce = computeCartRun(forceInput({
    cartMass: 0.25,
    hangerMass: 0.055,
  }), { baseline: first });
  const error = expectStructuredError(changedMassInForce, 'CONTROL_VARIABLE_CHANGED', 'cartMass');
  assert.equal(error.details.expected, 0.2);
  assert.equal(error.details.actual, 0.25);

  const nextStage = computeCartRun(massInput(), { baseline: first });
  expectStructuredError(nextStage, 'STAGE_MISMATCH', 'stage');

  const massFirst = computeCartRun(massInput({ cartMass: 0.2, hangerMass: 0.05 }));
  assert.equal(massFirst.ok, true);
  const nextMass = computeCartRun(massInput({ cartMass: 0.25 }), { baseline: massFirst });
  assert.equal(nextMass.ok, true, JSON.stringify(nextMass.errors));
  assert.equal(nextMass.params.hangerMass, 0.05);

  const changedHangerInMass = computeCartRun(massInput({ cartMass: 0.25, hangerMass: 0.055 }), {
    baseline: massFirst,
  });
  expectStructuredError(changedHangerInMass, 'CONTROL_VARIABLE_CHANGED', 'hangerMass');
});

test('missing counting points never fabricate difference or fit acceleration', () => {
  for (const count of [0, 1, 2]) {
    const segments = count === 0 ? [] : (count === 1 ? [0.01] : [0.01, 0.03]);
    const { res, unavailableReasons } = analyzeSegments(segments, 0.1, 1.488);
    if (count < 2) {
      assert.equal(res.aDiff, null);
      assert.equal(res.aFit, null);
      assert.equal(unavailableReasons.accelerationByDifference.code, 'INSUFFICIENT_COUNTING_POINTS');
      assert.equal(unavailableReasons.accelerationByFit.code, 'INSUFFICIENT_COUNTING_POINTS');
    } else {
      expectClose(res.aDiff, 2, 1e-12, 'two-segment aDiff'); // (0.03 - 0.01) / (1*1*0.1^2)
      assert.equal(res.aFit, null);
      assert.equal(unavailableReasons.accelerationByFit.code, 'INSUFFICIENT_VELOCITY_SAMPLES');
    }
  }

  const noMotion = computeCartRun(forceInput({
    cartMass: 0.45,
    hangerMass: 0.01,
    frictionCoefficient: 0.15,
    tapeResistance: 0.1,
    rampAngle: 0,
  }), { allowAdvancedParameters: true });
  assert.equal(noMotion.ok, true);
  assert.equal(noMotion.stopReason, 'insufficient_motion');
  assert.equal(noMotion.accelerationModel, 0);
  assert.equal(noMotion.countingPoints.count, 1);
  assert.equal(noMotion.countingPoints.intervals, 0);
  assert.equal(noMotion.accelerationByDifference, null);
  assert.equal(noMotion.accelerationByFit, null);
  assert.equal(noMotion.unavailableReasons.accelerationByDifference.code, 'INSUFFICIENT_COUNTING_POINTS');
  assert.ok(noMotion.notes.some((note) => note.includes('不会运动')));
});

test('stop reasons cover block, stopped, max_duration and insufficient_motion', () => {
  const cases = [
    ['block', forceInput()],
    ['stopped', { stage: 'balance', cartMass: 0.2, rampAngle: 0 }],
    ['max_duration', forceInput({
      cartMass: 0.45, hangerMass: 0.01, rampAngle: 2,
    })],
    ['insufficient_motion', forceInput({
      cartMass: 0.45, hangerMass: 0.01, frictionCoefficient: 0.15, tapeResistance: 0.1, rampAngle: 0,
    })],
  ];

  for (const [expectedStop, input] of cases) {
    const result = computeCartRun(input, { allowAdvancedParameters: true });
    assert.equal(result.ok, true, `${expectedStop}: ${JSON.stringify(result.errors)}`);
    assert.equal(result.stopReason, expectedStop, `${expectedStop} actual=${result.stopReason}`);
    assert.equal(result.stop.reason, expectedStop);
    assert.equal(result.motion.totalRecordDurationSeconds, result.stop.totalRecordDurationSeconds);
  }

  const balancedBlock = computeCartRun({ stage: 'balance', cartMass: 0.2, rampAngle: 5 });
  assert.equal(balancedBlock.stopReason, 'block');
  expectClose(balanceAngle({ cartMass: 0.2, frictionCoefficient: 0.05, tapeResistance: 0.02 }), 3.446336699886243, 1e-10);
});

test('advanced friction and tape resistance are fixed unless explicitly unlocked', () => {
  const locked = computeCartRun(forceInput({ frictionCoefficient: 0.08 }));
  expectStructuredError(locked, 'ADVANCED_PARAMETER_LOCKED', 'frictionCoefficient');
  const unlocked = computeCartRun(forceInput({ frictionCoefficient: 0.08 }), {
    allowAdvancedParameters: true,
  });
  assert.equal(unlocked.ok, true, JSON.stringify(unlocked.errors));
  assert.equal(unlocked.params.frictionCoefficient, 0.08);
  assert.equal(CART_PARAM_SCHEMA.frictionCoefficient.fixedByDefault, true);
  assert.equal(CART_PARAM_SCHEMA.tapeResistance.fixedByDefault, true);
});

test('same seed is repeatable across interleaved runs and object key order', () => {
  const a1 = computeCartRun(forceInput({ seed: 123456789, readMode: 'seg' }));
  const other = computeCartRun(forceInput({ seed: 987654321, readMode: 'seg' }));
  const a2 = computeCartRun(forceInput({ seed: 123456789, readMode: 'seg' }));
  assert.equal(a1.ok && other.ok && a2.ok, true);
  assert.deepEqual(a2.legacy.dots, a1.legacy.dots);
  assert.deepEqual(a2.measurements.segmentsMeters, a1.measurements.segmentsMeters);
  assert.deepEqual(a2.analysis, a1.analysis);
  assert.notDeepEqual(other.measurements.segmentsMeters, a1.measurements.segmentsMeters);
  assert.equal(other.accelerationModel, a1.accelerationModel);

  const reversed = {
    seed: 123456789,
    readMode: 'seg',
    measurementMode: 'read',
    countInterval: 5,
    tapeResistance: 0.02,
    frictionCoefficient: 0.05,
    rampAngle: 0,
    hangerMass: 0.05,
    cartMass: 0.2,
    stage: 'force',
  };
  const a3 = computeCartRun(reversed);
  assert.deepEqual(a3.measurements.segmentsMeters, a1.measurements.segmentsMeters);
  assert.deepEqual(a3.legacy.dots, a1.legacy.dots);

  const swappedA = computeCartRun(forceInput({ seed: 111 }));
  const swappedB = computeCartRun(forceInput({ seed: 222 }));
  const rerunA = computeCartRun(forceInput({ seed: 111 }));
  const rerunB = computeCartRun(forceInput({ seed: 222 }));
  assert.deepEqual(rerunA.measurements.segmentsMeters, swappedA.measurements.segmentsMeters);
  assert.deepEqual(rerunB.measurements.segmentsMeters, swappedB.measurements.segmentsMeters);
  assert.notDeepEqual(rerunA.measurements.segmentsMeters, rerunB.measurements.segmentsMeters);
});

test('legacy aliases are accepted consistently and conflicting aliases are rejected', () => {
  const aliased = computeCartRun({
    stage: 'force', m: 0.2, mPrime: 0.05, theta: 0, mu: 0.05, fric: 0.02, n: 5,
    seed: DEFAULT_SEED, read: 'seg', ideal: false,
  });
  assert.equal(aliased.ok, true, JSON.stringify(aliased.errors));
  expectClose(aliased.accelerationModel, 1.488, 1e-12);
  expectClose(aliased.accelerationByDifference, 1.4922222222222217, 1e-12);

  const conflict = computeCartRun({
    ...forceInput(),
    m: 0.25,
  });
  expectStructuredError(conflict, 'CONFLICTING_PARAMETER_ALIASES', 'cartMass');
});
