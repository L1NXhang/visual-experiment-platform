#!/usr/bin/env node
/**
 * Deterministic API/schema tests for all 42 holo stations.
 * Run: node tests/agent-api.mjs
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXPERIMENTS } from '../src/experiments/registry.js';
import { makeCtx } from './harness.mjs';
import { installStationApi, StationControlError, validateStationParams } from '../src/agent/station-api.js';
import { STATION_SCHEMAS } from '../src/agent/station-schemas.js';

function createApp() {
  const ctx = makeCtx();
  const sim = {
    paused: false, time: 0, acc: 0, dt: 1 / 240, timeScale: 1,
    reset(dt) { if (dt) this.dt = dt; this.time = 0; this.acc = 0; },
    stepOnce(fn) { fn(this.dt, this.time); this.time += this.dt; },
  };
  const app = {
    registry: EXPERIMENTS,
    current: null,
    mode: 'forward',
    sim,
    history: { clear() {}, truncateAfter() {}, find() { return null; } },
    ui: {
      bind() {}, refreshParams() {}, syncTransport() {}, markPreset() {}, _markPreset() {},
    },
    load(id) {
      const def = EXPERIMENTS.find((item) => item.id === id);
      assert.ok(def, `missing registry def ${id}`);
      if (this.current) this.current.dispose();
      const exp = def.create(ctx);
      ctx._bind(exp);
      exp.init();
      this.current = exp;
      this.mode = 'forward';
      sim.reset(exp.physicsDt);
      sim.paused = false;
      this.__stationControl.notifyLoaded(id, {});
    },
    reset({ notifyAgent = true } = {}) {
      if (!this.current) return;
      this.current.reset();
      this.mode = 'forward';
      sim.reset(this.current.physicsDt);
      if (notifyAgent) this.__stationControl.notifyReset();
    },
    applyPreset(id) {
      if (!this.current?._applyPreset(id)) return false;
      this.mode = 'forward';
      sim.reset(this.current.physicsDt);
      sim.paused = false;
      this.ui._markPreset?.(id);
      return true;
    },
    togglePlay() {
      if (this.mode === 'reverse') this.mode = 'forward';
      else sim.paused = !sim.paused;
    },
    stepOnce() {
      sim.paused = true;
      const exp = this.current;
      exp.capturePrev();
      sim.stepOnce((h, t) => exp.step(h, t));
    },
  };
  installStationApi(app);
  Object.assign(ctx.app, {
    sim,
    reset: (options) => app.reset(options),
    togglePlay: () => app.togglePlay(),
  });
  return app;
}

function expectedDefault(definition) {
  if (definition.valueWrapper) return definition.default.value;
  if (definition.type === 'string') return definition.default;
  return definition.default;
}

function nonDefaultValue(definition) {
  if (definition.type === 'boolean') return !definition.default;
  if (definition.type === 'string') {
    return definition.enum.find((value) => value !== definition.default);
  }
  const min = definition.valueWrapper ? definition.properties.value.min : definition.min;
  const max = definition.valueWrapper ? definition.properties.value.max : definition.max;
  const fallback = expectedDefault(definition);
  if (min !== fallback) return min;
  if (max !== fallback) return max;
  throw new Error('no non-default value');
}

function expectCode(fn, code) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof StationControlError, `expected StationControlError, got ${error}`);
    assert.equal(error.code, code, `${code}: ${error.message}`);
    return error;
  }
  assert.fail(`expected ${code}`);
}

const app = createApp();
const api = app.agent;
const summary = {
  stations: 0,
  parameters: 0,
  presets: 0,
  customActions: 0,
  measurements: 0,
  unavailableAtDefault: 0,
  negativeChecks: 0,
};
const stationResults = [];
const initial = EXPERIMENTS[0].id;
app.load(initial);
assert.equal(api.listStations().length, 42);

for (const def of EXPERIMENTS) {
  const id = def.id;
  const schema = STATION_SCHEMAS[id];
  const checks = [];
  const parameterEvidence = [];
  api.selectStation(id, { instant: true });
  let state = api.getState(id);
  assert.equal(state.stationId, id);
  assert.equal(state.no, schema.no);
  for (const [key, parameter] of Object.entries(schema.parameters)) {
    const actual = state.params[key];
    const expected = expectedDefault(parameter);
    const expectedWire = parameter.valueWrapper ? { value: expected }
      : parameter.type === 'string' ? String(expected) : expected;
    assert.deepEqual(actual, expectedWire, `${id}.${key} default ${JSON.stringify(actual)} != ${JSON.stringify(expectedWire)}`);
    const expectedSource = parameter.optionValues ? parameter.optionValues[expected] : expected;
    assert.equal(state.sourceParams[key], expectedSource, `${id}.${key} source default`);
  }
  checks.push('defaults_roundtrip');

  for (const [key, parameter] of Object.entries(schema.parameters)) {
    const candidate = nonDefaultValue(parameter);
    const input = parameter.valueWrapper ? { value: candidate } : candidate;
    state = api.setParams(id, { [key]: input });
    assert.deepEqual(state.params[key], input, `${id}.${key} wire apply/readback`);
    const candidateSource = parameter.optionValues ? parameter.optionValues[candidate] : candidate;
    assert.equal(state.sourceParams[key], candidateSource, `${id}.${key} source apply/readback`);
    const validated = validateStationParams(id, { [key]: input });
    assert.equal(validated.ok, true, `${id}.${key} bridge validation: ${JSON.stringify(validated.errors)}`);
    state = api.setParams(id, validated.value);
    assert.deepEqual(state.params[key], input, `${id}.${key} normalized bridge value apply/readback`);
    assert.equal(state.sourceParams[key], candidateSource, `${id}.${key} normalized bridge source value`);
    parameterEvidence.push({
      key, submitted: input, wireReadback: state.params[key], sourceReadback: state.sourceParams[key],
      bridgeValidation: 'pass', status: 'pass',
    });
    summary.parameters += 1;
  }
  checks.push('every_parameter_nondefault_roundtrip');

  const preset = schema.presets.find((item) => item.id !== state.preset) || schema.presets[0];
  state = api.applyPreset(id, preset.id);
  assert.equal(state.preset, preset.id);
  summary.presets += 1;
  checks.push('preset_apply');

  const custom = schema.customActions[0];
  if (custom) {
    const result = api.runAction(id, custom);
    assert.equal(result.stationId, id);
    summary.customActions += 1;
  }
  checks.push('registered_custom_action');

  const beforeStep = api.getState(id).time;
  api.pause(id);
  assert.equal(api.getState(id).paused, true);
  api.resume(id);
  assert.equal(api.getState(id).paused, false);
  api.step(id);
  assert.ok(api.getState(id).time > beforeStep);
  app.mode = 'reverse';
  app.sim.paused = false;
  api.pause(id);
  assert.equal(app.mode, 'forward');
  assert.equal(app.sim.paused, true);
  checks.push('pause_resume_step_reverse_pause');

  const measurements = api.getMeasurements(id);
  const keys = Object.keys(schema.measurements);
  assert.deepEqual(Object.keys(measurements.values).sort(), [...keys].sort());
  const computed = Object.values(measurements.values).filter((item) => item.status === 'computed');
  assert.ok(computed.length > 0, `${id}: no computed measurement`);
  for (const item of Object.values(measurements.values)) {
    assert.ok(['computed', 'unavailable'].includes(item.status));
    if (item.status === 'unavailable') assert.ok(item.reason);
    else assert.ok(Number.isFinite(item.value));
    assert.equal(item.precision, 0);
    assert.equal(item.details.precisionStatus, 'no_physical_uncertainty_declared_zero_means_unrounded_js_number');
  }
  summary.measurements += keys.length;
  summary.unavailableAtDefault += measurements.unavailable.length;
  checks.push('measurements_declared_and_typed');

  const rev = api.getState(id).revision;
  expectCode(() => api.setParams(id, { __invalid: 1 }), 'UNKNOWN_PARAMETER');
  summary.negativeChecks += 1;
  if (schema.parameters.g) {
    expectCode(() => api.setParams(id, { g: -1e9 }), 'OUT_OF_RANGE');
    summary.negativeChecks += 1;
  }
  const firstNumber = Object.entries(schema.parameters).find(([, p]) => p.type === 'number');
  if (firstNumber) {
    expectCode(() => api.setParams(id, { [firstNumber[0]]: '1' }), 'INVALID_NUMBER');
    summary.negativeChecks += 1;
  }
  const firstSelect = Object.entries(schema.parameters).find(([, p]) => p.type === 'string' && p.enum);
  if (firstSelect) {
    expectCode(() => api.setParams(id, { [firstSelect[0]]: '__bad_option__' }), 'INVALID_ENUM');
    summary.negativeChecks += 1;
  }
  if (Object.values(schema.parameters).some((p) => p.valueWrapper)) {
    const key = Object.keys(schema.parameters).find((k) => schema.parameters[k].valueWrapper);
    expectCode(() => api.setParams(id, { [key]: { value: expectedDefault(schema.parameters[key]), extra: 1 } }), 'INVALID_DOCUMENT');
    summary.negativeChecks += 1;
  }
  const changeKey = Object.keys(schema.parameters)[0];
  const changeInput = state.params[changeKey];
  api.setParams(id, { [changeKey]: changeInput }, { expectedRevision: rev });
  expectCode(() => api.setParams(id, {}, { expectedRevision: rev }), 'STALE_STATE');
  summary.negativeChecks += 1;
  api.reset(id);
  assert.equal(api.getState(id).time, 0);
  checks.push('negative_validation_revision_reset');

  stationResults.push({
    id, no: schema.no, status: 'pass', checks,
    parameterCount: Object.keys(schema.parameters).length,
    measurementCount: keys.length,
    presetVerified: preset.id,
    customActionVerified: custom || null,
    parameterEvidence,
    computedMeasurements: computed.length,
    unavailableMeasurements: measurements.unavailable,
  });
  summary.stations += 1;
}

expectCode(() => api.selectStation('not-a-station'), 'UNKNOWN_STATION');
expectCode(() => api.getState('not-a-station'), 'UNKNOWN_STATION');
const current = app.current.id;
const other = current === 'chaos' ? 'orbit' : 'chaos';
expectCode(() => api.pause(other), 'STATION_NOT_ACTIVE');
api.selectStation(other);
expectCode(() => api.reset(current), 'STATION_NOT_ACTIVE');
const oldGeneration = app.__stationControl.generation;
api.selectStation(current);
assert.ok(app.__stationControl.generation > oldGeneration);
expectCode(() => api.getState(other), 'STATION_NOT_ACTIVE');
summary.negativeChecks += 5;

const result = {
  schemaVersion: 1,
  status: 'pass',
  source: 'tests/agent-api.mjs (initialized experiment modules, no DOM clicks)',
  finishedAt: new Date().toISOString(),
  ...summary,
  stationResults,
};
const here = path.dirname(fileURLToPath(import.meta.url));
const output = process.env.HOLO_API_REPORT || '-';
if (output !== '-') {
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
}
console.log(JSON.stringify({ status: result.status, ...summary, report: output }, null, 2));
console.log(`PASS ${summary.stations}/42 stations; ${summary.parameters} parameter roundtrips; `
  + `${summary.measurements} measurements; ${summary.negativeChecks} negative checks.`);
