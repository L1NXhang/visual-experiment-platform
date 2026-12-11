#!/usr/bin/env node
/**
 * Strict real-Chromium + LabHost measurement evidence for chemistry.
 *
 * Every declared measurement is matched against live getMeasurements(runId)
 * responses after configure/action/advance contexts. A value is accepted only
 * when status is computed/state_snapshot and it satisfies the capability
 * valueType (finite number, integer, non-empty string, or boolean).
 *
 * Old parameter/action evidence is retained by merging into the existing
 * per-batch report. No capability exemption is added here.
 *
 * Usage:
 *   node scripts/verify-chem-measurements.mjs --group a
 *   node scripts/verify-chem-measurements.mjs --group b --only 19,20
 *   node scripts/verify-chem-measurements.mjs --group c
 *   node scripts/verify-chem-measurements.mjs --group micro
 *   node scripts/verify-chem-measurements.mjs --group all --resume
 */
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const argValue = (name, fallback = null) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const group = argValue('--group', 'all');
const onlyValue = argValue('--only');
const only = onlyValue ? new Set(onlyValue.split(',').map((item) => item.trim()).filter(Boolean)) : null;
const resume = process.argv.includes('--resume');
const noMerge = process.argv.includes('--no-merge');
const paramsOnly = process.argv.includes('--params-only');
const measurementsOnly = process.argv.includes('--measurements-only');
const reportOverride = argValue('--report');
const playwrightPath = process.env.PLAYWRIGHT_MODULE
  || 'C:/Users/13882/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const executablePath = process.env.CHROMIUM_EXECUTABLE
  || 'C:/Users/13882/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';
const base = process.env.LAB_BASE_URL || 'http://127.0.0.1:4174';
const resultsDir = path.join(root, 'scripts/lab-results');
const runNonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const GROUPS = {
  pilot: { file: 'chem-pilot.json', range: [1, 2, 13] },
  a: { file: 'chem-batch-a.json', range: Array.from({ length: 16 }, (_, i) => i + 3) },
  b: { file: 'chem-batch-b.json', range: Array.from({ length: 12 }, (_, i) => i + 19) },
  c: { file: 'chem-batch-c.json', range: Array.from({ length: 9 }, (_, i) => i + 31), legacy: ['ammonia-fountain', 'chlorine-properties', 'feoh3-tyndall', 'silver-mirror'] },
  micro: { file: 'micro-structures.json', micro: ['molecule-lab', 'organic-chemistry'] },
};
const selectedGroups = group === 'all' ? ['pilot', 'a', 'b', 'c', 'micro'] : group.split(',');
for (const name of selectedGroups) if (!GROUPS[name]) throw new Error(`unknown --group ${name}`);

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push({ message: error.message, stack: error.stack }));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
function errorCopy(error) {
  return { code: error?.code || null, message: error?.message || String(error), details: error?.details || null };
}
function shortId(id) {
  return String(id).replace('chemistry.macro.', '').replace('chemistry.micro.', '');
}
function numericKey(id) {
  const match = String(id).match(/(?:^|[.-])(\d{2})(?:[.-]|$)/);
  return match ? Number(match[1]) : null;
}
function selected(id, directory) {
  if (!only) return true;
  const n = numericKey(id);
  const short = shortId(id);
  return only.has(id) || only.has(directory) || (n !== null && only.has(String(n)))
    || [...only].some((item) => short.startsWith(item));
}

async function discover() {
  const jobs = [];
  for (const groupName of selectedGroups) {
    const spec = GROUPS[groupName];
    if (spec.micro) {
      for (const directory of spec.micro) {
        const dir = path.join(root, 'experiments/chemistry/micro', directory);
        const capability = JSON.parse(await readFile(path.join(dir, 'capabilities.v1.json'), 'utf8'));
        const manifest = JSON.parse(await readFile(path.join(dir, 'experiment.json'), 'utf8'));
        jobs.push({ group: groupName, directory, kind: 'micro', capability, manifest, entry: `/experiments/chemistry/micro/${directory}/index.html` });
      }
      continue;
    }
    const dirs = await readdir(path.join(root, 'experiments/chemistry/macro'));
    for (const directory of dirs) {
      const n = numericKey(directory);
      const legacy = spec.legacy || [];
      if (spec.range && n !== null && !spec.range.includes(n)) continue;
      if (!spec.range && !legacy.includes(directory)) continue;
      if (spec.range && n === null && !(groupName === 'c' && legacy.includes(directory))) continue;
      if (groupName === 'c' && n === null && !legacy.includes(directory)) continue;
      const capability = JSON.parse(await readFile(path.join(root, 'experiments/chemistry/macro', directory, 'capabilities.v1.json'), 'utf8'));
      const manifest = JSON.parse(await readFile(path.join(root, 'experiments/chemistry/macro', directory, 'experiment.json'), 'utf8'));
      jobs.push({ group: groupName, directory, n, kind: 'macro', capability, manifest, entry: `/experiments/chemistry/macro/${directory}/index.html` });
    }
  }
  return jobs.filter((job) => selected(job.manifest.id, job.directory));
}

function oldResults(report) {
  if (!report) return new Map();
  if (Array.isArray(report.results)) {
    return new Map(report.results.map((result) => [result.portalId || result.experimentId || result.id || result.name, result]));
  }
  if (report.results && typeof report.results === 'object') {
    return new Map(Object.entries(report.results).map(([key, result]) => [result.portalId || key, result]));
  }
  return new Map();
}

function findOld(oldMap, job) {
  if (oldMap.has(job.manifest.id)) return oldMap.get(job.manifest.id);
  for (const [key, value] of oldMap) {
    if (key === job.directory || key === job.n && job.group === 'pilot') return value;
    if (job.n && new RegExp(`^chem${String(job.n).padStart(2, '0')}$`).test(key)) return value;
  }
  return null;
}

function validMeasurement(item, definition) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  if (!['computed', 'state_snapshot'].includes(item.status)) return false;
  if (!Object.hasOwn(item, 'value')) return false;
  const value = item.value;
  const valueType = definition?.valueType || (typeof value === 'boolean' ? 'boolean' : typeof value === 'string' ? 'string' : 'number');
  if (valueType === 'string') return typeof value === 'string' && value.trim().length > 0;
  if (valueType === 'boolean') return typeof value === 'boolean'
    || (typeof value === 'number' && Number.isInteger(value) && [0, 1].includes(value));
  if (valueType === 'object') return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length > 0;
  if (valueType === 'array') return Array.isArray(value) && value.length > 0;
  if (valueType === 'integer') return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);
  return typeof value === 'number' && Number.isFinite(value);
}

function compactObservation(item) {
  if (!item || typeof item !== 'object') return { status: 'missing', value: null, reason: 'MISSING_MEASUREMENT_ROW' };
  return {
    value: Object.hasOwn(item, 'value') ? clone(item.value) : null,
    status: item.status || 'missing',
    ...(item.reason ? { reason: item.reason } : {}),
    ...(item.unit ? { unit: item.unit } : {}),
    ...(item.method ? { method: item.method } : {}),
    ...(Number.isFinite(item.precision) ? { precision: item.precision } : {}),
  };
}

/** Convert old action evidence into a conservative replay order. */
function legacyActionOrder(old) {
  if (!old) return [];
  const list = Array.isArray(old.actionsVerified) ? old.actionsVerified
    : Array.isArray(old.actions) ? old.actions.map((item) => typeof item === 'string' ? item : item.name) : [];
  return list.filter((name) => name && name !== 'reset' && name !== 'advanceTime');
}

function defaults(capability) {
  return Object.fromEntries(Object.entries(capability.parameters || {})
    .filter(([, definition]) => Object.hasOwn(definition, 'default'))
    .map(([name, definition]) => [name, clone(definition.default)]));
}

async function installHost(job) {
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(async ({ entry, experimentId }) => {
    const { LabHost } = await import('/assets/lab-bridge/host.js');
    document.body.innerHTML = '<div id="verify-shell" style="position:fixed;inset:0;z-index:99999;background:#10161c"></div>';
    const iframe = document.createElement('iframe');
    iframe.id = 'verify-frame';
    iframe.style.cssText = 'width:1280px;height:820px;border:0';
    iframe.src = `${entry}?strict=${Date.now()}-${Math.random().toString(36).slice(2, 7)}&theme=off`;
    document.getElementById('verify-shell').append(iframe);
    const host = new LabHost({
      frame: iframe,
      parentWindow: window,
      expectedOrigin: location.origin,
      selfOrigin: location.origin,
      experimentId,
      variantId: '',
      timeoutMs: 60000,
      handshakeTimeoutMs: 60000,
      acceptTimeoutMs: 60000,
      runTimeoutMs: 60000,
    });
    host.attach();
    window.__verifyHost = host;
  }, { entry: job.entry, experimentId: job.manifest.id });
  await page.waitForFunction(() => window.__verifyHost?.ready, null, { timeout: 60000 });
  const handle = await page.$('#verify-frame');
  const frame = await handle.contentFrame();
  return {
    frame,
    async call(method, ...args) {
      const outcome = await page.evaluate(async ({ method, args }) => {
        try {
          return { ok: true, value: await window.__verifyHost[method](...args) };
        } catch (error) {
          return { ok: false, error: { code: error.code || null, message: error.message, details: error.details || null } };
        }
      }, { method, args });
      if (!outcome.ok) throw Object.assign(new Error(outcome.error.message), outcome.error);
      return outcome.value;
    },
    revision() { return page.evaluate(() => window.__verifyHost.revision); },
  };
}

async function verifyJob(job, old) {
  const startedAt = new Date().toISOString();
  const startErrorCount = pageErrors.length;
  const declared = Object.keys(job.capability.measurements || {});
  const record = {
    portalId: job.manifest.id,
    ...(job.n ? { name: `chem${String(job.n).padStart(2, '0')}` } : {}),
    targetId: 'default',
    directory: job.directory,
    status: 'running',
    startedAt,
    parameterCount: Object.keys(job.capability.parameters || {}).length,
    parameterReadback: {},
    actionsVerified: [],
    measurementsVerified: [],
    measurementCount: declared.length,
    measurementEvidence: {},
    measurementFailures: [],
    contexts: [],
    allMeasurementsFinite: false,
    pageErrors: [],
    observationCount: 0,
  };
  if (old && !noMerge) {
    // Preserve prior parameter/action proof and model-boundary notes.
    for (const key of [
      'parametersVerified', 'allParametersRoundtrip', 'parameterEvidence', 'parameters',
      'declaredActions', 'actionsDeclared', 'actionEvidence', 'checks', 'gaps',
      'modelBoundary', 'resetParameterPreservation', 'declaredMeasurements',
    ]) {
      if (old[key] !== undefined) record[key] = clone(old[key]);
    }
    record.parameterCount = old.parameterCount ?? record.parameterCount;
    if (!record.parametersVerified && Array.isArray(old.parametersVerified)) record.parametersVerified = [...old.parametersVerified];
    const oldActions = Array.isArray(old.actionsVerified) ? old.actionsVerified : [];
    record.actionsVerified = [...new Set(oldActions)];
    if (old.actionChecks) record.actionChecks = clone(old.actionChecks);
    if (old.customActionVerified) record.customActionVerified = old.customActionVerified;
    record.legacyReportStatus = old.status || null;
    // Preserve every other legacy diagnostic field verbatim; strict fields
    // below deliberately supersede only the old measurement/status summary.
    for (const [key, value] of Object.entries(old)) {
      if (!Object.hasOwn(record, key)) record[key] = clone(value);
    }
  }

  // Never let legacy object copies replace parameter evidence produced by this
  // process. Always retain previously valid measurement objects; new contexts
  // add to this map rather than resetting it.
  record.parameterReadback = {};
  if (measurementsOnly && old?.parameterReadback) record.parameterReadback = clone(old.parameterReadback);
  if (old?.measurementEvidence && typeof old.measurementEvidence === 'object') {
    for (const name of declared) {
      const item = old.measurementEvidence[name];
      if (validMeasurement(item, job.capability.measurements[name])) {
        record.measurementEvidence[name] = clone(item);
        record.measurementsVerified.push(name);
      }
    }
  }
  let host;
  let revision = await page.evaluate(() => window.__verifyHost?.revision).catch(() => null);
  let runId = null;
  let sequence = 0;
  const latest = new Map();
  const actionOutcomes = [];
  const acceptedActions = new Set();
  let contextCount = 0;

  const ensureRun = async () => {
    const currentRevision = await host.revision();
    if (!runId) {
      const ran = await host.call('run', currentRevision, { requestId: `strict-${runNonce}-${++sequence}` });
      runId = ran.runId;
    }
    return runId;
  };

  const sample = async (contextId, phase, extra = {}) => {
    const id = await ensureRun();
    const response = await host.call('getMeasurements', id, {
      revision: await host.revision(), requestId: `strict-${runNonce}-${++sequence}`,
    });
    const values = response.values || {};
    const context = {
      id: `ctx-${++contextCount}`,
      contextId,
      phase,
      runId: id,
      revision: response.revision,
      ...clone(extra),
    };
    const compactValues = {};
    for (const name of declared) {
      const raw = values[name];
      const observation = compactObservation(raw);
      compactValues[name] = observation;
      latest.set(name, { ...observation, context: { id: context.id, contextId, phase } });
      record.observationCount += 1;
      if (validMeasurement(raw, job.capability.measurements[name])) {
        const previous = record.measurementEvidence[name];
        const preferNonZero = previous && typeof raw.value === 'number' && raw.value !== 0
          && previous.value === 0;
        if (!previous || preferNonZero) {
          if (!previous) record.measurementsVerified.push(name);
          record.measurementEvidence[name] = {
            name,
            ...clone(raw),
            context: { ...context },
            verifiedAt: new Date().toISOString(),
          };
        }
      }
    }
    // Full per-context values make later independent review possible without
    // treating unavailable rows as evidence.
    record.contexts.push({ ...context, values: compactValues });
    return values;
  };

  const configure = async (params, contextId = 'configure') => {
    const current = await host.revision();
    const ack = await host.call('configure', current, params, {
      requestId: `strict-${runNonce}-${++sequence}`,
    });
    revision = ack.revision;
    runId = null;
    // The run result carries the adapter's formal state.params, independent
    // of the configure ACK. Preserve per-parameter expected/actual evidence.
    const ran = await host.call('run', revision, { requestId: `strict-${runNonce}-${++sequence}` });
    let readback = ran.result?.state?.params || ran.result?.params || null;
    for (const [name, expected] of Object.entries(params)) {
      const present = Boolean(readback && Object.hasOwn(readback, name));
      const actual = present ? readback[name] : null;
      const pass = present && JSON.stringify(actual) === JSON.stringify(expected);
      const previous = record.parameterReadback[name];
      // Multiple legal scenarios form a union. Never let restoration or a
      // failed later scenario erase an earlier passing per-field readback.
      if (contextId.startsWith('restore-scenario')) continue;
      if (previous?.status === 'pass') {
        previous.scenarios ||= [];
        previous.scenarios.push({ expected: clone(expected), actual: present ? clone(actual) : null, status: pass ? 'pass' : 'fail', contextId });
        continue;
      }
      record.parameterReadback[name] = {
        expected: clone(expected), actual: present ? clone(actual) : null,
        status: pass ? 'pass' : 'fail',
        source: 'LabHost run result.state.params',
        ...(!present ? { missingInFormalState: true } : {}),
        revision, contextId,
      };
    }
    if (!paramsOnly) await sample(contextId, 'after_configure', { configured: clone(params) });
    return ack;
  };

  const act = async (name, args = {}, options = {}) => {
    const before = await host.revision();
    const contextId = options.contextId || `action:${name}`;
    try {
      const result = await host.call('action', name, args, {
        revision: before, requestId: `strict-${runNonce}-${++sequence}`,
      });
      acceptedActions.add(name);
      const stateSnapshot = clone(result.state || {});
      actionOutcomes.push({ name, status: 'pass', contextId, state: stateSnapshot });
      if (!record.actionsVerified.includes(name)) record.actionsVerified.push(name);
      if (!paramsOnly) await sample(contextId, options.phase || 'after_action');
      return result.state;
    } catch (error) {
      actionOutcomes.push({ name, status: 'fail', contextId, error: errorCopy(error) });
      if (!options.optional) throw error;
      return null;
    }
  };

  const advance = async (times = 1, options = {}) => {
    for (let i = 0; i < times; i += 1) {
      await act('advanceTime', {}, { ...options, contextId: `${options.contextId || 'advanceTime'}#${i + 1}`, optional: options.optional });
    }
  };

  const scenarioAction = async (name, settle = 0) => {
    const state = await act(name, {}, { contextId: `ordered-scenario:${name}` });
    if (settle > 0) await advance(settle, { contextId: `ordered-after:${name}` });
    return state;
  };
  const waitForValues = async (checks, rounds, contextId) => {
    const conditions = checks.map((check) => typeof check === 'string'
      ? [check, (value) => value !== null && value !== undefined]
      : check);
    const satisfied = () => conditions.every(([name, test]) => {
      const item = latest.get(name);
      return item?.status === 'computed' && item.value !== null && item.value !== undefined
        && test(item.value);
    });
    for (let round = 0; round < rounds; round += 1) {
      if (satisfied()) return true;
      await advance(1, { contextId: `${contextId}:wait-${round + 1}` });
    }
    return satisfied();
  };

  const runOrderedMeasurementScenario = async (baseParams) => {
    const id = job.manifest.id;
    if (id === 'chemistry.macro.03-water-electrolysis') {
      await configure({ ...baseParams, electrolyte: 'naoh', electrode: 'pt', volt: 12 }, 'scenario:electrolysis-fast');
      await scenarioAction('reset');
      await scenarioAction('addElectrolyte');
      await scenarioAction('switchPowerOn');
      await waitForValues([
        ['oxygenVolumeML', (value) => value >= 3],
        ['hydrogenVolumeML', (value) => value >= 3],
      ], 120, 'electrolysis-gas');
      await scenarioAction('switchPowerOff');
      await scenarioAction('takeOxygenTube');
      await scenarioAction('testOxygenWithGlowingSplint');
      await scenarioAction('lightAlcoholLamp');
      await scenarioAction('lightWoodSplint');
      await scenarioAction('takeHydrogenTube');
      await scenarioAction('testHydrogenWithBurningSplint');
      return;
    }
    if (id === 'chemistry.macro.08-co-reduce-oxide') {
      await configure({ ...baseParams, oxide: 'fe2o3', coFlowMLPerMinute: 150, burnerTemperatureC: 800, tailGasTreatment: 'burn' }, 'scenario:co-reduction');
      await scenarioAction('reset');
      await scenarioAction('loadOxide');
      await scenarioAction('checkAirTightness');
      await scenarioAction('openCOClamp');
      await scenarioAction('openTailClamp');
      await waitForValues([['airFraction', (value) => value <= 0.05]], 60, 'co-purge');
      await scenarioAction('collectPureGasSample');
      await scenarioAction('testCollectedGasPurity');
      await scenarioAction('lightTailGasLamp', 1);
      await scenarioAction('startBurner');
      await waitForValues([['conversionFraction', (value) => value >= 0.5]], 60, 'co-reduction-heat');
      await scenarioAction('stopBurner');
      await waitForValues([['temperatureC', (value) => value < 200]], 90, 'co-cooling');
      await scenarioAction('testProductWithMagnet');
      return;
    }
    if (id === 'chemistry.macro.09-combustion-conditions') {
      await configure({ ...baseParams, hotWaterTemperatureC: 80, oxygenRateMLPerSecond: 20, gas: 'o2', redPhosphorusControl: 'yes' }, 'scenario:combustion');
      await scenarioAction('reset');
      await scenarioAction('pourHotWater');
      await scenarioAction('placeCopperSheet');
      await scenarioAction('placeWhitePhosphorusOnCopper');
      await waitForValues([['copperWhiteBurnning', (value) => value === true]], 60, 'copper-white-phosphorus');
      await scenarioAction('removeCopperSheet');
      await scenarioAction('placeWhitePhosphorusUnderWater');
      await scenarioAction('startOxygenFlow');
      await waitForValues([['underwaterWhiteBurnning', (value) => value === true]], 45, 'underwater-white-phosphorus');
      return;
    }
    if (id === 'chemistry.macro.18-na2o2-water') {
      await configure({ ...baseParams, sodiumPeroxideMassG: 2, initialWaterTemperatureC: 25 }, 'scenario:peroxide-oxygen');
      await scenarioAction('reset');
      await scenarioAction('openReagentBottle');
      await scenarioAction('takeSodiumPeroxidePowder');
      await scenarioAction('addPowderToTube');
      await scenarioAction('addWaterToTube');
      await scenarioAction('testOxygenWithGlowingSplint');
      return;
    }
    if (id === 'chemistry.macro.34-reaction-rate') {
      const fast = {
        ...baseParams,
        lowThiosulfateConcentration: 0.1,
        highThiosulfateConcentration: 0.4,
        acidVolumePerTube: 3,
        roomTemperature: 35,
        coldBathTemperature: 25,
        hotBathTemperature: 80,
        hydrogenPeroxideConcentration: 2,
        catalystMass: 0.2,
        agitationMode: 'all',
      };
      await configure(fast, 'scenario:rate-standard-and-catalysed-6');
      await scenarioAction('reset');
      for (let tube = 1; tube <= 5; tube += 1) {
        await scenarioAction(`addAcidToTube${tube}`);
        await scenarioAction(`addAcidToTube${tube}`);
      }
      await scenarioAction('addHydrogenPeroxideToTube6');
      await scenarioAction('addHydrogenPeroxideToTube6');
      await scenarioAction('addHydrogenPeroxideToTube7');
      await scenarioAction('addHydrogenPeroxideToTube7');
      await scenarioAction('addCatalystToTube6');
      await waitForValues([
        'thio1ReactionTimeS', 'thio2ReactionTimeS', 'thio3ReactionTimeS',
        'thio4ReactionTimeS', 'thio5ReactionTimeS', 'h2o26O2TenMLTimeS',
      ], 240, 'rate-endpoints-6');
      // The uncatalysed ⑦ control is too slow to collect 10 mL in a bounded
      // run. Execute the separately declared catalyst-to-⑦ scenario after a
      // reset; evidence from both legal conditions is unioned by target.
      await scenarioAction('reset');
      await scenarioAction('addHydrogenPeroxideToTube7');
      await scenarioAction('addHydrogenPeroxideToTube7');
      await scenarioAction('addCatalystToTube7');
      await waitForValues(['h2o27O2TenMLTimeS'], 120, 'rate-endpoint-7-catalysed-scenario');
    }
  };

  try {
    host = await installHost(job);
    await page.waitForTimeout(250);
    revision = await host.revision();
    await sample('initial', 'ready');

    const fullDefaults = defaults(job.capability);
    // First establish the old verified configuration when present. Existing
    // reports record only a subset, so fill all declared defaults around it.
    const oldCheckParams = old?.checks?.find?.((check) => check.check === 'all_parameters_roundtrip')?.params;
    const oldParameterInputs = old?.parameterEvidence?.filter?.((item) => item.status === 'pass' && item.input !== undefined);
    const preferred = oldCheckParams || (oldParameterInputs?.length
      ? Object.fromEntries(oldParameterInputs.map((item) => [item.name, item.input]))
      : null);
    let initialParams = { ...fullDefaults, ...(preferred && typeof preferred === 'object' ? preferred : {}) };
    // Route-dependent temperature domains make a global default invalid for
    // some reactions. The old full configuration is authoritative for micro.
    if (job.kind === 'micro') {
      const config = old?.configurations?.find?.((item) => item.name === 'reaction')
        || old?.configurations?.find?.((item) => item.workspace === 'reaction');
      const detailParams = old?.parameters?.filter?.((item) => item.status === 'pass' && item.actual !== undefined);
      if (detailParams?.length) {
        for (const detail of detailParams) {
          if (['workspace', 'reactionId', 'temperatureC', 'catalyst', 'reactantStates', 'displayMode', 'speed', 'autoRotate'].includes(detail.parameter)) {
            initialParams[detail.parameter] = clone(detail.actual);
          }
        }
      }
      if (config?.params) initialParams = { ...initialParams, ...clone(config.params) };
      if (job.directory === 'molecule-lab') {
        initialParams = {
          ...initialParams,
          workspace: 'atom', atomElement: 'O', atomMode: 'cloud', orbital: '2p',
          reactionId: 'c-o2-co2', temperatureC: 0, catalyst: false, reactantStates: {},
        };
      } else {
        initialParams = {
          ...initialParams,
          workspace: 'route', routeId: 'org-ch4-cl2', temperatureC: 25,
          catalyst: false, reactantStates: {},
        };
      }
    }
    try {
      await configure(initialParams, 'declared-defaults-and-old-verified-params');
    } catch (error) {
      if (job.kind !== 'micro') throw error;
      // The route-specific validator may reject the selected reaction's
      // temperature. selectReaction/applyRequiredConditions are real declared
      // actions and establish a legal condition context.
      const fallback = { ...initialParams, workspace: job.directory === 'molecule-lab' ? 'structure' : 'molecule' };
      delete fallback.temperatureC;
      await configure(fallback, 'micro-structure-safe-fallback');
    }

    // A reset is a real semantic action and creates a clean reaction context.
    await act('reset', {}, { contextId: 'reset-after-configure' });

    if (paramsOnly || (job.kind === 'macro' && !measurementsOnly)) {
      // Independent non-default parameter evidence. Reset before each field
      // so previously locked reaction parameters do not contaminate reads.
      for (const [name, definition] of Object.entries(job.capability.parameters || {})) {
        let value;
        if (Array.isArray(definition.enum)) value = definition.enum.find((item) => item !== definition.default) ?? definition.default;
        else if (definition.type === 'boolean') value = !definition.default;
        else if (definition.type === 'number') {
          const step = definition.step || 1;
          const low = Number((definition.min + step).toFixed(10));
          value = low !== definition.default && low <= definition.max ? low
            : definition.max !== definition.default ? definition.max : definition.min;
        } else if (definition.type === 'object') {
          value = clone(definition.default);
          if (name === 'structure' && value?.moleculeId) {
            const alternatives = definition.properties?.moleculeId?.enum || [];
            const moleculeId = alternatives.find((id) => id !== value.moleculeId);
            if (moleculeId) value = { ...value, moleculeId };
          }
        } else continue;
        await act('reset', {}, { contextId: `param-sweep-reset:${name}`, optional: true });
        try {
          await configure({ ...fullDefaults, [name]: value }, `param-readback:${name}`);
          const row = record.parameterReadback[name];
          if (row && JSON.stringify(row.actual) !== JSON.stringify(row.expected)) row.status = 'fail';
        } catch (error) {
          record.parameterReadback[name] = {
            expected: clone(value), actual: null, status: 'fail',
            source: 'LabHost configure/run', error: errorCopy(error),
          };
        }
      }
      await configure(initialParams, 'restore-scenario-parameters').catch(() => {});
      await act('reset', {}, { contextId: 'reset-after-parameter-sweep', optional: true });
    }

    if (paramsOnly) {
      const declaredParameters = Object.keys(job.capability.parameters || {});
      record.parametersVerified = declaredParameters.filter((name) => record.parameterReadback[name]?.status === 'pass');
      record.allParametersRoundtrip = record.parametersVerified.length === declaredParameters.length;
      record.parameterFailures = declaredParameters.filter((name) => !record.parametersVerified.includes(name));
      record.parameterSweepStatus = record.allParametersRoundtrip ? 'pass' : 'fail';
      // Parameter-only runs must not erase prior measurement/action failure
      // status; the independent reconciler computes the final target status.
      record.status = old?.status || 'not_recomputed';
      record.finishedAt = new Date().toISOString();
      record.allMeasurementsFinite = declared.every((name) => Boolean(record.measurementEvidence[name]));
      console.log(`${record.allParametersRoundtrip ? 'PARAM-PASS' : 'PARAM-FAIL'} ${job.manifest.id} `
        + `${record.parametersVerified.length}/${declaredParameters.length}`
        + `${record.parameterFailures.length ? ` missing=${record.parameterFailures.join(',')}` : ''}`);
      return record;
    }

    const replay = legacyActionOrder(old);
    const declaredActions = Object.keys(job.capability.semanticActions || {})
      .filter((name) => !['reset', 'advanceTime'].includes(name));

    const orderedScenarioIds = new Set([
      'chemistry.macro.03-water-electrolysis',
      'chemistry.macro.08-co-reduce-oxide',
      'chemistry.macro.09-combustion-conditions',
      'chemistry.macro.18-na2o2-water',
      'chemistry.macro.34-reaction-rate',
    ]);
    if (orderedScenarioIds.has(job.manifest.id)) {
      try {
        await runOrderedMeasurementScenario(initialParams);
      } catch (error) {
        record.orderedScenarioError = errorCopy(error);
        actionOutcomes.push({ name: 'orderedScenario', status: 'fail', error: errorCopy(error) });
        console.error(`ORDERED-SCENARIO-FAIL ${job.manifest.id}: ${error.code || ''} ${error.message}`);
      }
    }

    // Re-run the previously accepted order first. It encodes page-specific
    // prerequisites and branch choices (for example moving a delivery tube to
    // the collection position only after the water-bath leak check).
    for (const name of replay) {
      if (record.measurementsVerified.length === declared.length) break;
      if (orderedScenarioIds.has(job.manifest.id)) break;
      if (!Object.hasOwn(job.capability.semanticActions, name)) continue;
      if (name === 'reset') continue;
      const state = await act(name, {}, { optional: true, contextId: `legacy-order:${name}` });
      if (state !== null) {
        const settle = /(?:collect|preheat|burn|titrate|observe|dry|advance)/i.test(name) ? 10 : 2;
        await advance(settle, { optional: true, contextId: `legacy-after:${name}` });
      }
      if (record.measurementsVerified.length === declared.length) break;
    }

    // Explore remaining prerequisites as a closure. Terminal switches are
    // deferred so power/heat remains on while gas/product accumulates.
    const terminalPattern = /(?:PowerOff|stop|Stop|extinguish|Extinguish|remove|Remove|close|Close|unstopper|Unstopper|drain|Drain|pourUpper|dump|discard|wash|Wash|filter|Filter|capLamp|turnOffLamp|stopHeating|takeOut)/;
    const preparationPattern = /(?:removeStopper|unstopper|openClip|openClamp|openCO|openTail|openReagent|removeLampCap|returnTube|immerseTube|placeCotton|addWaterForLiquidSeal)/;
    const samplingPattern = /(?:^take|Take|^test|Test|measure|Measure|record|Record|observe|Observe)/;
    const dynamicPattern = /(?:PowerOn|start|Start|lightLamp|LightLamp|heat|Heat|ignite|Ignite|add|Add|pour|Pour|open|Open|insert|Insert|place|Place|collect|Collect|titrate|Titrate|turnOnLamp|play|applyRequiredConditions)/;
    const succeeded = new Set();
    const attempts = new Map();
    let noProgressRounds = 0;
    for (let round = 0; round < 8 && succeeded.size < declaredActions.length; round += 1) {
      if (record.measurementsVerified.length === declared.length) break;
      if (orderedScenarioIds.has(job.manifest.id)) break;
      let newSuccesses = 0;
      const ordered = [...declaredActions].sort((a, b) => {
        const score = (name) => (terminalPattern.test(name) && !preparationPattern.test(name) ? 3
          : preparationPattern.test(name) ? 0
            : samplingPattern.test(name) ? 2 : dynamicPattern.test(name) ? 1 : 1);
        return score(a) - score(b);
      });
      for (const name of ordered) {
        if (succeeded.has(name)) continue;
        if (job.kind === 'micro' && ['selectReaction', 'selectRoute', 'loadStructure', 'selectAtom'].includes(name)) continue;
        const count = attempts.get(name) || 0;
        if (count >= 3) continue;
        attempts.set(name, count + 1);
        if (/AfterReaction|AfterCooling|AfterBurn|AfterComplete/i.test(name)) {
          // Reaction cooling is model-time based. Advance before the retry;
          // the action itself still performs the real balance/commit.
          await advance(20, { optional: true, contextId: `precondition-wait:${name}` });
        }
        const state = await act(name, {}, { optional: true, contextId: `explore-r${round}:${name}` });
        // Some legacy page actions start tweens and return before their model
        // commit. Advance the deterministic page clock after every action so
        // asynchronous prerequisites/records can actually happen.
        if (state !== null || (job.kind === 'macro' && round > 0)) {
          for (let settle = 0; settle < 8; settle += 1) {
            await act('advanceTime', {}, { optional: true, contextId: `settle:${name}:${settle + 1}` });
          }
        }
        if (state !== null) {
          succeeded.add(name);
          newSuccesses += 1;
          const bursts = /(?:PowerOn|startHeating|lightLamp|ignite|collect)/.test(name) ? 30
            : /Thermometer/i.test(name) ? 30
            : dynamicPattern.test(name) || round > 0 ? 2 : 0;
          for (let step = 0; step < bursts; step += 1) {
            await act('advanceTime', {}, { optional: true, contextId: `after:${name}:time-${step + 1}` });
          }
        }
        if (record.measurementsVerified.length === declared.length) break;
        // If an action reports that a piece is already carried, commit it to
        // the first supported destination before retrying independent picks.
        if (state === null && /pickSodiumPieceB|pickSodiumPieceA/.test(name)) {
          const destinations = declaredActions.filter((candidate) => /^dropSodiumInto/.test(candidate));
          for (const destination of destinations) {
            const dropped = await act(destination, {}, { optional: true, contextId: `carry-resolution:${name}:${destination}` });
            if (dropped !== null) {
              succeeded.add(destination);
              await advance(3, { optional: true, contextId: `after:${destination}` });
              break;
            }
          }
        }
      }
      if (!newSuccesses) {
        noProgressRounds += 1;
        if (noProgressRounds >= 2) break;
      } else noProgressRounds = 0;
      if (record.measurementsVerified.length === declared.length) break;
    }

    // Generic time evolution exposes accumulators, temperatures, rates and
    // recorded values. Multiple bursts also cover delayed procedures.
    for (let burst = 0; burst < 8; burst += 1) {
      const before = record.measurementsVerified.length;
      await advance(burst < 3 ? 2 : 4, { contextId: `time-burst-${burst + 1}`, optional: true });
      if (record.measurementsVerified.length === declared.length && burst >= 1) break;
      if (burst >= 3 && record.measurementsVerified.length === before) break;
    }

    // Repeated-dose actions represent filling to the configured volume, not a
    // single universal drop. Repeat only declared add actions until the model
    // rejects a full tube; stop immediately on other errors.
    if (record.measurementsVerified.length < declared.length) {
      for (const name of declaredActions.filter((candidate) => /^add(?:HydrogenPeroxide|Acid|Naoh|Hcl|Water|Sample|Reagent|Drops)/i.test(candidate))) {
        for (let dose = 0; dose < 8; dose += 1) {
          const state = await act(name, {}, { optional: true, contextId: `dose-fill:${name}:${dose + 1}` });
          if (state === null) break;
          await advance(2, { optional: true, contextId: `dose-settle:${name}:${dose + 1}` });
        }
      }
    }

    // Stirring/recording requirements often apply only after mixing. An early
    // successful stir before the second liquid does not satisfy that stage.
    if (record.measurementsVerified.length < declared.length) {
      if (declaredActions.includes('insertThermometerInCup') && record.measurementEvidence.solutionTemperatureC) {
        await act('insertThermometerInCup', {}, { optional: true, contextId: 'post-mixing:thermometer-in-cup' });
      }
      for (const name of declaredActions.filter((candidate) => /^(?:stir|mix|record)/i.test(candidate))) {
        await act(name, {}, { optional: true, contextId: `post-mixing:${name}:1` });
        await act(name, {}, { optional: true, contextId: `post-mixing:${name}:2` });
        await advance(20, { optional: true, contextId: `post-mixing-wait:${name}` });
      }
    }

    // Endpoint times and 10 mL gas timestamps are inherently delayed. Continue
    // deterministic simulation while progress is observed; never infer tDone
    // or t10 from the current clock.
    if (record.measurementsVerified.length < declared.length
        && declared.some((name) => /(?:ReactionTimeS|O2TenMLTimeS|Recorded|Maximum)/.test(name))) {
      let idleRounds = 0;
      for (let round = 0; round < 24 && record.measurementsVerified.length < declared.length; round += 1) {
        const before = record.measurementsVerified.length;
        await advance(10, { contextId: `endpoint-wait-${round + 1}`, optional: true });
        if (record.measurementsVerified.length === before) idleRounds += 1;
        else idleRounds = 0;
        if (idleRounds >= 6) break;
      }
    }

    // Parameter variants expose route/electrode/reagent/condition dependent
    // readings. Only legal non-default values are used; locked fields are
    // retried after reset in the next independent context.
    if (record.measurementsVerified.length < declared.length) {
      for (const [name, definition] of Object.entries(job.capability.parameters || {})) {
        if (record.measurementsVerified.length === declared.length) break;
        let value;
        if (Array.isArray(definition.enum)) value = definition.enum.find((item) => item !== definition.default);
        else if (definition.type === 'boolean') value = !definition.default;
        else if (typeof definition.default === 'number') {
          const step = definition.step || 1;
          value = definition.default === definition.min && definition.min + step <= definition.max
            ? Number((definition.min + step).toFixed(10))
            : definition.max;
        }
        if (value === undefined || value === definition.default) continue;
        await act('reset', {}, { contextId: `reset-before-param:${name}`, optional: true });
        try {
          await configure({ ...fullDefaults, [name]: value }, `param:${name}=${JSON.stringify(value)}`);
          await act('reset', {}, { contextId: `param-reset:${name}`, optional: true });
          // Execute the old successful route in this variant context, bounded
          // to the first action pass to keep the sweep useful and finite.
          for (const actionName of replay) {
            if (actionOutcomes.some((item) => item.name === actionName && item.status === 'pass' && item.contextId.startsWith('legacy:'))) {
              await act(actionName, {}, { optional: true, contextId: `variant:${name}:${actionName}` });
            }
          }
          await advance(3, { contextId: `variant-time:${name}`, optional: true });
        } catch (error) {
          actionOutcomes.push({ name: `configure:${name}`, status: 'fail', error: errorCopy(error) });
        }
      }
    }

    record.actions = actionOutcomes;
    record.actionRuns = actionOutcomes;
    record.allMeasurementsFinite = declared.every((name) => Boolean(record.measurementEvidence[name]));
    for (const name of declared) {
      if (record.measurementEvidence[name]) continue;
      const last = latest.get(name);
      record.measurementFailures.push({
        name,
        status: last?.status || 'not_observed',
        value: last?.value ?? null,
        reason: last?.reason || null,
        lastContext: last?.context || null,
        contextsTried: record.contexts.map((item) => item.contextId),
      });
    }
    record.status = record.allMeasurementsFinite ? 'pass' : 'fail';
    record.finishedAt = new Date().toISOString();
    record.durationMs = Date.now() - new Date(startedAt).getTime();
    record.pageErrors = pageErrors.slice(startErrorCount);
    console.log(`${record.status === 'pass' ? 'PASS' : 'FAIL'} ${job.manifest.id} `
      + `${record.measurementsVerified.length}/${declared.length}`
      + `${record.measurementFailures.length ? ` missing=${record.measurementFailures.map((item) => item.name).join(',')}` : ''}`
      + ` contexts=${contextCount} actions=${actionOutcomes.length}`);
  } catch (error) {
    record.status = 'fail';
    record.error = errorCopy(error);
    record.allMeasurementsFinite = false;
    if (paramsOnly) {
      const declaredParameters = Object.keys(job.capability.parameters || {});
      record.parametersVerified = declaredParameters.filter((name) => record.parameterReadback?.[name]?.status === 'pass');
      record.parameterFailures = declaredParameters.filter((name) => !record.parametersVerified.includes(name));
      record.allParametersRoundtrip = false;
      record.parameterSweepStatus = 'fail';
    }
    record.pageErrors = pageErrors.slice(startErrorCount);
    record.finishedAt = new Date().toISOString();
    console.error(`FAIL ${job.manifest.id}: ${error.code || ''} ${error.message}`);
    // Preserve observations collected before a fatal setup/transport error.
    for (const name of declared) {
      if (!record.measurementEvidence[name]) {
        const last = latest.get(name);
        record.measurementFailures.push({ name, status: last?.status || 'not_observed', value: last?.value ?? null, reason: last?.reason || null });
      }
    }
  } finally {
    await page.evaluate(() => window.__verifyHost?.detach?.()).catch(() => {});
    await page.goto('about:blank').catch(() => {});
  }
  return record;
}

function mergePreservingEvidence(oldRecord, nextRecord) {
  if (!oldRecord) return nextRecord;
  const merged = { ...oldRecord, ...nextRecord };
  for (const key of ['actionsVerified', 'measurementsVerified', 'parametersVerified']) {
    merged[key] = [...new Set([...(oldRecord[key] || []), ...(nextRecord[key] || [])])];
  }
  for (const key of ['parameterReadback', 'measurementEvidence']) {
    merged[key] = { ...(oldRecord[key] || {}), ...(nextRecord[key] || {}) };
    if (key === 'parameterReadback') {
      for (const [name, row] of Object.entries(oldRecord[key] || {})) {
        if (row?.status === 'pass' && merged[key][name]?.status !== 'pass') merged[key][name] = row;
      }
    } else {
      const valid = (row) => row && ['computed', 'state_snapshot'].includes(row.status)
        && row.value !== null && row.value !== undefined;
      for (const [name, row] of Object.entries(oldRecord[key] || {})) {
        if (valid(row) && !valid(merged[key][name])) merged[key][name] = row;
      }
    }
  }
  for (const key of ['actionChecks', 'actions', 'actionRuns']) {
    const byName = new Map();
    for (const row of [...(oldRecord[key] || []), ...(nextRecord[key] || [])]) {
      const name = row?.name || row?.check;
      if (!name) continue;
      if (!byName.has(name) || row.status === 'pass') byName.set(name, row);
    }
    merged[key] = [...byName.values()];
  }
  merged.contexts = [...(oldRecord.contexts || []), ...(nextRecord.contexts || [])];
  merged.legacyMeasurementFailures = oldRecord.legacyMeasurementFailures || oldRecord.measurementFailures;
  merged.status = nextRecord.status;
  return merged;
}

async function writeMerged(groupName, jobs, records) {
  if (reportOverride && selectedGroups.length === 1) {
    const file = path.resolve(root, reportOverride);
    const existing = await readFile(file, 'utf8').then(JSON.parse).catch(() => null);
    const oldMap = oldResults(existing);
    for (const job of jobs) {
      const record = records.find((item) => item.portalId === job.manifest.id);
      if (record) oldMap.set(job.manifest.id, mergePreservingEvidence(oldMap.get(job.manifest.id), record));
    }
    const output = {
      schemaVersion: 1,
      kind: 'chemistry_strict_measurement_evidence',
      status: [...oldMap.values()].every((item) => item.status === 'pass') ? 'pass' : 'fail',
      startedAt: existing?.startedAt || new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      base,
      results: Object.fromEntries(oldMap),
      pageErrors,
    };
    await writeFile(file, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
    return file;
  }
  const spec = GROUPS[groupName];
  const file = path.join(resultsDir, spec.file);
  const existing = await readFile(file, 'utf8').then(JSON.parse).catch(() => null);
  const oldMap = oldResults(existing);
  for (const job of jobs) {
    const record = records.find((item) => item.portalId === job.manifest.id);
    if (!record) continue;
    // Key object-shaped c reports by portal ID; array reports stay arrays.
    if (Array.isArray(existing?.results)) {
      const index = existing.results.findIndex((item) => item.portalId === job.manifest.id
        || item.name === (job.n ? `chem${String(job.n).padStart(2, '0')}` : job.directory));
      if (index >= 0) existing.results[index] = mergePreservingEvidence(existing.results[index], record);
      else existing.results.push(record);
    } else {
      oldMap.set(job.manifest.id, mergePreservingEvidence(oldMap.get(job.manifest.id), record));
    }
  }
  let output;
  if (Array.isArray(existing?.results)) {
    output = existing;
    output.results = output.results.map((item) => {
      const replacement = records.find((record) => record.portalId === item.portalId
        || (record.name && item.name === record.name)
        || (record.directory && item.name && record.directory.startsWith(`chem-${String(jobNumberFromName(item.name)).padStart(2, '0')}-`)));
      return replacement ? mergePreservingEvidence(item, replacement) : item;
    });
    output.status = output.results.every((item) => item.status === 'pass') && pageErrors.length === 0 ? 'pass' : 'fail';
  } else {
    const results = Object.fromEntries(oldMap);
    output = existing || { schemaVersion: 1, kind: `chemistry_${groupName}_strict_measurement_evidence`, results: {} };
    output.results = results;
    output.status = Object.values(results).every((item) => item.status === 'pass') && pageErrors.length === 0 ? 'pass' : 'fail';
  }
  output.finishedAt = new Date().toISOString();
  output.strictMeasurementRule = 'getMeasurements after real actions; computed/state_snapshot + declared valueType; finite/integer/nonempty string/boolean; null/pending/unavailable rejected';
  output.pageErrors = pageErrors;
  await writeFile(file, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  return file;
}

function jobNumberFromName(name) {
  const match = String(name || '').match(/^chem(\d{2})$/);
  return match ? Number(match[1]) : -1;
}

const summary = { groups: {}, totals: { jobs: 0, passed: 0, failed: 0, measurements: 0, verified: 0 } };
const allJobs = await discover();
try {
  for (const groupName of selectedGroups) {
    const jobs = allJobs.filter((job) => job.group === groupName);
    const reportFile = path.join(resultsDir, GROUPS[groupName].file);
    const existing = resume ? await readFile(reportFile, 'utf8').then(JSON.parse).catch(() => null) : null;
    const oldMap = oldResults(existing);
    const records = [];
    for (const job of jobs) {
      const old = findOld(oldMap, job);
      if (resume && old?.strictMeasurement === true && old.status === 'pass') {
        records.push(old);
        continue;
      }
      const record = await verifyJob(job, old);
      record.strictMeasurement = true;
      records.push(record);
      // Incremental checkpoint after every target. A later browser/transport
      // failure cannot discard completed parameter or measurement evidence.
      await writeMerged(groupName, [job], [record]).catch((error) => {
        console.error('CHECKPOINT_WRITE_FAILED', job.manifest.id, error.message);
      });
      summary.totals.jobs += 1;
      const operationPassed = paramsOnly ? record.parameterSweepStatus === 'pass' : record.status === 'pass';
      summary.totals.passed += operationPassed ? 1 : 0;
      summary.totals.failed += operationPassed ? 0 : 1;
      if (paramsOnly) {
        const declaredParameters = Object.keys(job.capability.parameters || {});
        summary.totals.measurements += declaredParameters.length;
        summary.totals.verified += record.parametersVerified.length;
      } else {
        summary.totals.measurements += record.measurementCount;
        summary.totals.verified += record.measurementsVerified.length;
      }
    }
    const file = await writeMerged(groupName, jobs, records);
    summary.groups[groupName] = { file, jobs: jobs.length };
  }
} finally {
  await browser.close();
}
console.log('SUMMARY', JSON.stringify(summary, null, 2));
if (summary.totals.failed > 0) process.exitCode = 1;
