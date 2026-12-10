#!/usr/bin/env node
// Deterministic M1-M9 capability, physics, state and bridge tests.
// Run from repository root: node sources/astro-lab/scripts/verify-lab.mjs

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CAPABILITIES, MODEL_IDS } from '../src/lab/capability-specs.js';
import {
  validateModelParams, assertRoundtrip, assertModelId, defaultModelParams,
  MODEL_ERROR_CODES,
} from '../src/lab/params.js';
import { calculateModel, measurementSet } from '../src/lab/calculate.js';
import { SolarModelState } from '../src/lab/state.js';
import { installSolarLabAdapters } from '../src/lab/adapter.js';
import { LabHost } from '../../../assets/lab-bridge/host.js';
import { createEnvelope, MESSAGE_TYPES as T } from '../../../assets/lab-bridge/protocol.js';
import { G, AU, DAY, GM_EARTH, R_EARTH, GM_SUN, C } from '../src/models/kit.js';
import { R_SYNC } from '../src/models/m5.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const solarDirectory = resolve(root, 'experiments/physics/solar-system');
const closeTo = (actual, expected, tolerance, message = '') => {
  assert.ok(Number.isFinite(actual), `${message}: actual is not finite: ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${message}: actual=${actual}, expected=${expected}, |Δ|=${Math.abs(actual - expected)}, tol=${tolerance}`);
};

const NON_DEFAULT = {
  M1: { a: 2.2, e: 0.2, dt: 45 },
  M2: { r: 42164, T: 23.93, R: 6371 },
  M3: { v: 10.5 },
  M4: { r1: 7000, r2: 42000 },
  M5: { r: 35000, showLeo: false },
  M6: { m1: 2, m2: 1.5, distance: 1.5 },
  M7: { M: 0.107, R: 3396, P: 24.6 },
  M8: { b: 0.9, M: 20 },
  M9: { m1: 2, m2: 1.5, m3: 1, d: 1.5, config: 'tri', seed: 42, frame: 'star2', showForces: true },
};

let checks = 0;
function check(name, fn) {
  fn();
  checks += 1;
}

async function checkAsync(name, fn) {
  await fn();
  checks += 1;
}

console.log('\n=== Solar M1-M9 formal API / deterministic physics ===');

const manifest = JSON.parse(await readFile(resolve(solarDirectory, 'experiment.json'), 'utf8'));
check('manifest declares nine capability references and variants in order', () => {
  assert.deepEqual(manifest.variants, MODEL_IDS);
  assert.deepEqual(manifest.capabilities, MODEL_IDS.map((id) => `capabilities.${id}.json`));
  assert.equal(manifest.capabilities.length, 9);
});

for (const id of MODEL_IDS) {
  await checkAsync(`${id}: generated JSON exactly matches runtime schema`, async () => {
    const text = await readFile(resolve(solarDirectory, `capabilities.${id}.json`), 'utf8');
    assert.deepEqual(JSON.parse(text), CAPABILITIES[id]);
    assert.equal(CAPABILITIES[id].variantId, id);
    assert.ok(CAPABILITIES[id].semanticActions.reset);
    assert.ok(CAPABILITIES[id].semanticActions.pause);
    assert.ok(CAPABILITIES[id].semanticActions.resume);
    assert.equal(CAPABILITIES[id].semanticActions.select_model.actionType, 'select');
    for (const name of CAPABILITIES[id].basicParameterFields || []) {
      assert.ok(CAPABILITIES[id].parameters[name], `${id} basicParameterFields missing ${name}`);
    }
    for (const name of CAPABILITIES[id].preferredMeasurements || []) {
      assert.ok(CAPABILITIES[id].measurements[name], `${id} preferredMeasurements missing ${name}`);
    }
    for (const preset of CAPABILITIES[id].presets || []) {
      const presetResult = validateModelParams(id, preset.params);
      assert.equal(presetResult.ok, true, `${id} preset ${preset.id}: ${JSON.stringify(presetResult.errors)}`);
      assertRoundtrip(id, presetResult.value);
      const presetState = new SolarModelState();
      presetState.select(id);
      const applied = presetState.setParams(presetResult.value);
      for (const [key, value] of Object.entries(preset.params)) {
        assert.equal(applied.params[key], value, `${id} preset ${preset.id} state ${key}`);
      }
    }
  });
}

for (const id of MODEL_IDS) {
  check(`${id}: defaults, non-default config and exact JSON roundtrip`, () => {
    const defaults = id === 'M6'
      ? { m1: 1.5, m2: 1, distance: 1.2 } : defaultModelParams(id);
    const defaultResult = validateModelParams(id, defaults);
    assert.equal(defaultResult.ok, true, JSON.stringify(defaultResult.errors));
    const input = NON_DEFAULT[id];
    const before = structuredClone(input);
    const result = validateModelParams(id, input);
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(input, before, 'validation must not mutate caller input');
    assertRoundtrip(id, result.value);
    for (const [key, value] of Object.entries(input)) assert.equal(result.value[key], value);
    const calculation = calculateModel(id, result.value);
    assert.equal(calculation.provenance, 'client_simulation');
    assert.equal(calculation.observationUsesAnimationClock, false);
    const measurements = measurementSet(id, calculation.values, CAPABILITIES[id].measurements);
    for (const [name, measurement] of Object.entries(measurements)) {
      assert.ok('value' in measurement && 'unit' in measurement && 'method' in measurement);
      assert.ok('precision' in measurement && 'status' in measurement);
      if (measurement.value === null) {
        assert.ok(CAPABILITIES[id].measurements[name].nullable, `${name} unexpectedly null`);
        assert.equal(typeof measurement.reason, 'string');
      } else {
        assert.ok(Number.isFinite(measurement.value), `${id}.${name}`);
      }
    }
  });

  check(`${id}: out-of-range / wrong type / unknown fields reject without clamp`, () => {
    const spec = CAPABILITIES[id];
    const numericName = Object.entries(spec.parameters).find(([, def]) => def.type === 'number')[0];
    const numeric = spec.parameters[numericName];
    const tooHigh = numeric.max + numeric.step;
    const input = { ...NON_DEFAULT[id], [numericName]: tooHigh };
    const before = structuredClone(input);
    const range = validateModelParams(id, input);
    assert.equal(range.ok, false);
    assert.ok(range.errors.some((error) => error.code === MODEL_ERROR_CODES.OUT_OF_RANGE
      && error.field === numericName));
    assert.deepEqual(input, before);

    const wrongType = validateModelParams(id, { ...NON_DEFAULT[id], [numericName]: String(numeric.default) });
    assert.equal(wrongType.ok, false);
    assert.ok(wrongType.errors.some((error) => ['INVALID_TYPE', 'INVALID_NUMBER'].includes(error.code)),
      JSON.stringify(wrongType.errors));

    const unknown = validateModelParams(id, { ...NON_DEFAULT[id], eval: 'alert(1)' });
    assert.equal(unknown.ok, false);
    assert.ok(unknown.errors.some((error) => error.code === MODEL_ERROR_CODES.UNKNOWN_PARAMETER));

    const stepName = numericName;
    const offGrid = numeric.min + numeric.step * 0.5;
    const step = validateModelParams(id, { ...NON_DEFAULT[id], [stepName]: offGrid });
    // Ignore a simultaneous range/combination failure; the step error is the
    // required signal whenever this off-grid value is inside the range.
    if (offGrid <= numeric.max) {
      assert.equal(step.ok, false);
      assert.ok(step.errors.some((error) => error.code === MODEL_ERROR_CODES.STEP_MISMATCH));
    }
  });

  check(`${id}: shared state applies params, pauses/resumes and resets dynamic state`, () => {
    const state = new SolarModelState();
    state.select(id);
    const configured = state.setParams(NON_DEFAULT[id]);
    for (const [key, value] of Object.entries(NON_DEFAULT[id])) {
      assert.equal(configured.params[key], value, `${id}.${key} state readback`);
    }
    state.pause();
    assert.equal(state.snapshot().paused, true);
    state.resume();
    assert.equal(state.snapshot().paused, false);

    if (id === 'M4') {
      state.s._phase = 'tr';
      state.s._atApo = true;
      state.s._v = 1234;
      state.s._sim = 99;
    } else if (id === 'M9' && state.s.config === 'tri') {
      state.s._ph = 123;
    }
    const reset = state.reset();
    for (const [key, value] of Object.entries(NON_DEFAULT[id])) {
      assert.equal(reset.params[key], value, `${id}.${key} retained after reset`);
    }
    assert.equal(reset.paused, false);
    assert.equal(reset.clockSeconds, 0);
    if (id === 'M4') {
      assert.equal(reset.phase, 'c1');
      assert.equal(reset.atApoapsis, false);
      assert.equal(reset.canBurn1, true);
    }
    if (id === 'M9') assert.equal(reset.phase, 'tri');

    if (id === 'M4') {
      // No draw()/rAF occurs before this immediate formal burn1.
      state.press('burn1');
      assert.ok(Number.isFinite(state.s._rot), 'burn1 rotation must be initialized before first frame');
      const immediate = calculateModel(id, state.readParams(), { liveState: state.s });
      assert.ok(Number.isFinite(immediate.values.currentSpeedMs));
    }
  });
}

check('invalid model/variant is rejected', () => {
  assert.throws(() => assertModelId('M10'), (error) => error.code === MODEL_ERROR_CODES.UNKNOWN_MODEL);
  assert.throws(() => assertModelId('M6/../../server'), (error) => error.code === MODEL_ERROR_CODES.UNKNOWN_MODEL);
  assert.equal(CAPABILITIES.M10, undefined);
});

check('M4 rejects r2<=r1 instead of silently raising r2', () => {
  for (const r2 of [9000, 10000]) {
    const result = validateModelParams('M4', { r1: 10000, r2 });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.code === 'INVALID_PARAMETER_COMBINATION' && error.field === 'r2'));
  }
});

check('M9 line requires equal masses; tri accepts unequal masses', () => {
  const line = validateModelParams('M9', { ...NON_DEFAULT.M9, config: 'line' });
  assert.equal(line.ok, false);
  assert.ok(line.errors.some((error) => error.code === 'INVALID_PARAMETER_COMBINATION'));
  const equal = validateModelParams('M9', {
    ...NON_DEFAULT.M9, config: 'line', m1: 1.5, m2: 1.5, m3: 1.5,
  });
  assert.equal(equal.ok, true, JSON.stringify(equal.errors));
  const tri = validateModelParams('M9', NON_DEFAULT.M9);
  assert.equal(tri.ok, true);
});

check('M6 d alias and legacy center-distance ambiguity are preserved', () => {
  const aliased = validateModelParams('M6', { m1: 1.5, m2: 1, d: 1.2 });
  assert.equal(aliased.ok, true, JSON.stringify(aliased.errors));
  assert.equal(aliased.value.distance, 1.2);
  assert.equal(validateModelParams('M6', { ...NON_DEFAULT.M6, r1: 0.4 }).ok, false);
  const both = validateModelParams('M6', { m1: 1.5, m2: 1, distance: 1.2, d: 1.2 });
  assert.equal(both.ok, false);
  assert.ok(both.errors.some((error) => error.code === 'AMBIGUOUS_DISTANCE'));
});

// Independent formula checks (not just checking that values are finite).
check('M1 period, radii, speeds and equal-area relation', () => {
  const p = { a: 1.6, e: 0.6, dt: 30 };
  const { values: v } = calculateModel('M1', p);
  const expectedT = 2 * Math.PI * Math.sqrt((p.a * AU) ** 3 / GM_SUN);
  closeTo(v.periodSeconds, expectedT, 1e-6, 'M1 T');
  closeTo(v.perihelionDistanceAu, p.a * (1 - p.e), 1e-12, 'M1 rp');
  closeTo(v.aphelionDistanceAu, p.a * (1 + p.e), 1e-12, 'M1 ra');
  closeTo(v.sweptAreaAu2, v.arealVelocityAu2PerSecond * p.dt * DAY, 1e-12, 'M1 area');
  assert.ok(v.perihelionSpeedKmS > v.aphelionSpeedKmS);
});

check('M2 central GM/mass/density/golden substitution', () => {
  const p = { r: 384400, T: 655.7, R: 6371 };
  const { values: v } = calculateModel('M2', p);
  const r = p.r * 1000;
  const t = p.T * 3600;
  const expectedGM = 4 * Math.PI ** 2 * r ** 3 / t ** 2;
  closeTo(v.gm, expectedGM, 1e-3, 'M2 GM');
  closeTo(v.centralMassKg, expectedGM / G, 1e12, 'M2 M');
  closeTo(v.meanDensityKgM3, 3 * v.centralMassKg / (4 * Math.PI * (p.R * 1000) ** 3), 1e-6, 'M2 rho');
  closeTo(v.goldenGm, v.gm, 1e-3, 'M2 golden');
});

check('M3 energy and semi-major axis use launch radius R0=1.02R', () => {
  const p = { v: 9.6 };
  const { values: v, orbitType } = calculateModel('M3', p);
  const r0 = R_EARTH * 1.02;
  const eps = (p.v * 1000) ** 2 / 2 - GM_EARTH / r0;
  closeTo(v.specificOrbitalEnergyMJKg, eps / 1e6, 1e-12, 'M3 epsilon');
  closeTo(v.semiMajorAxisKm, -GM_EARTH / (2 * eps) / 1000, 1e-6, 'M3 a');
  assert.equal(typeof orbitType, 'string');
  const escape = calculateModel('M3', { v: 18 });
  assert.equal(escape.values.semiMajorAxisKm, null);
});

check('M4 vis-viva delta-v and transfer half-period identities', () => {
  const p = { r1: 8000, r2: 20000 };
  const { values: v } = calculateModel('M4', p);
  closeTo(v.deltaV1Ms, v.transferPeriapsisSpeedMs - v.lowCircularSpeedMs, 1e-9, 'M4 dv1');
  closeTo(v.deltaV2Ms, v.highCircularSpeedMs - v.transferApoapsisSpeedMs, 1e-9, 'M4 dv2');
  closeTo(v.transferSemiMajorAxisKm, (p.r1 + p.r2) / 2, 1e-9, 'M4 at');
  const at = v.transferSemiMajorAxisKm * 1000;
  const expectedHalfT = Math.PI * Math.sqrt(at ** 3 / GM_EARTH);
  closeTo(v.transferTimeSeconds, expectedHalfT, 1e-6, 'M4 half T');
});

check('M5 sync radius/period and height', () => {
  const p = { r: Math.round(R_SYNC), showLeo: true };
  const result = calculateModel('M5', p);
  const v = result.values;
  closeTo(v.syncRadiusKm, R_SYNC, 1e-9, 'M5 Rsync');
  closeTo(v.heightKm, p.r - R_EARTH / 1000, 1e-9, 'M5 h');
  assert.equal(result.synchronous, true);
  assert.ok(Math.abs(v.periodHours - 23.9345) < 0.05);
});

check('M6 standard fixture r1=.48, r2=.72 and physical period', () => {
  const { values: v } = calculateModel('M6', { m1: 1.5, m2: 1, distance: 1.2 });
  closeTo(v.radius1, 0.48, 1e-9, 'M6 r1');
  closeTo(v.radius2, 0.72, 1e-9, 'M6 r2');
  closeTo(v.radiusRatio, 2 / 3, 1e-12, 'M6 ratio');
  closeTo(v.period * v.angularVelocity, 2 * Math.PI, 1e-12, 'M6 Tω');
  assert.ok(v.period > 0.8 * 365.25 * DAY && v.period < 0.9 * 365.25 * DAY);
  const measures = measurementSet('M6', v, CAPABILITIES.M6.measurements, []);
  assert.equal(measures.radius1.method, 'center_of_mass');
  assert.equal(measures.period.method, 'kepler_third_law');
  assert.equal(measures.angularVelocity.method, 'common_angular_velocity');
});

check('M7 effective gravity and centrifugal fraction', () => {
  const p = { M: 317.8, R: 71492, P: 9.9 };
  const { values: v } = calculateModel('M7', p);
  closeTo(v.effectiveGravityMS2, v.gravity0MS2 - v.centrifugalAccelerationMS2, 1e-12, 'M7 geff');
  closeTo(v.polarGravityMS2, v.gravity0MS2, 1e-12, 'M7 polar');
  closeTo(v.centrifugalFraction, v.centrifugalAccelerationMS2 / v.gravity0MS2 * 100, 1e-12, 'M7 fraction');
});

check('M8 gamma, length contraction, Schwarzschild and evolution thresholds', () => {
  const p = { b: 0.8, M: 1 };
  const { values: v } = calculateModel('M8', p);
  closeTo(v.lorentzFactor, 1 / Math.sqrt(1 - 0.64), 1e-12, 'M8 gamma');
  closeTo(v.lengthContractionRatio, 0.6, 1e-12, 'M8 L');
  const expectedRs = 2 * G * p.M * (GM_SUN / G) / C ** 2;
  closeTo(v.schwarzschildRadiusM, expectedRs, 1e-6, 'M8 Rs');
  assert.equal(v.stellarEndingCode, 0);
  assert.equal(calculateModel('M8', { b: 0, M: 8 }).values.stellarEndingCode, 1);
  assert.equal(calculateModel('M8', { b: 0, M: 20 }).values.stellarEndingCode, 2);
});

check('M9 analytic triangle/line and deterministic chaotic initial state', () => {
  const tri = calculateModel('M9', { m1: 1, m2: 1, m3: 1, d: 1.2, config: 'tri', seed: 1, frame: 'cm', showForces: false });
  closeTo(tri.values.star1RadiusAu, 1.2 / Math.sqrt(3), 1e-12, 'M9 tri R1');
  closeTo(tri.values.star2RadiusAu, 1.2 / Math.sqrt(3), 1e-12, 'M9 tri R2');
  closeTo(tri.values.star3RadiusAu, 1.2 / Math.sqrt(3), 1e-12, 'M9 tri R3');
  assert.equal(tri.values.simulationTimeYears, null);
  const line = calculateModel('M9', { m1: 1, m2: 1, m3: 1, d: 1.2, config: 'line', seed: 1, frame: 'cm', showForces: false });
  closeTo(line.values.star1RadiusAu, 1.2, 1e-12, 'M9 line R1');
  closeTo(line.values.star2RadiusAu, 0, 1e-12, 'M9 line R2');
  closeTo(line.values.star3RadiusAu, 1.2, 1e-12, 'M9 line R3');
  const chaosParams = { m1: 1.5, m2: 1, m3: 0.8, d: 1.2, config: 'chaos', seed: 42, frame: 'cm', showForces: false };
  const c1 = calculateModel('M9', chaosParams);
  const c2 = calculateModel('M9', chaosParams);
  assert.deepEqual(c1.positionsAu, c2.positionsAu);
  assert.ok(c1.values.centerOfMassSpeedAuPerYear < 1e-10);
  assert.equal(c1.values.simulationTimeYears, 0);
  assert.equal(c1.values.angularVelocityRadS, null);
});

// ---------------------------------------------------------------------------
// Real runtime/host message loop for all variants.
class FakeWindow {
  constructor(origin = 'https://astro.example') {
    this.origin = origin;
    this.location = { origin };
    this.document = { referrer: origin };
    this.listeners = new Map();
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  emit(data, source) {
    for (const fn of [...(this.listeners.get('message') || [])]) {
      fn({ origin: 'https://astro.example', source, data });
    }
  }
}

function makeTransport() {
  const parent = new FakeWindow();
  const child = new FakeWindow();
  const parentTransport = { postMessage(data) { parent.emit(data, childTransport); } };
  const childTransport = { postMessage(data) { child.emit(data, parentTransport); } };
  child.parent = parentTransport;
  return { parent, child, parentTransport, childTransport };
}

function makeAstro() {
  const state = new SolarModelState();
  const model = () => state.model;
  return {
    state,
    shell: {
      isOpen: () => Boolean(state.model),
      current: () => model(),
      open: (id) => state.select(id),
      getState: () => state.snapshot(),
      setParams: (params) => state.setParams(params),
      reset: () => state.reset(),
      pause: () => state.pause(),
      resume: () => state.resume(),
      press: (id) => state.press(id),
      getPhysicsState: () => state.s,
    },
    showModels: (id) => {
      try { state.select(id); return true; } catch { return false; }
    },
  };
}

for (const id of MODEL_IDS) {
  await checkAsync(`${id}: real LabRuntime/LabHost configure→run→measurements→actions→reset`, async () => {
    const { parent, child, parentTransport, childTransport } = makeTransport();
    const astro = makeAstro();
    globalThis.window = child;
    child.__astro = astro;
    const runtimes = installSolarLabAdapters();
    assert.ok(runtimes[id]);
    assert.equal(Object.keys(runtimes).length, 9);

    const host = new LabHost({
      frame: { contentWindow: childTransport, ownerDocument: { defaultView: parent }, addEventListener() {} },
      parentWindow: parent,
      expectedOrigin: 'https://astro.example', selfOrigin: 'https://astro.example',
      experimentId: 'physics.solar-system', variantId: id,
      createSessionId: () => `ses_${id}`, createRequestId: () => `req_${id}`,
    });
    host.attach();
    try {
      await host.whenReady({ timeoutMs: 2000 });
      const configured = await host.configure(0, NON_DEFAULT[id], { requestId: `req_config_${id}` });
      assert.equal(configured.revision, 1);
      for (const [key, value] of Object.entries(NON_DEFAULT[id])) {
        assert.equal(configured.params[key], value);
      }
      const final = await host.run(1, { requestId: `req_run_${id}`, timeoutMs: 20000 });
      assert.ok(final.runId);
      const measured = await host.getMeasurements(final.runId, { requestId: `req_meas_${id}` });
      assert.equal(Object.keys(measured.values).length, Object.keys(CAPABILITIES[id].measurements).length);
      for (const [name, item] of Object.entries(measured.values)) {
        assert.equal(item.unit, CAPABILITIES[id].measurements[name].unit);
        if (item.value !== null) assert.ok(Number.isFinite(item.value), name);
      }
      const paused = await host.action('pause', {}, { requestId: `req_pause_${id}` });
      assert.equal(paused.state.paused, true);
      const resumed = await host.action('resume', {}, { requestId: `req_resume_${id}` });
      assert.equal(resumed.state.paused, false);
      const selected = await host.action('select_model', { model: id }, { requestId: `req_select_${id}` });
      assert.equal(selected.state.variantId, id);
      await assert.rejects(host.action('select_model', { model: id === 'M9' ? 'M1' : 'M9' },
        { requestId: `req_bad_model_${id}` }), (error) => error.code === 'INVALID_ACTION');
      await assert.rejects(host.action('pause', { code: 'alert(1)' },
        { requestId: `req_bad_args_${id}` }), (error) => error.code === 'INVALID_ACTION');
      const reset = await host.action('reset', {}, { requestId: `req_reset_${id}` });
      for (const [key, value] of Object.entries(NON_DEFAULT[id])) {
        assert.equal(reset.state.params[key], value);
      }

      if (id === 'M4') {
        const burn1 = await host.action('burn1', {}, { requestId: 'req_burn1' });
        assert.equal(burn1.state.phase, 'tr');
        assert.equal(burn1.state.canBurn2, false);
        astro.state.s._atApo = true;
        const burn2 = await host.action('burn2', {}, { requestId: 'req_burn2' });
        assert.equal(burn2.state.phase, 'c2');
        await assert.rejects(host.action('burn1', {}, { requestId: 'req_burn1_again' }),
          (error) => error.code === 'ACTION_NOT_AVAILABLE');
      }

      const beforeReject = host.revision;
      await assert.rejects(host.configure(beforeReject, {
        ...NON_DEFAULT[id],
        ...(CAPABILITIES[id].parameters.a ? { a: 999 } : {}),
        ...(id === 'M9' ? { seed: -1 } : {}),
        ...(id === 'M6' ? { m1: 99 } : {}),
        ...(!CAPABILITIES[id].parameters.a && id !== 'M9' && id !== 'M6'
          ? { [Object.keys(CAPABILITIES[id].parameters)[0]]: 'bad' } : {}),
      }, { requestId: `req_bad_${id}` }), (error) => {
        assert.ok(['OUT_OF_RANGE', 'INVALID_TYPE', 'NON_FINITE_NUMBER'].includes(error.code), error.code);
        return true;
      });
      await assert.rejects(host.action('eval', { code: 'alert(1)' }, { requestId: `req_eval_${id}` }),
        (error) => error.code === 'ACTION_NOT_ALLOWED');

      // A host envelope for another model on this model's session must be
      // rejected by the exact-variant runtime before any state action.
      const other = id === 'M1' ? 'M2' : 'M1';
      const cross = createEnvelope({
        sessionId: host.sessionId, requestId: `req_cross_${id}`,
        experimentId: 'physics.solar-system', variantId: other,
        type: T.ACTION_REQUEST, payload: { name: 'reset', args: {}, revision: host.revision },
      }, { direction: 'host' });
      const statsBefore = runtimes[id].getStats().byReason.VARIANT_MISMATCH || 0;
      child.emit(cross, parentTransport);
      assert.ok((runtimes[id].getStats().byReason.VARIANT_MISMATCH || 0) > statsBefore);
    } finally {
      host.detach();
      for (const runtime of Object.values(runtimes)) runtime.destroy();
      delete globalThis.window;
      delete child.__astro;
    }
  });
}

console.log(`\nSolar M1-M9 lab verification passed: ${checks} groups.`);
