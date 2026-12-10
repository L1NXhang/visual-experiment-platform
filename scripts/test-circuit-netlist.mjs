#!/usr/bin/env node
/** Pure validator/arithmetic/schema tests for circuit-lab; no packages. */
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LIMITS,
  COMPONENT_TYPES,
  normalizeNetlist,
  validateConfiguration,
  validateComponentUpdate,
  validateSwitchArgs,
  validateStepArgs,
  createSampleDocument,
  createShortCircuitDocument,
  seriesResistance,
  parallelResistance,
  equivalentFromSource,
  toModelCircuit,
} from '../experiments/physics/circuit-lab/circuit-core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const evidence = [];
let checks = 0;
function pass(name, details = undefined) {
  checks += 1;
  evidence.push({ name, status: 'pass', ...(details ? { details } : {}) });
  console.log(`PASS ${name}`);
}
function rejection(mutate, expectedCode, baseKind = 'series') {
  const doc = createSampleDocument(baseKind);
  mutate(doc);
  const result = normalizeNetlist(doc);
  assert.equal(result.ok, false, `expected ${expectedCode}, document accepted`);
  assert.ok(result.errors.some((error) => error.code === expectedCode),
    `expected ${expectedCode}, got ${JSON.stringify(result.errors)}`);
  pass(`reject_${expectedCode}`, { field: result.errors.find((e) => e.code === expectedCode).field });
  return result;
}

const series = (() => {
  const result = normalizeNetlist(createSampleDocument('series'));
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result.value;
})();
const parallel = (() => {
  const result = normalizeNetlist(createSampleDocument('parallel'));
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result.value;
})();
assert.equal(series.components.find((c) => c.id === 'r1').params.R, 10);
assert.equal(parallel.components.find((c) => c.id === 'r2').params.R, 10);
assert.deepEqual(series.components.find((c) => c.id === 'sw').nodes, ['n0s', 'n1']);
assert.equal(series.reference, 'n4');
assert.equal(parallel.reference, 'n3');
assert.equal(toModelCircuit(series).junctions.length, series.nodes.length);
assert.equal(toModelCircuit(series).wires.length,
  series.edges.length + series.components.reduce((n, c) => n + c.nodes.length, 0));
pass('series_parallel_normalize_and_model_mapping', {
  series: { nodes: series.nodes.length, components: series.components.length },
  parallel: { nodes: parallel.nodes.length, components: parallel.components.length },
});

assert.equal(seriesResistance([10, 20]), 30);
assert.ok(Math.abs(parallelResistance([20, 10]) - 20 / 3) < 1e-12);
assert.equal(equivalentFromSource(6, 0.2).value, 30);
assert.deepEqual(equivalentFromSource(6, 0), { value: null, reason: 'OPEN_CIRCUIT' });
assert.deepEqual(equivalentFromSource(0, 10), { value: null, reason: 'SHORT_CIRCUIT' });
assert.deepEqual(equivalentFromSource(6, 0.2, { sourcePresent: false }),
  { value: null, reason: 'NO_SOURCE' });
pass('independent_resistance_assertions', { series: 30, parallel: 20 / 3, source: 30 });

rejection((doc) => { doc.components[1].id = 'bat'; }, 'DUPLICATE_ID');
rejection((doc) => { doc.nodes[1].id = doc.nodes[0].id; }, 'DUPLICATE_ID');
rejection((doc) => { doc.edges[0].id = doc.components[0].id; }, 'DUPLICATE_ID');
rejection((doc) => { doc.components[3].type = 'ESP32'; }, 'UNKNOWN_COMPONENT_TYPE');
rejection((doc) => { doc.components[3].nodes[0] = 'missing'; }, 'DANGLING_NODE_REFERENCE');
rejection((doc) => { doc.reference = 'missing-ground'; }, 'DANGLING_REFERENCE_GROUND');
rejection((doc) => { doc.edges[0].to = 'missing-node'; }, 'DANGLING_NODE_REFERENCE');
rejection((doc) => { doc.probeComponent = 'missing-r'; }, 'DANGLING_COMPONENT_REFERENCE');
rejection((doc) => { doc.components[3].params.R = 0; }, 'PARAM_OUT_OF_RANGE');
rejection((doc) => { doc.components[3].params.R = '20'; }, 'INVALID_NUMBER');
rejection((doc) => { doc.components[3].params.script = 'alert(1)'; }, 'UNKNOWN_COMPONENT_KEY');
rejection((doc) => { doc.eval = 'alert(1)'; }, 'UNKNOWN_DOCUMENT_KEY');
rejection((doc) => {
  Object.defineProperty(doc.components[3].params, '__proto__', {
    value: { polluted: true }, enumerable: true, configurable: true,
  });
}, 'FORBIDDEN_KEY');
assert.equal({}.polluted, undefined);
rejection((doc) => { doc.schemaVersion = 99; }, 'UNSUPPORTED_SCHEMA_VERSION');
rejection((doc) => { doc.edges.push({ id: 'self', from: 'n2', to: 'n2' }); }, 'SELF_CONNECTION');
rejection((doc) => { doc.edges.push({ id: 'dup', from: 'n0', to: 'n0s' }); }, 'DUPLICATE_CONNECTION');
rejection((doc) => {
  doc.nodes = [{ id: 'a' }, { id: 'b' }, { id: 'orphan' }];
  doc.components = [{ id: 'bat', type: 'battery', nodes: ['a', 'b'] }];
  doc.edges = [];
  doc.reference = 'b';
  delete doc.probeComponent;
}, 'UNUSED_NODE');
rejection((doc) => {
  doc.nodes.push({ id: 'x' }, { id: 'y' });
  doc.components.push({ id: 'r9', type: 'resistor', nodes: ['x', 'y'] });
}, 'DISCONNECTED_CIRCUIT');
rejection((doc) => {
  doc.components.find((c) => c.id === 'vm').nodes = ['n1', 'n2'];
}, 'AMMETER_PARALLEL');
rejection((doc) => {
  doc.components = [
    { id: 'bat', type: 'battery', nodes: ['a', 'd'], params: { emf: 3, r: 0.5 } },
    { id: 'vm', type: 'voltmeter', nodes: ['a', 'b'], state: { range: 3 } },
    { id: 'r1', type: 'resistor', nodes: ['b', 'd'], params: { R: 10 } },
  ];
  doc.nodes = ['a', 'b', 'd'].map((id) => ({ id }));
  doc.edges = [];
  doc.reference = 'd';
}, 'VOLTMETER_IN_SERIES');
rejection((doc) => {
  doc.components.push({ id: 'bat2', type: 'battery', nodes: ['n0', 'n4'], params: { emf: 3, r: 0.5 } });
}, 'MULTIPLE_SOURCES_UNSUPPORTED');
rejection((doc) => {
  doc.components = [{ id: 'r1', type: 'resistor', nodes: ['a', 'b'], params: { R: 10 } }];
  doc.nodes = [{ id: 'a' }, { id: 'b' }];
  doc.edges = [];
  doc.reference = 'b';
}, 'SOURCE_REQUIRED');

const shortDenied = normalizeNetlist(createShortCircuitDocument());
assert.equal(shortDenied.ok, false);
assert.ok(shortDenied.errors.some((e) => e.code === 'SHORT_CIRCUIT_RISK'));
const shortAllowed = normalizeNetlist(createShortCircuitDocument({ allowShortCircuit: true }));
assert.equal(shortAllowed.ok, true, JSON.stringify(shortAllowed.errors));
pass('short_circuit_requires_explicit_opt_in');

const tooMany = createSampleDocument();
tooMany.nodes = Array.from({ length: LIMITS.maxNodes + 1 }, (_, i) => ({ id: `n${i}` }));
tooMany.components = [];
tooMany.edges = [];
const oversized = normalizeNetlist(tooMany);
assert.ok(oversized.errors.some((e) => e.code === 'TOO_MANY_NODES'));
pass('reject_TOO_MANY_NODES', { maxNodes: LIMITS.maxNodes });
const huge = createSampleDocument();
huge.name = 'x'.repeat(LIMITS.maxJsonLength + 100);
assert.ok(normalizeNetlist(huge).errors.some((e) =>
  ['STRING_TOO_LONG', 'DOCUMENT_TOO_LARGE'].includes(e.code)));
pass('reject_DOCUMENT_TOO_LARGE');
const cyclic = createSampleDocument();
cyclic.nodes.push(cyclic.nodes[0]);
assert.ok(normalizeNetlist(cyclic).errors.some((e) =>
  ['CIRCULAR_REFERENCE', 'DUPLICATE_ID'].includes(e.code)));
pass('reject_cyclic_or_duplicate_json');

const config = validateConfiguration({ document: createSampleDocument('parallel') });
assert.equal(config.ok, true);
assert.equal(config.value.document.components[4].params.R, 10);
assert.equal(validateConfiguration({ script: 'alert(1)' }).ok, false);
assert.equal(validateConfiguration({ document: shortDenied.errors }).ok, false);
pass('configuration_whitelist_and_normalization');

const patch = validateComponentUpdate(series, { id: 'r1', params: { R: 42 } });
assert.equal(patch.ok, true);
assert.equal(patch.value.components.find((c) => c.id === 'r1').params.R, 42);
assert.equal(series.components.find((c) => c.id === 'r1').params.R, 10, 'input must be immutable');
assert.equal(validateComponentUpdate(series, { id: 'r1', params: { R: 0 } }).ok, false);
assert.equal(validateComponentUpdate(series, { id: 'missing', params: { R: 20 } }).ok, false);
assert.equal(validateComponentUpdate(series, { id: 'r1', params: {}, state: {} }).ok, false);
const switchPatch = validateSwitchArgs(series, { id: 'sw', closed: true });
assert.equal(switchPatch.ok, true);
assert.equal(switchPatch.changed, true);
const unchangedSwitch = validateSwitchArgs(switchPatch.value, { id: 'sw', closed: true });
assert.equal(unchangedSwitch.changed, false);
assert.equal(validateSwitchArgs(series, { id: 'r1', closed: true }).ok, false);
assert.equal(validateStepArgs({ seconds: 0.05 }).ok, true);
assert.equal(validateStepArgs({ seconds: 5 }).ok, false);
pass('component_switch_step_action_validation_and_immutability');

// Every declared device type must have a stable terminal count and defaults.
for (const [type, definition] of Object.entries(COMPONENT_TYPES)) {
  assert.ok(definition.terminals >= 2 && definition.terminals <= 4, type);
  assert.ok(definition.defaults?.params && definition.defaults?.state, type);
}
pass('component_registry_complete', { types: Object.keys(COMPONENT_TYPES).length });

const capability = JSON.parse(await readFile(
  path.join(root, 'experiments/physics/circuit-lab/capabilities.v1.json'), 'utf8'));
assert.equal(capability.experimentId, 'physics.circuit-lab');
for (const [name, parameter] of Object.entries(capability.parameters)) {
  assert.equal(typeof parameter.unit, 'string', `parameter ${name} unit`);
}
for (const [name, measurement] of Object.entries(capability.measurements)) {
  assert.equal(typeof measurement.unit, 'string', `measurement ${name} unit`);
  assert.equal(typeof measurement.nullable, 'boolean', `measurement ${name} nullable`);
  if (measurement.nullable) {
    assert.ok(measurement.nullReasonCodes?.length, `${name} nullReasonCodes`);
  }
}
for (const [name, action] of Object.entries(capability.semanticActions)) {
  assert.ok(action.actionType && action.label && action.argsSchema, name);
  assert.ok(capability.allowedActionTypes.includes(action.actionType), name);
}
assert.ok(capability.modelBoundary.assumptions.length);
assert.ok(capability.modelBoundary.notSupported.length);
assert.equal(capability.parameters.document.maxItems, undefined);
assert.equal(capability.parameters.document.maxProperties, 8);
assert.equal(capability.parameters.document.properties.nodes.maxItems, LIMITS.maxNodes);
assert.equal(capability.parameters.document.properties.components.maxItems, LIMITS.maxComponents);
assert.equal(capability.parameters.document.properties.edges.maxItems, LIMITS.maxEdges);
assert.deepEqual(Object.keys(capability.componentUnits).sort(), Object.keys(COMPONENT_TYPES).sort());
for (const [type, definition] of Object.entries(COMPONENT_TYPES)) {
  for (const kind of ['params', 'state']) {
    for (const key of Object.keys(definition[kind] || {})) {
      assert.equal(typeof capability.componentUnits[type][kind][key], 'string',
        `${type}.${kind}.${key} unit`);
    }
  }
}
pass('capability_units_nullability_actions_and_limits', {
  parameters: Object.keys(capability.parameters).length,
  actions: Object.keys(capability.semanticActions).length,
  measurements: Object.keys(capability.measurements).length,
});

const report = {
  schemaVersion: 1,
  status: 'pass',
  kind: 'node_pure_tests',
  startedAt: new Date().toISOString(),
  checks: evidence,
  summary: { assertions: checks, componentTypes: Object.keys(COMPONENT_TYPES).length },
};
const reportIndex = process.argv.indexOf('--report');
if (reportIndex >= 0) {
  const output = path.resolve(root, process.argv[reportIndex + 1]);
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`REPORT ${output}`);
}
console.log(`OK ${checks} pure checks`);
