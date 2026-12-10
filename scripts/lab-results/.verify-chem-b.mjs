#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href
  : pathToFileURL('C:/Users/13882/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs').href);
const base = process.env.LAB_BASE_URL || 'http://127.0.0.1:4174';
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_EXECUTABLE || 'C:/Users/13882/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
const page = await context.newPage();
const report = {
  schemaVersion: 1, kind: 'chemistry_macro_19_30_labhost_verification', status: 'running',
  startedAt: new Date().toISOString(), base,
  verificationPath: 'real portal iframe and LabHost configure/action/run/getMeasurements',
  results: {},
};
const queue = [];
for (let n = 19; n <= 30; n++) queue.push(n);

function errorCopy(error) {
  return { code: error.code || null, message: error.message, details: error.details || null };
}

async function openPortal(id) {
  await page.goto(`${base}/#/experiment/${id}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const ready = await page.evaluate(() => Boolean(window.__vepLabPanel?.host?.ready)).catch(() => false);
    if (ready) {
      await page.waitForTimeout(300);
      return;
    }
    await page.waitForTimeout(400);
  }
  throw new Error(`LabHost not ready for ${id}`);
}

async function hostCall(method, ...args) {
  const outcome = await page.evaluate(async ({ method, args }) => {
    const host = window.__vepLabPanel?.host;
    if (!host) return { ok: false, error: { code: 'NO_HOST', message: 'host missing' } };
    try { return { ok: true, value: await host[method](...args) }; }
    catch (error) { return { ok: false, error: { code: error.code, message: error.message, details: error.details } }; }
  }, { method, args });
  if (!outcome.ok) throw Object.assign(new Error(outcome.error.message), outcome.error);
  return outcome.value;
}

let revision = 0;
let requestCounter = 0;
function requestId(prefix) { requestCounter += 1; return `verify-b-${prefix}-${requestCounter}`; }
async function configure(params) {
  const result = await hostCall('configure', revision, params, { requestId: requestId('configure') });
  revision = result.revision;
  return result;
}
async function action(name) {
  const result = await hostCall('action', name, {}, { requestId: requestId(name), revision });
  assert.equal(result.name, name);
  return result.state;
}
async function invalidConfigure(params, expectedCode) {
  const before = revision;
  let error = null;
  try { await hostCall('configure', revision, params, { requestId: requestId('invalid') }); }
  catch (e) { error = e; }
  assert.ok(error, 'invalid configure must reject');
  if (expectedCode) assert.equal(error.code, expectedCode, JSON.stringify(error));
  revision = before;
  return errorCopy(error);
}
async function invalidAction(name, args = {}) {
  let error = null;
  try { await hostCall('action', name, args, { requestId: requestId('bad-action'), revision }); }
  catch (e) { error = e; }
  assert.ok(error, `invalid action ${name} must reject`);
  return errorCopy(error);
}
async function runMeasurements() {
  const ran = await hostCall('run', revision, { requestId: requestId('run'), runTimeoutMs: 60000 });
  const values = await hostCall('getMeasurements', ran.runId, {
    revision, requestId: requestId('measurements'),
  });
  return { run: ran, values: values.values };
}
async function childState() {
  const frame = page.frames().find((f) => /experiments\/chemistry\/macro\/chem-(19|2\d|30)-/.test(f.url()));
  assert.ok(frame, 'experiment frame missing');
  return frame.evaluate(() => {
    const a = window.__af;
    const s = typeof a.sim === 'function' ? a.sim() : a.sim;
    return {
      P: JSON.parse(JSON.stringify(s.P)), t: s.t ?? s.time,
      ...Object.fromEntries(Object.keys(s).filter((key) => {
        const value = s[key];
        return typeof value !== 'function' && (value === null || ['string', 'number', 'boolean'].includes(typeof value));
      }).map((key) => [key, s[key]])),
      S: s.S ? JSON.parse(JSON.stringify(s.S)) : null,
      direct: Object.fromEntries(Object.keys(s).filter((k) => [
        'nOut', 'nIn', 'decIn', 'co2Out', 'co2In', 'turA', 'turB', 'av3', 'av4', 'p5', 'p6',
        'gasLeft', 'cWater', 'dryIn', 'wetIn', 'tube1', 'tube2', 'tube3', 'litmusAdded', 'agAdded', 'lampOn', 'o2', 'splintLit',
        'weighed', 'beakerWater', 'dissolved', 'cooled', 'transferred', 'washes', 'filled', 'mixed', 'cFinal', 'flaskVol',
        'boiled', 'waterV', 'oilV', 'naohV', 'naohDone', 'feOH2', 'ox', 'obsT',
        'time', 'tubes', 'nSO2', 'fuch', 'fuchRec', 'kmno', 'limeTurb', 'litmusRed', 'tempC',
        'plugIn', 'copperIn', 'acidIn', 'waterIn', 'T', 'conv', 'so2Ml', 'sugarAcidIn', 'sugarBlack', 'dryMl',
        'checked', 'loaded', 'capOff', 'lit', 'preheated', 'tubeFull', 'purity', 'paper', 'paperBlue', 'Vc', 'nh3Made',
        'injected', 'clampOpen', 'endReason', 'pressure', 'Vliq', 'pH',
        'acidVol', 'znIn', 'cuIn', 'polishZn', 'polishCu', 'closed', 'wired', 'I', 'vH2Cu', 'mZn',
        'ch4Open', 'cl2Open', 'nCH4', 'nCl2', 'nHCl', 'nOil', 'level', 'collected',
        'wireT', 'etal', 'nCuOB', 'nCuOT', 'sampled', 'added', 'bT', 'brick',
      ].includes(k) && (typeof s[k] !== 'object' || k === 'tubes')).map((k) => [k, s[k]])),
    };
  });
}

const scenarios = {
  19: [
    ['addOuterSample', { nOut: (v) => v > 0 }],
    ['addInnerSample', { nIn: (v) => v > 0 }],
    ['assembleApparatus', {}],
    ['lightLamp', { lamp: true }],
    ['advanceTime', {}],
    ['extinguishLamp', { cap: true }],
    ['liftDeliveryTube', { lift: true }],
    ['addNa2CO3ToTube3', {}], ['addNaHCO3ToTube4', {}],
    ['addAcidToTube3', { av3: (v) => v > 0 }], ['addAcidToTube4', { av4: (v) => v > 0 }],
    ['addReagentToTube5', { r5: (v) => v > 0 }], ['addReagentToTube6', { r6: (v) => v > 0 }],
  ],
  20: [
    ['openClip', { clipOpen: true }], ['advanceTime', {}],
    ['placeCloths', { dryIn: true, wetIn: true }],
    ['fillChlorineWater', { tube1: true, tube2: true, tube3: true }],
    ['addLitmus', { litmusAdded: true }], ['addSilverNitrate', { agAdded: true }],
    ['turnOnUvLamp', { lampOn: true }], ['advanceTime', {}], ['testWithSplint', { splintLit: (v) => v > 0 }],
  ],
  21: [
    ['checkLeak', { leakChecked: true }], ['levelBalance', { leveled: true }],
    ['placeBeakerOnPan', { beakerOnPan: true }], ['addWeights', { weightsOn: true }],
    ['setRider', { riderSet: true }], ['addSolid', { weighed: true }],
    ['addDissolutionWater', { beakerWater: (v) => v >= 39.9 }],
    ['stirToDissolve', { dissolved: true }], ['coolSolution', { cooled: true }],
    ['insertGlassRod', { rodIn: true }], ['transferSolution', { transferred: true }],
    ['washAndTransfer', { washDone: true }], ['fillToNearMark', {}],
    ['addDropsToMark', { filled: true }], ['mixSolution', { mixed: true }], ['addWaterAfterMix', { addedAfterMix: (v) => v > 1.9 }],
  ],
  22: [
    ['lightLamp', { lampOn: true }], ['boilWater', { boiled: true }], ['capLamp', {}],
    ['pourWater', { waterV: (v) => v > 7.9 }], ['addOilLayer', { oilV: (v) => v >= 0.499 }],
    ['addNaoh', { naohDone: true, feOH2: (v) => v > 0 }],
    ['stirRod', { stirred: true }], ['observeConfiguredTime', { obsT: (v) => v >= 5 }],
  ],
  23: [
    ['addKscnToFe3', {}], ['addKscnToFe2', {}], ['addOxidantToFe2', {}],
    ['addPermanganateToTube3', {}], ['addIronPowderToTube4', {}], ['addCopperPowderToTube5', {}],
    ['advanceTime', {}],
  ],
  24: [['openClip', { clipOpen: true }], ['advanceTime', {}], ['lightLamp', { lampOn: true }], ['capLamp', {}], ['heatFuchsinToRecover', { fuchRec: (v) => v > 0.6 }], ['capLamp', {}]],
  25: [
    ['checkSealByGrip', { leakChecked: true }], ['unplugStopper', { plugIn: false }],
    ['addCopper', { copperIn: true }], ['addAcid', { acidIn: true }],
    ['lightLamp', { lampLit: true }], ['advanceTime', {}], ['capLamp', {}],
    ['addWater', { waterIn: (v) => v > 14.9 }], ['stirMixture', { stirred: true }],
    ['plugStopper', { plugIn: true }],
    ['addAcidToSugar', { sugarAcidIn: true }], ['openDryingClamp', {}], ['dryConfiguredGas', { dryMl: (v) => v >= 90 }],
  ],
  26: [
    ['immerseTubeInWater', { tubeIn: 1 }], ['checkSealByWarming', { checked: true }],
    ['returnTubeToCollection', { tubeIn: 2 }], ['loadMixture', { loaded: true }],
    ['clampTube', { clamped: true }], ['removeLampCap', { capOff: true }], ['lightLamp', { lit: true }],
    ['preheatTube', { preheated: true }], ['collectAmmonia', { tubeFull: true }],
    ['placeCotton', { cotton: true }], ['testFullWithPaper', { paperBlue: (v) => v > 0.6 }], ['capLamp', {}],
  ],
  27: [['injectDropperWater', { injected: true }], ['openClamp', { clampOpen: true }], ['closeClamp', { clampOpen: false }], ['openClamp', { clampOpen: true }], ['observeFountain', { endReason: (v) => typeof v === 'string' && v.length > 0 }]],
  28: [
    ['polishElectrodes', {}], ['addAcid', { acidVol: (v) => v > 0.249 }],
    ['insertZinc', { znIn: 'beaker' }], ['insertCopper', { cuIn: 'beaker' }],
    ['connectCircuit', { wired: true }], ['advanceTime', {}], ['reversePolarity', { reversed: true }],
  ],
  29: [
    ['openMethaneClip', { ch4Open: true }], ['collectMethane', { nCH4: (v) => v > 20 }], ['closeMethaneClip', {}],
    ['openChlorineClip', { cl2Open: true }], ['collectChlorine', { nCl2: (v) => v > 20 }], ['closeChlorineClip', {}],
    ['turnOnLamp', { lampOn: true }], ['advanceTime', {}], ['turnOffLamp', { lampOn: false }], ['advanceTime', {}],
  ],
  30: [
    ['lightLamp', { lampLit: true }], ['heatCopperWire', { wireT: (v) => v > 300 }],
    ['insertWireIntoEthanol', { etal: (v) => v > 0.02 }], ['drawSample', { sampled: true }],
    ['addSampleToCuoh2', { added: true }], ['heatCuoh2Tube', { brick: (v) => v > 0.001 }], ['capLamp', {}],
  ],
};

const parameterOverrides = {
  19: { flameTemp: 600, acidConc: 2.5, outerSample: 'na2co3', innerSample: 'nahco3', nested: 'yes', reagent: 'cacl2' },
  20: { flow: 1.2, light: 70, tail: 'naoh', clothPair: 'drywet' },
  21: { cTarget: 1.25, solidMass: 5, sight: 'level', washes: 2, cool: 'yes' },
  22: { feso4C: 0.35, naohC: 3, dropRate: 6, observationTime: 5, water: 'boiled', oilSeal: 'benzene', tipMode: 'below' },
  23: { ironConcentration: 0.12, dropVolume: 1, oxidant: 'cl2', fecl2Freshness: 'fresh', sample1: 'fecl3' },
  24: { flow: 1.2, heat: 1.1, fuchsinConcentration: 1, tail: 'naoh', limewater: 'fresh' },
  25: { acidVolume: 3, copperMass: 0.5, flameTemperature: 600, waterVolume: 15, pourRate: 1.5, sugarAcidVolume: 15, dryingGas: 'co2' },
  26: { heat: 1.1, mixtureMass: 3, dryer: 'soda', tilt: 'down', preheat: 'yes', seal: 'good', testPaper: 'wetRed' },
  27: { gas: 'nh3', liquid: 'water', fillFraction: 1, dropWaterML: 0.6, beakerWaterL: 0.75, leak: 0, indicator: 'phenol', temperatureC: 25 },
  28: { acidConcentration: 1.2, electrodeGapCM: 2, temperatureC: 25, electrolyte: 'acid', meterRangeA: '0.6' },
  29: { light: 60, flow: 1, ratio: '1:1', bath: 'brineLit', hood: 'hood' },
  30: { flameTemperature: 700, wireTurns: 3, ethanolVolumeML: 4, flameZone: 'outer', insertionMode: 'center', cuoh2Condition: 'fresh' },
};

try {
  for (const n of queue) {
    const dirs = await readdir(path.join(root, 'experiments/chemistry/macro'));
    const dir = dirs.find((name) => name.startsWith(`chem-${n}-`));
    const manifest = JSON.parse(await readFile(path.join(root, `experiments/chemistry/macro/${dir}/experiment.json`), 'utf8'));
    const capability = JSON.parse(await readFile(path.join(root, `experiments/chemistry/macro/${dir}/capabilities.v1.json`), 'utf8'));
    const record = {
      portalId: manifest.id, targetId: 'default', status: 'running', parameterCount: Object.keys(capability.parameters).length,
      actionsVerified: [], measurementsVerified: [], checks: [], gaps: [], nullEvidence: [],
    };
    const pageErrors = [];
    const onError = (error) => pageErrors.push(error.message);
    page.on('pageerror', onError);
    try {
      await openPortal(manifest.id);
      revision = await page.evaluate(() => window.__vepLabPanel.host.revision);
      const initial = await runMeasurements();
      record.initialMeasurements = Object.fromEntries(Object.entries(initial.values).map(([k, v]) => [k, { value: v.value, status: v.status, reason: v.reason || null }]));
      const nulls = Object.entries(initial.values).filter(([, v]) => v.value === null);
      for (const [name, value] of nulls) assert.equal(typeof value.reason, 'string');
      record.checks.push({ check: 'initial_run_and_null_reasons', nullCount: nulls.length });
      record.initialMeasurementEvidence = Object.fromEntries(Object.entries(initial.values).map(([name, value]) => [name, {
        value: value.value, unit: value.unit, status: value.status, reason: value.reason || null,
        evidence: value.value === null ? 'null_with_reason' : 'finite_model_value',
      }]));

      const params = parameterOverrides[n];
      const configured = await configure(params).catch((error) => {
        error.message += `; params=${JSON.stringify(params)}; declared=${JSON.stringify(Object.keys(capability.parameters))}`;
        throw error;
      });
      assert.deepEqual(configured.params, params);
      record.checks.push({ check: 'all_parameters_roundtrip', revision, count: Object.keys(params).length });
      await action('reset');
      revision = await page.evaluate(() => window.__vepLabPanel.host.revision);
      const swept = {};
      for (const [name, def] of Object.entries(capability.parameters)) {
        if (def.fixedByDefault) continue;
        let value;
        if (Array.isArray(def.enum)) value = def.enum.find((item) => item !== def.default) ?? def.default;
        else {
          const step = def.step || 1;
          const low = def.min + step;
          const high = def.max - step;
          value = def.default === def.min && low <= def.max ? low : (high >= def.min && high !== def.default ? high : def.min);
        }
        swept[name] = value;
      }
      const sweptAck = await configure(swept);
      for (const [name, value] of Object.entries(swept)) assert.equal(sweptAck.params[name], value, `sweep ${name}`);
      record.checks.push({ check: 'every_parameter_nondefault_roundtrip', count: Object.keys(swept).length, params: swept });
      await configure(params);
      await action('reset');
      revision = await page.evaluate(() => window.__vepLabPanel.host.revision);

      const unknown = await invalidConfigure({ __arbitrary: 1 });
      record.checks.push({ check: 'unknown_parameter_rejected', code: unknown.code });
      assert.equal(unknown.code, 'UNKNOWN_PARAMETER');
      const firstNumeric = Object.entries(capability.parameters).find(([, d]) => d.type === 'number');
      if (firstNumeric) {
        const [name, def] = firstNumeric;
        const bad = await invalidConfigure({ [name]: def.max + (def.step || 1) });
        assert.ok(['PARAM_OUT_OF_RANGE', 'PARAM_STEP_MISMATCH'].includes(bad.code), JSON.stringify(bad));
        record.checks.push({ check: 'out_of_range_rejected', field: name, code: bad.code });
      }
      const badAction = await invalidAction('evalArbitrary', { code: 'window.x=1' });
      record.checks.push({ check: 'unregistered_action_and_args_rejected', code: badAction.code });
      assert.equal(badAction.code, 'ACTION_NOT_ALLOWED');
      const argsError = await invalidAction('reset', { arbitrary: true });
      record.checks.push({ check: 'arbitrary_action_args_rejected', code: argsError.code });
      assert.equal(argsError.code, 'INVALID_ACTION');

      for (const [name, expectations] of scenarios[n]) {
        await action(name);
        const state = await childState();
        for (const [key, expected] of Object.entries(expectations)) {
          const actual = state.direct[key] ?? state[key] ?? state.S?.[key];
          if (typeof expected === 'function') assert.ok(expected(actual), `${name}.${key}=${actual}`);
          else assert.equal(actual, expected, `${name}.${key}`);
        }
        record.actionsVerified.push(name);
      }
      if (capability.semanticActions.advanceTime && !record.actionsVerified.includes('advanceTime')) {
        await action('advanceTime');
        record.actionsVerified.push('advanceTime');
      }
      const final = await runMeasurements();
      record.runId = final.run.runId;
      record.measurementsVerified = Object.keys(final.values);
      record.measurementEvidence = {};
      for (const [name, measurement] of Object.entries(final.values)) {
        assert.ok(measurement.unit && measurement.method && Number.isFinite(measurement.precision), name);
        if (measurement.value === null) assert.ok(measurement.reason, `${name} null reason`);
        record.measurementEvidence[name] = {
          value: measurement.value, unit: measurement.unit, status: measurement.status,
          reason: measurement.reason || null, method: measurement.method, precision: measurement.precision,
          evidence: measurement.value === null ? 'null_with_reason' : 'finite_model_value',
        };
      }
      const declaredMeasurements = Object.keys(capability.measurements);
      assert.deepEqual(record.measurementsVerified.sort(), [...declaredMeasurements].sort(), 'measurement declaration mismatch');
      const resetState = await action('reset');
      assert.ok(resetState.params, 'reset must return params');
      for (const [key, value] of Object.entries(params)) {
        if (!Object.hasOwn(capability.parameters, key)) continue;
        assert.equal(resetState.params[key], value, `reset preserved ${key}; actual=${JSON.stringify(resetState.params)}`);
      }
      record.actionsVerified.push('reset');
      const declaredActions = Object.keys(capability.semanticActions);
      const missingActions = declaredActions.filter((name) => !record.actionsVerified.includes(name));
      assert.deepEqual(missingActions, [], `declared actions not verified: ${missingActions.join(',')}`);
      record.checks.push({ check: 'reset_preserves_acknowledged_parameters' });
      record.status = 'pass';
      console.log('PASS', n, record.actionsVerified.length, record.measurementsVerified.length);
    } catch (error) {
      record.status = 'fail';
      record.error = errorCopy(error);
      console.error('FAIL', n, error.code, error.message);
    }
    record.pageErrors = pageErrors;
    page.off('pageerror', onError);
    report.results[manifest.id] = record;
    // Never write a partial report: the complete 12-page result is emitted once
    // from finally. This prevents a segmented run from overwriting full evidence.
    await page.goto('about:blank').catch(() => {});
  }
  report.status = Object.values(report.results).every((r) => r.status === 'pass') ? 'pass' : 'fail';
} catch (error) {
  report.status = 'fail';
  report.fatal = errorCopy(error);
  console.error('FATAL', error);
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  await mkdir(path.join(root, 'scripts/lab-results'), { recursive: true });
  await writeFile(path.join(root, 'scripts/lab-results/chem-batch-b.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await browser.close();
}
if (report.status === 'fail') process.exitCode = 1;
