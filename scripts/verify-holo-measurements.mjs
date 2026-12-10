#!/usr/bin/env node
/**
 * Strict real-Chromium + LabHost evidence for every declared holo parameter
 * and measurement.
 *
 * - Parameters: one legal non-default configure per key, followed by the
 *   formal station API getState wire/source readback. ACK alone is not enough.
 * - Measurements: live getMeasurements(runId) after reset/preset/action/step
 *   contexts. A field counts only when status=computed and value is finite.
 *   Unavailable observations remain visible as failures/context; key presence
 *   and measurement-schema checks are not evidence of a value.
 *
 * Usage:
 *   node scripts/verify-holo-measurements.mjs [--only foucault,massspec]
 *     [--report scripts/lab-results/holo-measurement-evidence.json]
 *     [--baseline-ms 8000]
 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const argValue = (name, fallback = null) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const onlyValue = argValue('--only');
const only = onlyValue ? onlyValue.split(',').map((item) => item.trim()).filter(Boolean) : null;
const reportPath = path.resolve(root, argValue('--report', 'scripts/lab-results/holo-measurement-evidence.json'));
const baselineMs = Number(argValue('--baseline-ms', '8000'));
const mergeExisting = process.argv.includes('--merge-existing');
const playwrightPath = process.env.PLAYWRIGHT_MODULE
  || 'C:/Users/13882/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const executablePath = process.env.CHROMIUM_EXECUTABLE
  || 'C:/Users/13882/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';
const base = process.env.LAB_BASE_URL || 'http://127.0.0.1:4174';
const experimentUrl = `${base}/experiments/physics/holo-phys-lab/index.html`;
const catalogText = await readFile(path.join(root, 'assets/holo-catalog.js'), 'utf8');
const catalog = JSON.parse(catalogText.slice(
  catalogText.indexOf('{', catalogText.indexOf('window.__HOLO_CATALOG__')),
  catalogText.lastIndexOf('};') + 1,
));
const stations = catalog.experiments.filter((item) => !only || only.includes(item.id));
const runNonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push({ message: error.message, stack: error.stack }));

const report = {
  schemaVersion: 1,
  kind: 'holo_strict_browser_parameter_measurement_evidence',
  status: 'running',
  startedAt: new Date().toISOString(),
  runNonce,
  base,
  portalId: 'physics.holo-phys-lab',
  realBrowser: true,
  transport: 'LabHost configure/action/run/getMeasurements + formal agent.getState readback',
  countingRule: {
    parameter: 'legal non-default configure plus matching formal getState.params/sourceParams',
    measurement: 'computed && Number.isFinite(value); unavailable/pending/non_finite never counted',
    notApplicable: 'No automatic NA credit. Explicit protocol not_applicable plus station physical justification required.',
  },
  requestedStationCount: stations.length,
  results: [],
  pageErrors,
};

function defaultInput(definition) {
  return definition.valueWrapper ? { value: definition.default.value } : definition.default;
}

function nonDefaultInput(definition) {
  if (definition.valueWrapper) {
    const inner = definition.properties.value;
    const fallback = definition.default.value;
    const candidates = [inner.min, inner.max].filter((value) => value !== fallback);
    if (!candidates.length) throw new Error('valueWrapper has no non-default candidate');
    return { value: candidates[0] };
  }
  if (definition.type === 'boolean') return !definition.default;
  if (definition.enum) {
    const candidate = definition.enum.find((value) => value !== definition.default);
    if (candidate === undefined) throw new Error('enum has no non-default candidate');
    return candidate;
  }
  const { min, max, default: fallback, step } = definition;
  const candidates = [min, max];
  if (step) {
    const legal = candidates.find((value) => Math.abs((value - min) / step - Math.round((value - min) / step)) < 1e-7);
    if (legal !== undefined && legal !== fallback) return legal;
  } else {
    const candidate = candidates.find((value) => value !== fallback);
    if (candidate !== undefined) return candidate;
  }
  for (let value = min; value <= max; value += step || (max - min) / 10) {
    const rounded = Number(value.toFixed(12));
    if (rounded !== fallback) return rounded;
  }
  throw new Error('number has no legal non-default candidate');
}

function expectedSource(definition, input) {
  if (definition.valueWrapper) return input.value;
  if (definition.optionValues) return definition.optionValues[input];
  return input;
}

function sameValue(actual, expected) {
  if (typeof expected === 'number') return typeof actual === 'number' && Object.is(actual, expected);
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function compactMeasurement(item) {
  if (!item || typeof item !== 'object') return { status: 'missing', value: null, reason: 'missing_measurement_row' };
  return {
    status: item.status || 'missing',
    value: Number.isFinite(item.value) ? item.value : null,
    rawValue: item.value === undefined ? null : item.value,
    reason: item.reason || null,
    method: item.method || null,
  };
}

function errorCopy(error) {
  return {
    code: error?.code || null,
    message: error?.message || String(error),
    details: error?.details || null,
  };
}

/** Presets/actions most likely to expose accumulator-derived measurements. */
function specialScenarios(stationId, capability) {
  const has = (name) => Object.hasOwn(capability.semanticActions, name);
  const preset = (id) => capability.presets.some((item) => item.id === id);
  const scenarios = [];
  const add = (id, options) => scenarios.push({ id, ...options });

  if (stationId === 'foucault') {
    if (preset('fast')) add('foucault-fast-long', { preset: 'fast', simDuration: 90, stepSimSeconds: 1, lateAt: 0.65, lateActions: has('do_record') ? ['do_record'] : [] });
    if (preset('paris')) add('foucault-paris-period', { preset: 'paris', simDuration: 45, stepSimSeconds: 1, lateAt: 0.65, lateActions: has('do_record') ? ['do_record'] : [] });
  } else if (stationId === 'massspec') {
    for (const id of ['hires', 'neon', 'hydrogen', 'lithium']) {
      if (preset(id)) add(`massspec-${id}-arrival`, { preset: id, simDuration: 18, stepSimSeconds: 0.5, lateAt: 0.75, lateActions: has('do_align') ? ['do_align'] : [] });
    }
  } else if (stationId === 'newtonrings') {
    if (preset('wedge')) add('newton-wedge-spacing', { preset: 'wedge', simDuration: 5, stepSimSeconds: 0.5, earlyAt: 0.1, earlyActions: has('do_scan') ? ['do_scan'] : [], lateAt: 0.7, lateActions: has('do_record') ? ['do_record'] : [] });
    if (preset('standard')) add('newton-ring-radius', { preset: 'standard', simDuration: 5, stepSimSeconds: 0.5, lateAt: 0.7, lateActions: has('do_record') ? ['do_record'] : [] });
  } else if (stationId === 'doubleslit') {
    if (preset('red')) add('double-red-accumulate', { preset: 'red', simDuration: 45, stepSimSeconds: 1, lateAt: 0.7, lateActions: has('do_record') ? ['do_record'] : [] });
    if (preset('wide')) add('double-wide-first-dark', { preset: 'wide', simDuration: 45, stepSimSeconds: 1, lateAt: 0.7, lateActions: has('do_record') ? ['do_record'] : [] });
    if (preset('whichway')) add('double-whichway-visibility', { preset: 'whichway', simDuration: 30, stepSimSeconds: 1, lateAt: 0.7, lateActions: has('do_record') ? ['do_record'] : [] });
  } else if (stationId === 'millikan') {
    add('millikan-automatic-measurement', {
      preset: capability.presets[0]?.id,
      simDuration: 48,
      stepSimSeconds: 1,
      earlyAt: 0.02,
      earlyActions: has('do_measure') ? ['do_measure'] : [],
    });
  } else if (stationId === 'rutherford') {
    if (preset('gold60')) add('rutherford-count-rate', { preset: 'gold60', simDuration: 12, stepSimSeconds: 0.5, lateAt: 0.75, lateActions: has('do_record') ? ['do_record'] : [] });
    if (preset('gold150')) add('rutherford-large-angle', { preset: 'gold150', simDuration: 18, stepSimSeconds: 0.5, lateAt: 0.75, lateActions: has('do_record') ? ['do_record'] : [] });
  }
  return scenarios;
}

try {
  await page.goto(`${base}/experiments/physics/holo-phys-lab/experiment.json`, {
    waitUntil: 'domcontentloaded', timeout: 30000,
  });
  await page.evaluate(async () => {
    const module = await import('/assets/lab-bridge/host.js');
    window.__VerifyLabHost = module.LabHost;
  });

  for (const station of stations) {
    const started = Date.now();
    const stationPageErrorStart = pageErrors.length;
    const record = {
      variantId: station.id,
      no: station.no,
      name: station.name,
      status: 'running',
      parameterCount: 0,
      parametersVerified: [],
      parameterFailures: [],
      parameterEvidence: [],
      measurementCount: 0,
      measurementsVerified: [],
      measurementFailures: [],
      measurementEvidence: {},
      scenarios: [],
    };
    let hostAttached = false;
    let frame = null;
    try {
      const capability = JSON.parse(await readFile(path.join(
        root, 'experiments/physics/holo-phys-lab/capabilities', `${station.id}.v1.json`,
      ), 'utf8'));
      const parameterNames = Object.keys(capability.parameters || {});
      const measurementNames = Object.keys(capability.measurements || {});
      record.parameterCount = parameterNames.length;
      record.measurementCount = measurementNames.length;
      record.declaredParameters = parameterNames;
      record.declaredMeasurements = measurementNames;

      await page.evaluate(() => {
        if (!document.getElementById('verify-frame')) {
          const iframe = document.createElement('iframe');
          iframe.id = 'verify-frame';
          iframe.style.cssText = 'position:fixed;inset:0;width:1280px;height:800px;border:0;z-index:99999;background:#06101a';
          document.body.append(iframe);
        }
      });
      frame = page.frames().find((item) => item.url().includes(`#${station.id}`))
        || page.frames().find((item) => item.url().includes('/holo-phys-lab/index.html'))
        || page.frames().find((item) => item.url() === 'about:blank' && item !== page.mainFrame());
      assert.ok(frame, 'experiment iframe not found');
      await frame.goto(`${experimentUrl}?strict=${runNonce}-${station.id}-${Date.now()}#${encodeURIComponent(station.id)}`, {
        waitUntil: 'domcontentloaded', timeout: 45000,
      });
      const readyDeadline = Date.now() + 60000;
      let readyState = null;
      while (Date.now() < readyDeadline) {
        frame = page.frames().find((item) => item.url().includes(`#${station.id}`));
        try {
          readyState = await frame?.evaluate((id) => ({
            station: window.__lab?.current?.id ?? null,
            hasAgent: !!window.__lab?.agent,
            runtime: !!window.__vepHoloLabRuntime,
            error: window.__vepHoloBridgeError || window.__vepHoloBoot || null,
          }), station.id);
          if (readyState?.station === station.id && readyState.hasAgent && readyState.runtime) break;
        } catch {
          // Navigation may replace the execution context.
        }
        await page.waitForTimeout(250);
      }
      assert.equal(readyState?.station, station.id, `station not ready: ${JSON.stringify(readyState)}`);
      assert.equal(readyState.hasAgent, true, `formal agent missing: ${JSON.stringify(readyState)}`);
      assert.equal(readyState.runtime, true, `runtime missing: ${JSON.stringify(readyState)}`);

      await page.evaluate((variantId) => {
        window.__verifyHost?.detach?.();
        const host = new window.__VerifyLabHost({
          frame: document.getElementById('verify-frame'),
          experimentId: 'physics.holo-phys-lab',
          variantId,
          expectedOrigin: location.origin,
          handshakeTimeoutMs: 30000,
          timeoutMs: 30000,
        });
        host.attach();
        window.__verifyHost = host;
      }, station.id);
      hostAttached = true;

      const hostCall = async (method, ...args) => page.evaluate(async ({ method, args }) => {
        try {
          return { ok: true, value: await window.__verifyHost[method](...args) };
        } catch (error) {
          return { ok: false, error: errorCopy(error) };
        }
      }, { method, args });
      const getState = async () => frame.evaluate((id) => window.__lab.agent.getState(id), station.id);
      const ready = await hostCall('whenReady', { timeoutMs: 30000 });
      assert.equal(ready.ok, true, JSON.stringify(ready.error));
      let revision = ready.value.revision;

      // Independent non-default parameter evidence, restoring each default
      // before moving to the next declared field.
      for (const key of parameterNames) {
        const definition = capability.parameters[key];
        let input;
        const evidence = { name: key, status: 'running' };
        try {
          input = nonDefaultInput(definition);
          const configured = await hostCall('configure', revision, { [key]: input }, { timeoutMs: 30000 });
          assert.equal(configured.ok, true, `configure ${key}: ${JSON.stringify(configured.error)}`);
          revision = configured.value.revision;
          const state = await getState();
          const actual = state.params[key];
          const actualSource = state.sourceParams[key];
          assert.equal(sameValue(actual, input), true,
            `${key} wire readback expected ${JSON.stringify(input)}, got ${JSON.stringify(actual)}`);
          const expected = expectedSource(definition, input);
          assert.equal(actualSource, expected,
            `${key} source readback expected ${JSON.stringify(expected)}, got ${JSON.stringify(actualSource)}`);
          evidence.status = 'pass';
          evidence.input = input;
          evidence.wireReadback = actual;
          evidence.sourceReadback = actualSource;
          evidence.presetAfterApply = state.preset;
          record.parametersVerified.push(key);
        } catch (error) {
          evidence.status = 'fail';
          evidence.input = input ?? null;
          evidence.error = errorCopy(error);
          record.parameterFailures.push({ name: key, ...evidence.error });
        }
        record.parameterEvidence.push(evidence);

        try {
          const restore = await hostCall('configure', revision, { [key]: defaultInput(definition) }, { timeoutMs: 30000 });
          if (restore.ok) revision = restore.value.revision;
        } catch {
          // The original failure is the relevant evidence; later full-default
          // setup below will surface a persistent adapter problem.
        }
      }

      const defaults = Object.fromEntries(parameterNames.map((key) => [key, defaultInput(capability.parameters[key])]));
      const allDefault = await hostCall('configure', revision, defaults, { timeoutMs: 30000 });
      assert.equal(allDefault.ok, true, `restore all defaults: ${JSON.stringify(allDefault.error)}`);
      revision = allDefault.value.revision;

      const run = async () => {
        const reset = await hostCall('action', 'reset', {}, { timeoutMs: 30000 });
        assert.equal(reset.ok, true, `setup reset: ${JSON.stringify(reset.error)}`);
        const startedRun = await hostCall('run', revision, { timeoutMs: 30000 });
        assert.equal(startedRun.ok, true, `run setup: ${JSON.stringify(startedRun.error)}`);
        return startedRun.value.runId;
      };
      const runId = await run();
      record.runId = runId;
      const firstRunMeasurements = await hostCall('getMeasurements', runId, { timeoutMs: 30000 });
      assert.equal(firstRunMeasurements.ok, true, JSON.stringify(firstRunMeasurements.error));

      const latest = Object.fromEntries(measurementNames.map((name) => [name, null]));
      const contexts = [];
      const observationCount = { value: 0 };

      const sample = async (scenarioId, phase) => {
        const measured = await hostCall('getMeasurements', runId, { timeoutMs: 30000 });
        if (!measured.ok) {
          for (const name of measurementNames) {
            latest[name] = {
              ...compactMeasurement(null),
              context: { scenarioId, phase, error: measured.error },
            };
          }
          return;
        }
        const state = await getState();
        const context = {
          scenarioId,
          phase,
          simTime: state.time,
          paused: state.paused,
          preset: state.preset,
          mode: state.mode,
        };
        for (const name of measurementNames) {
          const item = compactMeasurement(measured.value.values[name]);
          latest[name] = { ...item, context };
          observationCount.value += 1;
          if (item.status === 'computed' && Number.isFinite(item.value)
              && !record.measurementsVerified.includes(name)) {
            record.measurementsVerified.push(name);
            record.measurementEvidence[name] = {
              name,
              status: 'computed',
              verificationStatus: 'pass',
              value: item.value,
              unit: measured.value.values[name]?.unit ?? null,
              method: item.method,
              context,
            };
          }
        }
      };

      const executeAction = async (scenario, name, when) => {
        const result = await hostCall('action', name, {}, { timeoutMs: 30000 });
        scenario.actions.push({
          name,
          when,
          status: result.ok ? 'pass' : 'fail',
          error: result.ok ? null : result.error,
        });
      };

      const runScenario = async (scenario) => {
        const startedScenario = Date.now();
        const beforeCount = record.measurementsVerified.length;
        const scenarioRecord = {
          id: scenario.id,
          preset: scenario.preset ?? null,
          actions: [],
        };
        if (scenario.preset) {
          const applied = await hostCall('action', 'apply_preset', { presetId: scenario.preset }, { timeoutMs: 30000 });
          assert.equal(applied.ok, true, `preset ${scenario.preset}: ${JSON.stringify(applied.error)}`);
        } else {
          const reset = await hostCall('action', 'reset', {}, { timeoutMs: 30000 });
          assert.equal(reset.ok, true, `scenario reset: ${JSON.stringify(reset.error)}`);
          const resume = await hostCall('action', 'resume', {}, { timeoutMs: 30000 });
          assert.equal(resume.ok, true, `scenario resume: ${JSON.stringify(resume.error)}`);
        }
        // Advance deterministic experiment time through the declared `step`
        // action. Each call advances one physics dt; batching is only a
        // transport optimization, and all observations remain protocol
        // getMeasurements calls at explicit simulation times.
        const simDuration = scenario.simDuration ?? 4;
        const stepSimSeconds = scenario.stepSimSeconds ?? 0.5;
        const physicsDt = await frame.evaluate((id) => window.__lab.agent.getState(id).physicsDt, station.id);
        const timeScale = await frame.evaluate((id) => window.__lab.agent.getState(id).timeScale, station.id);
        const stepsPerBatch = Math.max(1, Math.round(stepSimSeconds / (physicsDt * (timeScale || 1))));
        const totalBatches = Math.max(1, Math.ceil(simDuration / stepSimSeconds));
        let earlyDone = false;
        let lateDone = false;
        await sample(scenario.id, 'sim-t0');
        for (let batch = 0; batch <= totalBatches; batch += 1) {
          const fraction = batch / totalBatches;
          if (!earlyDone && fraction >= (scenario.earlyAt ?? 0.05)) {
            for (const name of scenario.earlyActions || []) await executeAction(scenarioRecord, name, 'early');
            earlyDone = true;
          }
          if (!lateDone && fraction >= (scenario.lateAt ?? 0.7)) {
            for (const name of scenario.lateActions || []) await executeAction(scenarioRecord, name, 'late');
            lateDone = true;
          }
          if (batch > 0) {
            for (let index = 0; index < stepsPerBatch; index += 1) {
              const stepped = await hostCall('action', 'step', {}, { timeoutMs: 30000 });
              assert.equal(stepped.ok, true, `step batch ${batch}: ${JSON.stringify(stepped.error)}`);
            }
          }
          await sample(scenario.id, `sim-batch-${batch}/${totalBatches}`);
          if (measurementNames.length - record.measurementsVerified.length === 0) break;
        }
        const finalState = await getState();
        scenarioRecord.finalState = {
          time: finalState.time,
          paused: finalState.paused,
          preset: finalState.preset,
          mode: finalState.mode,
        };
        scenarioRecord.simDurationRequested = simDuration;
        scenarioRecord.stepsPerBatch = stepsPerBatch;
        scenarioRecord.verifiedBeforeScenario = beforeCount;
        scenarioRecord.verifiedCumulative = record.measurementsVerified.length;
        scenarioRecord.newlyVerified = record.measurementsVerified.length - beforeCount;
        scenarioRecord.durationMs = Date.now() - startedScenario;
        record.scenarios.push(scenarioRecord);
        contexts.push(scenario.id);
      };

      const baseline = {
        id: 'defaults-run-step',
        simDuration: Math.max(4, baselineMs / 1000),
        stepSimSeconds: 0.5,
        lateActions: Object.keys(capability.semanticActions || {})
          .filter((name) => name === 'do_record'),
      };
      await runScenario(baseline);

      if (record.measurementsVerified.length < measurementNames.length) {
        for (const scenario of specialScenarios(station.id, capability)) {
          if (record.measurementsVerified.length === measurementNames.length) break;
          await runScenario(scenario);
        }
      }

      // Generic preset fallback for any remaining mode/accumulator-dependent
      // fields. Stops as soon as the union covers every declared measurement.
      if (record.measurementsVerified.length < measurementNames.length) {
        for (const preset of capability.presets) {
          if (record.measurementsVerified.length === measurementNames.length) break;
          if (record.scenarios.some((item) => item.preset === preset.id)) continue;
          await runScenario({
            id: `fallback-preset-${preset.id}`,
            preset: preset.id,
            simDuration: 8,
            stepSimSeconds: 0.5,
            lateActions: Object.hasOwn(capability.semanticActions, 'do_record') ? ['do_record'] : [],
          });
        }
      }

      for (const name of measurementNames) {
        if (record.measurementEvidence[name]) continue;
        const last = latest[name];
        record.measurementFailures.push({
          name,
          status: last?.status || 'not_observed',
          value: last?.value ?? null,
          rawValue: last?.rawValue ?? null,
          reason: last?.reason || null,
          lastContext: last?.context || null,
          scenariosTried: contexts,
        });
      }
      record.measurementsVerified.sort();
      record.parameterFailures.sort((a, b) => a.name.localeCompare(b.name));
      record.status = record.parameterFailures.length === 0 && record.measurementFailures.length === 0
        ? 'pass' : 'fail';
      record.observationCount = observationCount.value;
      record.durationMs = Date.now() - started;
      record.pageErrors = pageErrors.slice(stationPageErrorStart);
      console.log(`${record.status === 'pass' ? 'PASS' : 'FAIL'} ${station.id} `
        + `params ${record.parametersVerified.length}/${record.parameterCount}, `
        + `measurements ${record.measurementsVerified.length}/${record.measurementCount}`
        + `${record.measurementFailures.length ? ` missing: ${record.measurementFailures.map((item) => item.name).join(',')}` : ''}`);
    } catch (error) {
      record.status = 'fail';
      record.error = errorCopy(error);
      record.durationMs = Date.now() - started;
      record.pageErrors = pageErrors.slice(stationPageErrorStart);
      console.error(`FAIL ${station.id}: ${error.message}`);
    } finally {
      if (hostAttached) await page.evaluate(() => window.__verifyHost?.detach?.()).catch(() => {});
      report.results.push(record);
    }
  }

  report.totals = {
    stationsRequired: report.results.length,
    stationsPassed: report.results.filter((item) => item.status === 'pass').length,
    stationsFailed: report.results.filter((item) => item.status !== 'pass').length,
    parametersRequired: report.results.reduce((sum, item) => sum + item.parameterCount, 0),
    parametersVerified: report.results.reduce((sum, item) => sum + item.parametersVerified.length, 0),
    parametersFailed: report.results.reduce((sum, item) => sum + item.parameterFailures.length, 0),
    measurementsRequired: report.results.reduce((sum, item) => sum + item.measurementCount, 0),
    measurementsVerified: report.results.reduce((sum, item) => sum + item.measurementsVerified.length, 0),
    measurementsFailed: report.results.reduce((sum, item) => sum + item.measurementFailures.length, 0),
    pageErrors: pageErrors.length,
  };
  report.status = report.totals.stationsFailed === 0 ? 'pass' : 'fail';
} catch (error) {
  report.status = 'fail';
  report.fatalError = errorCopy(error);
  console.error('FATAL', error);
} finally {
  report.finishedAt = new Date().toISOString();
  let finalReport = report;
  if (mergeExisting && only) {
    try {
      const previous = JSON.parse(await readFile(reportPath, 'utf8'));
      const replacements = new Map(report.results.map((item) => [item.variantId, item]));
      const results = (previous.results || []).map((item) => replacements.get(item.variantId) || item);
      for (const item of report.results) {
        if (!results.some((existing) => existing.variantId === item.variantId)) results.push(item);
      }
      const sum = (key) => results.reduce((total, item) => total + (item[key] || 0), 0);
      finalReport = {
        ...previous,
        ...report,
        startedAt: previous.startedAt || report.startedAt,
        requestedStationCount: results.length,
        results,
        totals: {
          stationsRequired: results.length,
          stationsPassed: results.filter((item) => item.status === 'pass').length,
          stationsFailed: results.filter((item) => item.status !== 'pass').length,
          parametersRequired: sum('parameterCount'),
          parametersVerified: results.reduce((total, item) => total + (item.parametersVerified?.length || 0), 0),
          parametersFailed: results.reduce((total, item) => total + (item.parameterFailures?.length || 0), 0),
          measurementsRequired: sum('measurementCount'),
          measurementsVerified: results.reduce((total, item) => total + (item.measurementsVerified?.length || 0), 0),
          measurementsFailed: results.reduce((total, item) => total + (item.measurementFailures?.length || 0), 0),
          pageErrors: (previous.pageErrors?.length || 0) + pageErrors.length,
        },
        partialRerun: { only, runNonce, status: report.status, startedAt: report.startedAt, finishedAt: report.finishedAt },
      };
      finalReport.status = finalReport.totals.stationsFailed === 0 && !finalReport.fatalError ? 'pass' : 'fail';
    } catch (error) {
      console.error('MERGE FAILED; writing only this partial run', error.message);
    }
  }
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(finalReport, null, 2)}\n`, 'utf8');
  console.log('REPORT', reportPath, finalReport.status, finalReport.totals || finalReport.fatalError || report.fatalError);
  await browser.close();
  if (report.status !== 'pass') process.exitCode = 1;
}
