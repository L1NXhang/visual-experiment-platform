#!/usr/bin/env node
/**
 * Real Chromium + same-origin iframe LabHost verification for circuit-lab.
 * The portal registry is intentionally not modified; this binds the host to
 * the experiment iframe directly and loads its adjacent capability JSON.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSampleDocument, normalizeNetlist } from './circuit-core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const reportIndex = process.argv.indexOf('--report');
const reportRelative = reportIndex >= 0 ? process.argv[reportIndex + 1]
  : 'scripts/lab-results/circuit-netlist.json';
const playwrightPath = process.env.PLAYWRIGHT_MODULE
  || 'C:/Users/13882/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs';
const { chromium } = await import(path.isAbsolute(playwrightPath)
  ? pathToFileURL(playwrightPath).href : playwrightPath);
const base = process.env.LAB_BASE_URL || 'http://127.0.0.1:4174';
const experimentId = 'physics.circuit-lab';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE
    || 'C:/Users/13882/AppData/Local/ms-playwright/chromium-1217/chrome-win64/chrome.exe',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
const pageErrors = [];
const consoleErrors = [];
page.on('pageerror', (error) => pageErrors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});

const report = {
  schemaVersion: 1,
  status: 'running',
  startedAt: new Date().toISOString(),
  base,
  transport: 'direct same-origin iframe + LabHost postMessage v1 (registry unchanged)',
  results: [],
  pageErrors,
  consoleErrors,
};
let frame;
const verifiedActions = new Set();
let requestCounter = 0;
const requestId = (prefix) => `circuit-verify-${Date.now()}-${requestCounter++}-${prefix}`;

async function pageCall(method, args, options = {}) {
  const hostOptions = { ...options, requestId: options.requestId || requestId(method) };
  return page.evaluate(async ({ method, args, hostOptions }) => {
    const host = window.__verifyHost;
    try {
      const value = await host[method](...args, hostOptions);
      return { ok: true, value };
    } catch (error) {
      return {
        ok: false,
        error: {
          code: error.code, message: error.message, field: error.field,
          details: error.details, errors: error.errors,
        },
      };
    }
  }, { method, args, hostOptions });
}
async function ok(method, ...allArgs) {
  // Last argument is always this helper's per-call request options.
  const options = allArgs.at(-1) || {};
  const args = allArgs.slice(0, -1);
  const outcome = await pageCall(method, args, options);
  assert.equal(outcome.ok, true, `${method} failed: ${JSON.stringify(outcome.error)}`);
  if (method === 'action' && typeof args[0] === 'string') verifiedActions.add(args[0]);
  return outcome.value;
}
function closeTo(actual, expected, tolerance, label) {
  assert.equal(typeof actual, 'number', `${label}: not a number`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: actual=${actual}, expected=${expected} ±${tolerance}`);
}
function record(check, details = {}) {
  const result = report.results[0];
  result.checks.push({ check, status: 'pass', ...details });
  console.log(`PASS ${check}`);
}
async function currentDocument() {
  return frame.evaluate(() => window.__vepCircuit.getDocument());
}
async function currentApiState() {
  return frame.evaluate(() => window.__vepCircuit.getState());
}
async function runAndMeasurements(revision, label) {
  const run = await ok('run', revision, { requestId: requestId(`${label}-run`) });
  assert.ok(run.runId);
  const measurements = await ok('getMeasurements', run.runId, {
    revision, requestId: requestId(`${label}-measurements`),
  });
  return { run, measurements };
}
function readingSnapshot(measurements) {
  const values = measurements.values;
  return Object.fromEntries([
    'sourceVoltage', 'sourceCurrent', 'equivalentResistance',
    'ammeterReading', 'voltmeterReading', 'shortCircuit', 'simulationTime',
  ].map((key) => [key, values[key]?.value ?? null]));
}

try {
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.setContent(`<!doctype html><html><body style="margin:0">
    <iframe id="lab" title="circuit" style="width:1400px;height:900px;border:0"
      src="${base}/experiments/physics/circuit-lab/index.html?theme=off"></iframe>
  </body></html>`);
  await page.evaluate(async (experimentId) => {
    const { LabHost } = await import('/assets/lab-bridge/host.js');
    const host = new LabHost({
      frame: document.getElementById('lab'), parentWindow: window,
      experimentId, variantId: '', timeoutMs: 30000, runTimeoutMs: 30000,
    });
    window.__verifyHost = host;
    host.attach();
  }, experimentId);
  await page.waitForFunction(() => window.__verifyHost?.ready === true, null, { timeout: 40000 });
  frame = page.frames().find((item) => /circuit-lab\/index\.html/.test(item.url()));
  assert.ok(frame, 'circuit iframe missing');
  await frame.waitForFunction(() => Boolean(window.__vepCircuit && window.__vepLabRuntime), null,
    { timeout: 30000 });
  await page.waitForTimeout(1200);
  let revision = await page.evaluate(() => window.__verifyHost.revision);
  report.results.push({ experimentId, targetId: 'default', status: 'running', checks: [] });
  record('load_formal_adapter_and_bridge', { revision, frameUrl: frame.url() });

  const series = createSampleDocument('series');
  series.name = 'browser-series';
  let applied = await ok('action', 'apply_document', { document: series },
    { revision, requestId: requestId('series') });
  revision = applied.revision;
  let readback = await currentDocument();
  assert.equal(readback.schemaVersion, 1);
  assert.equal(readback.components.length, 6);
  assert.equal(readback.reference, 'n4');
  const initialState = await currentApiState();
  assert.equal(initialState.topology.nodeVoltages.n4, 0);
  closeTo(initialState.topology.nodeVoltages.n0, 6, 1e-7, 'source node relative to declared ground');
  assert.equal(readback.name, 'browser-series');
  for (const expected of series.components) {
    const actual = readback.components.find((item) => item.id === expected.id);
    assert.ok(actual, expected.id);
    assert.deepEqual(actual.nodes, expected.nodes);
    for (const [key, value] of Object.entries(expected.params || {})) assert.equal(actual.params[key], value);
  }
  record('series_topology_params_readback', { components: readback.components.length, revision });

  const closed = await ok('action', 'set_switch', { id: 'sw', closed: true },
    { revision, requestId: requestId('series-close') });
  revision = closed.revision;
  const seriesRun = await runAndMeasurements(revision, 'series');
  const devices = seriesRun.run.result.devices;
  const ammeter = devices.find((item) => item.id === 'am');
  const voltmeter = devices.find((item) => item.id === 'vm');
  const r1 = devices.find((item) => item.id === 'r1');
  const r2 = devices.find((item) => item.id === 'r2');
  assert.ok(ammeter.reading.value > 0.1, JSON.stringify(ammeter));
  closeTo(r1.resistance.value, 10, 1e-9, 'series R1');
  closeTo(r2.resistance.value, 20, 1e-9, 'series R2');
  closeTo(r1.voltage.value / ammeter.reading.value, 10, 0.08, 'R1 U/I');
  closeTo(r2.voltage.value / ammeter.reading.value, 20, 0.12, 'R2 U/I');
  closeTo(r1.current.value + voltmeter.current.value, r2.current.value, 1e-8,
    'series KCL including voltmeter shunt');
  closeTo(ammeter.reading.value, r2.current.value, 1e-8, 'series ammeter equals r2 current');
  closeTo(voltmeter.reading.value, r1.voltage.value, 0.02, 'voltmeter across R1');
  closeTo(seriesRun.measurements.values.ammeterReading.value, ammeter.reading.value, 1e-9,
    'bridge ammeter measurement');
  record('series_independent_numeric_assertions', {
    currentA: ammeter.reading.value,
    r1VoltageV: r1.voltage.value,
    r2VoltageV: r2.voltage.value,
    equivalentResistanceOhm: seriesRun.run.result.summary.equivalentResistanceOhm,
    sourceCurrentA: seriesRun.run.result.summary.sourceCurrentA,
  });

  const configuredDoc = createSampleDocument('series', {
    r1: 15, r2: 25, emf: 7.5, switchClosed: true,
  });
  configuredDoc.name = 'configured-nondefault-series';
  configuredDoc.probeComponent = 'r2';
  const expectedConfiguration = normalizeNetlist(configuredDoc);
  assert.equal(expectedConfiguration.ok, true, JSON.stringify(expectedConfiguration.errors));
  const configured = await ok('configure', revision, { document: configuredDoc },
    { requestId: requestId('configure-document') });
  revision = configured.revision;
  assert.deepEqual(configured.params.document, expectedConfiguration.value,
    'CONFIGURE_ACK must return the complete normalized non-default document');
  const configuredReadback = await currentDocument();
  assert.deepEqual(configuredReadback, expectedConfiguration.value,
    'model document readback must match every normalized node/edge/param/state field');
  assert.equal(configuredReadback.components.find((item) => item.id === 'r1').params.R, 15);
  assert.equal(configuredReadback.components.find((item) => item.id === 'r2').params.R, 25);
  assert.equal(configuredReadback.components.find((item) => item.id === 'bat').params.emf, 7.5);
  assert.equal(configuredReadback.components.find((item) => item.id === 'sw').state.closed, true);
  assert.equal(configuredReadback.probeComponent, 'r2');
  record('configure_document_nondefault_full_roundtrip', {
    revision,
    parameter: 'document',
    changes: { r1: [10, 15], r2: [20, 25], emf: [6, 7.5], probeComponent: ['r1', 'r2'] },
    nodes: configuredReadback.nodes.length,
    components: configuredReadback.components.length,
    edges: configuredReadback.edges.length,
    deepEqualAck: true,
    deepEqualModelReadback: true,
  });
  const meterChanged = await ok('action', 'update_component',
    { id: 'vm', state: { range: 15 } }, { revision, requestId: requestId('meter-range') });
  revision = meterChanged.revision;
  assert.equal((await currentDocument()).components.find((item) => item.id === 'vm').state.range, 15);
  record('meter_range_control', { range: 15, unit: 'V' });
  const mixed = await pageCall('action', ['update_component',
    { id: 'r2', params: { R: 40 }, state: {} }],
  { revision, requestId: requestId('mixed-reject') });
  assert.equal(mixed.ok, false, 'mixed params/state must reject');
  assert.equal((await currentDocument()).components.find((item) => item.id === 'r2').params.R, 25);

  const changed = await ok('action', 'update_component', { id: 'r1', params: { R: 30 } },
    { revision, requestId: requestId('series-r1') });
  revision = changed.revision;
  readback = await currentDocument();
  assert.equal(readback.components.find((item) => item.id === 'r1').params.R, 30);
  const parameterRun = await runAndMeasurements(revision, 'series-r1-30');
  const changedR1 = parameterRun.run.result.devices.find((item) => item.id === 'r1');
  closeTo(changedR1.resistance.value, 30, 1e-9, 'updated R1');
  record('component_parameter_command_readback', { R: 30 });

  const beforeStepClose = await ok('action', 'set_switch', { id: 'sw', closed: true },
    { revision, requestId: requestId('close-before-step') });
  revision = beforeStepClose.revision;
  const step = await ok('action', 'step', { seconds: 0.05 },
    { revision, requestId: requestId('step') });
  revision = step.revision;
  assert.ok(step.state.simulationTime > 0, `step time ${step.state.simulationTime}`);
  const reset = await ok('action', 'reset', {}, { revision, requestId: requestId('reset') });
  revision = reset.revision;
  const resetDoc = await currentDocument();
  assert.equal(resetDoc.components.find((item) => item.id === 'sw').state.closed, true);
  const resetDocument = await ok('action', 'reset_document', {},
    { revision, requestId: requestId('reset-document') });
  revision = resetDocument.revision;
  const initial = await currentDocument();
  assert.equal(initial.components.find((item) => item.id === 'r1').params.R, 15);
  assert.equal(initial.components.find((item) => item.id === 'sw').state.closed, true);
  record('step_reset_and_reset_document', { steppedTime: step.state.simulationTime });

  const parallel = createSampleDocument('parallel');
  parallel.name = 'browser-parallel';
  const parallelApplied = await ok('action', 'apply_document', { document: parallel },
    { revision, requestId: requestId('parallel') });
  revision = parallelApplied.revision;
  const parallelClosed = await ok('action', 'set_switch', { id: 'sw', closed: true },
    { revision, requestId: requestId('parallel-close') });
  revision = parallelClosed.revision;
  const parallelRun = await runAndMeasurements(revision, 'parallel');
  const pDevices = parallelRun.run.result.devices;
  const pR1 = pDevices.find((item) => item.id === 'r1');
  const pR2 = pDevices.find((item) => item.id === 'r2');
  const pAm = pDevices.find((item) => item.id === 'am');
  closeTo(pR1.voltage.value, pR2.voltage.value, 0.02, 'parallel equal voltage');
  const pVm = parallelRun.run.result.devices.find((item) => item.id === 'vm');
  closeTo(pR1.current.value + pR2.current.value + pVm.current.value, pAm.reading.value,
    1e-8, 'parallel KCL including voltmeter shunt');
  closeTo(pR1.voltage.value / pR1.current.value, 20, 0.1, 'parallel R1');
  closeTo(pR2.voltage.value / pR2.current.value, 10, 0.06, 'parallel R2');
  const pDoc = await currentDocument();
  assert.equal(pDoc.reference, 'n3');
  record('parallel_topology_and_numeric_assertions', {
    branchCurrentsA: [pR1.current.value, pR2.current.value],
    voltageV: pR1.voltage.value,
    totalCurrentA: pAm.reading.value,
    equivalentResistanceOhm: parallelRun.run.result.summary.equivalentResistanceOhm,
  });

  const invalidCases = [
    ['unknown_type', (doc) => { doc.components[3].type = 'ESP32'; }, 'UNKNOWN_COMPONENT_TYPE'],
    ['dangling_node', (doc) => { doc.components[3].nodes[0] = 'nope'; }, 'DANGLING_NODE_REFERENCE'],
    ['duplicate_id', (doc) => { doc.components[1].id = 'bat'; }, 'DUPLICATE_ID'],
    ['oversize', (doc) => {
      doc.nodes = Array.from({ length: 25 }, (_, i) => ({ id: `x${i}` }));
    }, 'TOO_MANY_NODES'],
    ['illegal_connection', (doc) => {
      doc.edges.push({ id: 'self-edge', from: 'n0', to: 'n0' });
    }, 'SELF_CONNECTION'],
    ['arbitrary_js', (doc) => { doc.script = 'globalThis.pwned=1'; }, 'UNKNOWN_DOCUMENT_KEY'],
  ];
  for (const [name, mutate, expected] of invalidCases) {
    const candidate = createSampleDocument('series');
    mutate(candidate);
    const beforeReject = JSON.stringify(await currentDocument());
    const outcome = await pageCall('action', ['apply_document', { document: candidate }],
      { revision, requestId: requestId(`invalid-${name}`) });
    assert.equal(outcome.ok, false, `${name} should reject`);
    assert.ok(outcome.error.code === expected || outcome.error.details?.errors?.some((e) => e.code === expected),
      `${name}: ${JSON.stringify(outcome.error)}`);
    const afterReject = JSON.stringify(await currentDocument());
    assert.equal(afterReject, beforeReject, `${name} changed current document`);
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    record(`atomic_reject_${name}`, { code: outcome.error.code });
  }

  const unknownAction = await page.evaluate(async (revision) => {
    try {
      await window.__verifyHost.action('evaluate', { code: 'alert(1)' },
        { revision, requestId: 'circuit-unknown-action' });
      return { ok: true };
    } catch (error) {
      return { ok: false, code: error.code };
    }
  }, revision);
  assert.equal(unknownAction.ok, false);
  assert.equal(unknownAction.code, 'ACTION_NOT_ALLOWED');
  record('unregistered_action_rejected', { code: unknownAction.code });

  const openDoc = createSampleDocument('series', { switchClosed: false });
  const openApplied = await ok('action', 'apply_document', { document: openDoc },
    { revision, requestId: requestId('open') });
  revision = openApplied.revision;
  const openRun = await runAndMeasurements(revision, 'open');
  assert.equal(openRun.measurements.values.equivalentResistance.value, null);
  assert.equal(openRun.run.result.summary.equivalentResistanceReason, 'OPEN_CIRCUIT');
  record('open_circuit_nullable_resistance', { reason: 'OPEN_CIRCUIT' });

  const deniedShort = createSampleDocument('series', { switchClosed: true });
  deniedShort.components.push({ id: 'wire-bypass', type: 'switch', nodes: ['n2', 'n4'], state: { closed: true } });
  // A switch across r1+r2 plus ammeter creates a source-to-source low-R path.
  const deniedBefore = JSON.stringify(await currentDocument());
  const denied = await pageCall('action', ['apply_document', { document: deniedShort }],
    { revision, requestId: requestId('short-denied') });
  assert.equal(denied.ok, false);
  assert.ok(denied.error.details?.errors?.some((e) => e.code === 'SHORT_CIRCUIT_RISK')
    || denied.error.code === 'SHORT_CIRCUIT_RISK', JSON.stringify(denied.error));
  assert.equal(JSON.stringify(await currentDocument()), deniedBefore);
  record('short_circuit_denied_atomically');

  const allowedShort = {
    schemaVersion: 1,
    name: 'browser-fuse-short',
    nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    components: [
      { id: 'bat', type: 'battery', nodes: ['a', 'c'], params: { emf: 3, r: 0.5 } },
      { id: 'fu', type: 'fuse', nodes: ['a', 'b'], params: { maxI: 2, r: 0.05 } },
      { id: 'sw', type: 'switch', nodes: ['b', 'c'], state: { closed: true } },
    ],
    edges: [], reference: 'c', allowShortCircuit: true,
  };
  const shortApplied = await ok('action', 'apply_document', { document: allowedShort },
    { revision, requestId: requestId('short-allowed') });
  revision = shortApplied.revision;
  const shortRun = await runAndMeasurements(revision, 'short');
  assert.equal(shortRun.run.result.summary.shortCircuit, 1);
  assert.ok(shortRun.run.result.devices.find((item) => item.id === 'fu'));
  record('explicit_short_fault_simulation', {
    shortCircuit: shortRun.run.result.summary.shortCircuit,
    faults: shortRun.run.result.summary.faultCount,
  });

  // Restore a metered sample (the preceding short sample has no meters), then
  // generate two real records and clear through the declared semantic action.
  const meteredBeforeClear = await ok('action', 'load_sample',
    { kind: 'parallel', closed: true },
    { revision, requestId: requestId('sample-before-clear') });
  revision = meteredBeforeClear.revision;
  await frame.evaluate(() => {
    window.__lab.getState().recordData();
    window.__lab.getState().recordData();
  });
  const recordsBeforeClear = await frame.evaluate(() => window.__lab.getState().records.length);
  assert.equal(recordsBeforeClear, 2, 'two meter records should exist before clear_records');
  const beforeClearRun = await runAndMeasurements(revision, 'before-clear-records');
  const readingsBeforeClear = readingSnapshot(beforeClearRun.measurements);
  const clearAction = await ok('action', 'clear_records', {},
    { revision, requestId: requestId('clear-records') });
  revision = clearAction.revision;
  const recordsAfterClear = await frame.evaluate(() => window.__lab.getState().records.length);
  assert.equal(recordsAfterClear, 0);
  assert.equal(clearAction.state.applied, 'records_cleared');
  const afterClearRun = await runAndMeasurements(revision, 'after-clear-records');
  const readingsAfterClear = readingSnapshot(afterClearRun.measurements);
  assert.deepEqual(readingsAfterClear, readingsBeforeClear,
    'clear_records must not alter circuit electrical measurements');
  record('clear_records_before_after', {
    recordsBefore: recordsBeforeClear, recordsAfter: recordsAfterClear,
    readingsBefore: readingsBeforeClear,
    readingsAfter: readingsAfterClear,
  });

  const sampleEvidence = [];
  const finalSampleRuns = {};
  for (const kind of ['series', 'parallel', 'short']) {
    // Each sample is an independent physical setup.  In particular the short
    // sample's fuse may have blown in the preceding fault simulation; reset
    // protection before asserting that a newly loaded short path is detected.
    if (kind === 'short') {
      const protectionReset = await ok('action', 'reset', {},
        { revision, requestId: requestId('before-short-sample-reset') });
      revision = protectionReset.revision;
    }
    const beforeDocument = await currentDocument();
    const beforeState = await currentApiState();
    const before = {
      name: beforeDocument?.name ?? null,
      components: beforeDocument?.components.length ?? 0,
      reference: beforeDocument?.reference ?? null,
      nodeVoltageN0: beforeState.topology.nodeVoltages.n0 ?? null,
    };
    const beforeRun = await runAndMeasurements(revision, `before-sample-${kind}`);
    before.readings = readingSnapshot(beforeRun.measurements);
    before.sourceCurrentA = before.readings.sourceCurrent;
    const sampleArgs = kind === 'series'
      ? { kind, r1: 40, r2: 60, emf: 9, closed: true }
      : kind === 'parallel'
        ? { kind, r1: 30, r2: 15, emf: 6, closed: true }
        : { kind, closed: true };
    const loaded = await ok('action', 'load_sample', sampleArgs,
      { revision, requestId: requestId(`load-sample-${kind}`) });
    revision = loaded.revision;
    if (kind === 'short') {
      const freshProtection = await ok('action', 'reset', {},
        { revision, requestId: requestId('short-sample-fresh-protection') });
      revision = freshProtection.revision;
    }
    const afterDocument = await currentDocument();
    const afterState = await currentApiState();
    assert.notEqual(afterDocument?.name, before.name, `${kind}: sample name should change`);
    if (kind === 'series') {
      assert.equal(afterDocument.components.find((item) => item.id === 'r1').params.R, 40);
      assert.equal(afterDocument.components.find((item) => item.id === 'r2').params.R, 60);
      assert.equal(afterDocument.components.find((item) => item.id === 'bat').params.emf, 9);
      assert.equal(afterDocument.components.find((item) => item.id === 'sw').state.closed, true);
      assert.ok(afterState.topology.nodeVoltages.n0 > 0
        && afterState.topology.nodeVoltages.n0 < 9, 'series source terminal voltage under load');
    } else if (kind === 'parallel') {
      assert.equal(afterDocument.components.find((item) => item.id === 'r1').params.R, 30);
      assert.equal(afterDocument.components.find((item) => item.id === 'r2').params.R, 15);
      assert.equal(afterDocument.reference, 'n3');
      assert.ok(afterState.topology.nodeVoltages.n0 > 0
        && afterState.topology.nodeVoltages.n0 < 6, 'parallel source terminal voltage under load');
    } else {
      assert.equal(afterDocument.components.length, 3);
      assert.ok(afterDocument.components.some((item) => item.id === 'fu'));
      assert.equal(afterDocument.allowShortCircuit, true);
      assert.equal(afterState.shortPaths.length > 0, true);
    }
    const sampleRun = await runAndMeasurements(revision, `sample-${kind}`);
    finalSampleRuns[kind] = sampleRun;
    const item = {
      kind,
      args: sampleArgs,
      before,
      after: {
        name: afterDocument.name,
        components: afterDocument.components.length,
        reference: afterDocument.reference,
        nodeVoltageN0: afterState.topology.nodeVoltages.n0 ?? null,
        simulationTimeS: sampleRun.measurements.values.simulationTime.value,
        sourceCurrentA: sampleRun.measurements.values.sourceCurrent.value,
        equivalentResistanceOhm: sampleRun.measurements.values.equivalentResistance.value,
        shortCircuit: sampleRun.measurements.values.shortCircuit.value,
        readings: readingSnapshot(sampleRun.measurements),
      },
    };
    sampleEvidence.push(item);
    record(`load_sample_${kind}_before_after`, item);
  }

  const capability = await frame.evaluate(async () => (await fetch('./capabilities.v1.json')).json());
  const declaredActions = Object.keys(capability.semanticActions);
  const missingActions = declaredActions.filter((name) => !verifiedActions.has(name));
  assert.deepEqual(missingActions, [], `undeclared/unverified semantic actions: ${missingActions}`);
  const declared = Object.keys(capability.measurements);
  for (const key of declared) {
    assert.ok(Object.hasOwn(openRun.measurements.values, key), `missing measurement ${key}`);
  }
  record('all_declared_measurements_present', { count: declared.length });

  // Strict per-field evidence across all real contexts exercised above.
  const measurementContexts = [];
  const addMeasurementContext = (id, run, extra = {}) => {
    const context = {
      id, runId: run.run.runId, revision: run.run.revision,
      values: run.measurements.values,
      state: run.run.result?.summary || null,
      ...extra,
    };
    measurementContexts.push(context);
    return context;
  };
  addMeasurementContext('series-closed', seriesRun);
  addMeasurementContext('series-r1-30', parameterRun);
  addMeasurementContext('parallel-closed', parallelRun);
  addMeasurementContext('open-switch', openRun);
  addMeasurementContext('explicit-short-fault', shortRun);
  addMeasurementContext('before-clear-records', beforeClearRun);
  addMeasurementContext('after-clear-records', afterClearRun);

  // The base samples have no galvanometer. Add a real galvanometer branch to
  // the parallel network, with its declared sensitive range and finite readout.
  const galvanometerDoc = createSampleDocument('parallel', { switchClosed: true });
  galvanometerDoc.name = 'galvanometer-measurement';
  galvanometerDoc.nodes.push({ id: 'ng' });
  galvanometerDoc.components.push(
    { id: 'rg', type: 'resistor', nodes: ['n2', 'ng'], params: { R: 1000 } },
    { id: 'ga', type: 'galvanometer', nodes: ['ng', 'n3'], params: { Ig: 0.003, Rg: 100 } },
  );
  const galvanometerApplied = await ok('action', 'apply_document',
    { document: galvanometerDoc },
    { revision, requestId: requestId('galvanometer-document') });
  revision = galvanometerApplied.revision;
  const galvanometerRun = await runAndMeasurements(revision, 'galvanometer');
  closeTo(galvanometerRun.measurements.values.galvanometerReading.value,
    galvanometerRun.run.result.devices.find((item) => item.id === 'ga').reading.value,
    1e-9, 'bridge galvanometer measurement');
  addMeasurementContext('galvanometer-branch', galvanometerRun);

  for (const item of sampleEvidence) {
    // sampleEvidence keeps the complete row values through after.measurements
    // when available; the final fresh sample run is appended below as needed.
    if (item.run) addMeasurementContext(`sample-${item.kind}`, item.run);
  }
  for (const [kind, run] of Object.entries(finalSampleRuns)) {
    addMeasurementContext(`sample-final-${kind}`, run);
  }
  const measurementEvidence = {};
  const rejected = {};
  for (const name of declared) {
    const definition = capability.measurements[name];
    const observations = [];
    for (const context of measurementContexts) {
      const row = context.values?.[name];
      if (row === undefined) continue;
      const raw = row?.value ?? null;
      let valid = ['computed', 'state_snapshot'].includes(row?.status)
        && raw !== null && raw !== undefined;
      if (valid && definition.valueType === 'number') {
        valid = typeof raw === 'number' && Number.isFinite(raw)
          && (definition.valueType !== 'integer' || Number.isInteger(raw));
      } else if (valid && definition.valueType === 'integer') {
        valid = typeof raw === 'number' && Number.isFinite(raw) && Number.isInteger(raw);
      } else if (valid && definition.valueType === 'string') {
        valid = typeof raw === 'string' && raw.length > 0;
      } else if (valid && definition.valueType === 'boolean') {
        valid = typeof raw === 'boolean';
      }
      observations.push({
        value: raw, unit: row?.unit ?? definition.unit, status: row?.status || 'missing',
        reason: row?.reason || null, context: context.id, runId: context.runId, valid,
      });
    }
    const accepted = observations.filter((item) => item.valid).at(-1) || null;
    measurementEvidence[name] = {
      value: accepted?.value ?? observations.at(-1)?.value ?? null,
      unit: accepted?.unit ?? definition.unit,
      status: accepted?.status ?? observations.at(-1)?.status ?? 'missing',
      reason: accepted ? null : (observations.at(-1)?.reason || null),
      context: accepted?.context ?? observations.at(-1)?.context ?? null,
      runId: accepted?.runId ?? observations.at(-1)?.runId ?? null,
      valid: Boolean(accepted),
      observations,
    };
    if (!accepted) rejected[name] = measurementEvidence[name];
  }
  report.results[0].contexts = measurementContexts;
  report.results[0].measurementEvidence = measurementEvidence;
  report.results[0].measurementFailures = Object.keys(rejected);
  report.results[0].allMeasurementsFinite = Object.keys(rejected).length === 0;
  if (Object.keys(rejected).length) {
    throw new Error(`measurements lacking valid context: ${Object.keys(rejected).join(',')}`);
  }

  report.results[0].status = 'pass';
  report.results[0].parameterCount = Object.keys(capability.parameters).length;
  report.results[0].parametersVerified = Object.keys(capability.parameters);
  // Name-level evidence: one declared object parameter, with the complete
  // normalized non-default document in expected/actual and an exact readback.
  const documentParameterEvidence = {
    name: 'document',
    expected: expectedConfiguration.value,
    actual: configuredReadback,
    ack: configured.params.document,
    ok: JSON.stringify(configuredReadback) === JSON.stringify(expectedConfiguration.value)
      && JSON.stringify(configured.params.document) === JSON.stringify(expectedConfiguration.value),
    context: 'configure_document_nondefault_full_roundtrip',
  };
  report.results[0].parameterReadback = { document: documentParameterEvidence };
  report.results[0].readback = { document: documentParameterEvidence };
  report.results[0].parameterEvidence = [documentParameterEvidence];
  report.results[0].allParametersRoundtrip = documentParameterEvidence.ok;
  assert.equal(documentParameterEvidence.ok, true, 'complete document parameter evidence must match');
  report.results[0].actionCount = declaredActions.length;
  report.results[0].actionsVerifiedCount = declaredActions.filter((name) => verifiedActions.has(name)).length;
  report.results[0].actionsVerified = declaredActions.filter((name) => verifiedActions.has(name));
  report.results[0].allDeclaredActionsVerified = missingActions.length === 0;
  report.results[0].measurementCount = declared.length;
  report.results[0].measurementsVerified = declared;
  report.results[0].sampleEvidence = sampleEvidence;
  report.status = 'pass';
} catch (error) {
  report.status = 'fail';
  report.error = { message: error.message, stack: error.stack };
  if (report.results[0]) report.results[0].status = 'fail';
  console.error('FAIL', error);
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  report.pageErrors = pageErrors;
  report.consoleErrors = consoleErrors;
  if (report.status === 'pass') {
    assert.deepEqual(pageErrors, [], 'browser pageerror must be zero');
  }
  const output = path.resolve(root, reportRelative);
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log('REPORT', output);
  await browser.close();
}

