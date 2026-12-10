#!/usr/bin/env node
/**
 * Real Chromium verification for all 42 holo stations through the actual
 * single-file build and VEP LabHost/LabRuntime message bridge.
 *
 * Usage:
 *   PLAYWRIGHT_MODULE=... CHROMIUM_EXECUTABLE=... \
 *     node scripts/verify-browser.mjs [--report ../../../scripts/lab-results/holo-stations.json]
 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourceRoot = path.resolve(here, '..');
const repoRoot = path.resolve(sourceRoot, '../..');
const defaultReport = path.join(repoRoot, 'scripts/lab-results/holo-stations.json');
const reportArgIndex = process.argv.indexOf('--report');
const reportPath = reportArgIndex >= 0
  ? path.resolve(process.cwd(), process.argv[reportArgIndex + 1]) : defaultReport;
const onlyArgIndex = process.argv.indexOf('--only');
const only = onlyArgIndex >= 0 ? process.argv[onlyArgIndex + 1].split(',') : null;
const playwrightSpec = process.env.PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = await import(/^[A-Za-z]:[\\/]/.test(playwrightSpec)
  ? new URL(`file:///${playwrightSpec.split(path.sep).join('/')}`).href
  : playwrightSpec);
const executablePath = process.env.CHROMIUM_EXECUTABLE || undefined;
const base = process.env.LAB_BASE_URL || 'http://127.0.0.1:4174';
const experimentUrl = `${base}/experiments/physics/holo-phys-lab/index.html`;
const manifest = JSON.parse(await readFile(
  path.join(repoRoot, 'experiments/physics/holo-phys-lab/experiment.json'), 'utf8',
));
const catalogText = await readFile(path.join(repoRoot, 'assets/holo-catalog.js'), 'utf8');
const catalog = JSON.parse(catalogText.slice(
  catalogText.indexOf('{', catalogText.indexOf('window.__HOLO_CATALOG__')),
  catalogText.lastIndexOf('};') + 1,
));
const stations = catalog.experiments.filter((item) => !only || only.includes(item.id));
const runNonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const requestId = (stationId, suffix) => `verify-${runNonce}-${stationId}-${suffix}`;

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
const page = await context.newPage();
const pageErrors = [];
const consoleErrors = [];
page.on('pageerror', (error) => pageErrors.push({ message: error.message, stack: error.stack }));
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 1000));
});

const report = {
  schemaVersion: 1,
  status: 'running',
  startedAt: new Date().toISOString(),
  runNonce,
  base,
  experimentId: manifest.id,
  buildIndexBytes: (await readFile(path.join(repoRoot, 'experiments/physics/holo-phys-lab/index.html'))).length,
  expectedStationCount: 42,
  requestedStationCount: stations.length,
  results: [],
  pageErrors,
  consoleErrors,
};

function pickChange(capability) {
  const entries = Object.entries(capability.parameters);
  const preferred = entries.find(([key]) => ['g', 'E', 'U', 'lambda', 'L', 'R', 'B'].includes(key))
    || entries[0];
  const [key, definition] = preferred;
  let value;
  if (definition.type === 'boolean') value = !definition.default;
  else if (definition.enum) value = definition.enum.find((item) => item !== definition.default);
  else {
    const min = definition.valueWrapper ? definition.properties.value.min : definition.min;
    const max = definition.valueWrapper ? definition.properties.value.max : definition.max;
    const fallback = definition.valueWrapper ? definition.default.value : definition.default;
    value = min !== fallback ? min : max;
  }
  return { key, value, input: definition.valueWrapper ? { value } : value, definition };
}

async function waitForStation(frame, stationId) {
  const deadline = Date.now() + 60000;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await frame.evaluate((expectedId) => ({
        hasLab: !!window.__lab,
        station: window.__lab?.current?.id ?? null,
        expectedId,
        runtime: !!window.__vepHoloLabRuntime,
        bridgeError: window.__vepHoloBridgeError || null,
        boot: document.getElementById('boot-note')?.textContent || '',
      }), stationId);
      if (last.hasLab && last.station === stationId && last.runtime) return last;
    } catch (error) {
      last = { evaluationError: error.message };
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`station ${stationId} not ready: ${JSON.stringify(last)}`);
}

async function hostCall(host, method, ...args) {
  try {
    return { ok: true, value: await host[method](...args) };
  } catch (error) {
    return {
      ok: false,
      error: { code: error.code, message: error.message, details: error.details || null },
    };
  }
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
    const record = {
      variantId: station.id,
      no: station.no,
      name: station.name,
      status: 'running',
      checks: [],
    };
    let host = null;
    let frame = null;
    try {
      const capability = JSON.parse(await readFile(path.join(
        repoRoot, 'experiments/physics/holo-phys-lab/capabilities', `${station.id}.v1.json`,
      ), 'utf8'));
      const change = pickChange(capability);
      record.change = change;

      frame = page.frames().find((item) => item.url().includes('/holo-phys-lab/index.html'));
      if (!frame) {
        await page.evaluate(() => {
          const old = document.getElementById('verify-frame');
          old?.remove();
          const iframe = document.createElement('iframe');
          iframe.id = 'verify-frame';
          iframe.style.cssText = 'position:fixed;inset:0;width:1280px;height:800px;border:0;z-index:99999;background:#06101a';
          document.body.append(iframe);
        });
        frame = page.frames().find((item) => item.url() === 'about:blank' && item !== page.mainFrame());
      }
      const url = `${experimentUrl}?verify=${Date.now()}#${encodeURIComponent(station.id)}`;
      await frame.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      const frameDeadline = Date.now() + 45000;
      while (Date.now() < frameDeadline && !page.frames().some((item) => item.url().includes(`#${station.id}`))) {
        await page.waitForTimeout(200);
      }
      frame = page.frames().find((item) => item.url().includes(`#${station.id}`));
      assert.ok(frame, `frame for ${station.id} not found`);
      const readyState = await waitForStation(frame, station.id);
      record.checks.push({ check: 'real_station_loaded', status: 'pass', readyState });

      host = await page.evaluateHandle(({ variantId }) => {
        const iframe = document.getElementById('verify-frame');
        const instance = new window.__VerifyLabHost({
          frame: iframe,
          experimentId: 'physics.holo-phys-lab',
          variantId,
          expectedOrigin: location.origin,
          handshakeTimeoutMs: 30000,
          timeoutMs: 20000,
        });
        instance.attach();
        window.__verifyHost = instance;
        return instance;
      }, { variantId: station.id });
      const hostRef = host.asElement();
      // JS handles cannot call methods directly; keep host in page and use a
      // small evaluator that always targets the current instance.
      const call = async (method, ...args) => page.evaluate(async ({ method, args }) => {
        try {
          return { ok: true, value: await window.__verifyHost[method](...args) };
        } catch (error) {
          return { ok: false, error: { code: error.code, message: error.message, field: error.field || null, details: error.details || null } };
        }
      }, { method, args });

      const ready = await call('whenReady', { timeoutMs: 30000 });
      assert.equal(ready.ok, true, JSON.stringify(ready.error));
      assert.equal(ready.value.variantId, station.id);
      record.checks.push({ check: 'bridge_session_ready', status: 'pass', sessionId: ready.value.sessionId });

      const configured = await call('configure', 0, { [change.key]: change.input }, {
        requestId: requestId(station.id, 'configure'), timeoutMs: 20000,
      });
      assert.equal(configured.ok, true, JSON.stringify(configured.error));
      assert.equal(configured.value.revision, 1);
      const stateAfter = await frame.evaluate((id) => window.__lab.agent.getState(id), station.id);
      assert.deepEqual(stateAfter.params[change.key], change.input);
      const expectedSource = change.definition?.optionValues?.[change.value] ?? change.value;
      assert.equal(stateAfter.sourceParams[change.key], expectedSource);
      record.checks.push({
        check: 'declared_param_roundtrip', status: 'pass',
        key: change.key, requested: change.value, actual: stateAfter.params[change.key],
        revision: configured.value.revision,
      });

      const invalidUnknown = await call('configure', 1, { __not_declared__: 1 }, {
        requestId: requestId(station.id, 'unknown'),
      });
      assert.equal(invalidUnknown.ok, false);
      assert.equal(invalidUnknown.error.code, 'UNKNOWN_PARAMETER');
      const invalidRange = await call('configure', 1, { [change.key]: change.input }, {
        requestId: requestId(station.id, 'repeat-ok'),
      });
      // Repeating a legal value is allowed and increments configure revision;
      // use it to prove revision advancement then reject stale revision 1.
      assert.equal(invalidRange.ok, true, JSON.stringify(invalidRange.error));
      assert.equal(invalidRange.value.revision, 2);
      const stale = await call('action', 'pause', {}, { revision: 1, requestId: requestId(station.id, 'stale') });
      assert.equal(stale.ok, false);
      assert.equal(stale.error.code, 'STALE_STATE');
      record.checks.push({
        check: 'strict_unknown_and_stale_rejected', status: 'pass',
        unknownCode: invalidUnknown.error.code, staleCode: stale.error.code,
      });

      const preset = capability.presets.find((item) => item.id !== stateAfter.preset && item.id !== 'chaos')
        || capability.presets.find((item) => item.id !== stateAfter.preset)
        || capability.presets[0];
      const presetResult = await call('action', 'apply_preset', { presetId: preset.id }, {
        revision: 2, requestId: requestId(station.id, 'preset'),
      });
      assert.equal(presetResult.ok, true, JSON.stringify(presetResult.error));
      assert.equal(presetResult.value.state.preset, preset.id);
      record.checks.push({ check: 'preset_applied', status: 'pass', presetId: preset.id });

      const pause = await call('action', 'pause', {}, { revision: 2, requestId: requestId(station.id, 'pause') });
      assert.equal(pause.ok, true, JSON.stringify(pause.error));
      assert.equal(pause.value.state.paused, true);
      const resume = await call('action', 'resume', {}, { revision: 2, requestId: requestId(station.id, 'resume') });
      assert.equal(resume.ok, true, JSON.stringify(resume.error));
      const beforeStep = resume.value.state.time;
      const step = await call('action', 'step', {}, { revision: 2, requestId: requestId(station.id, 'step') });
      assert.equal(step.ok, true, JSON.stringify(step.error));
      assert.ok(step.value.state.time > beforeStep);
      record.checks.push({
        check: 'pause_resume_step', status: 'pass',
        beforeStep, afterStep: step.value.state.time,
      });

      const run = await call('run', 2, { requestId: requestId(station.id, 'run'), timeoutMs: 30000 });
      if (!run.ok) {
        record.runDiagnostic = await frame.evaluate(() => window.__vepHoloLastRunError || null);
      }
      assert.equal(run.ok, true, JSON.stringify(run.error));
      const runId = run.value.runId;
      assert.ok(runId);
      const measurements = await call('getMeasurements', runId, {
        revision: 2, requestId: requestId(station.id, 'measurements'),
      });
      assert.equal(measurements.ok, true, JSON.stringify(measurements.error));
      const values = measurements.value.values;
      const declaredKeys = Object.keys(capability.measurements);
      assert.deepEqual(Object.keys(values).sort(), [...declaredKeys].sort());
      const computed = Object.entries(values).filter(([, item]) => item.status === 'computed');
      assert.ok(computed.length > 0);
      for (const [key, item] of computed) assert.ok(Number.isFinite(item.value), key);
      record.checks.push({
        check: 'run_and_measurements', status: 'pass', runId,
        declared: declaredKeys.length, computed: computed.length,
        unavailable: declaredKeys.length - computed.length,
        sample: Object.fromEntries(computed.slice(0, 4)),
      });

      const reset = await call('action', 'reset', {}, { revision: 2, requestId: requestId(station.id, 'reset') });
      assert.equal(reset.ok, true, JSON.stringify(reset.error));
      assert.equal(reset.value.state.time, 0);
      record.checks.push({ check: 'reset', status: 'pass' });

      // Direct formal API negative checks do not depend on host request IDs.
      const negative = await frame.evaluate((id) => {
        const api = window.__lab.agent;
        const out = [];
        const attempt = (fn) => {
          try { fn(); return null; } catch (error) { return error.code; }
        };
        out.push(attempt(() => api.setParams(id, { __bad__: 1 })));
        out.push(attempt(() => api.selectStation('__no_such_station__')));
        return out;
      }, station.id);
      assert.deepEqual(negative, ['UNKNOWN_PARAMETER', 'UNKNOWN_STATION']);
      record.checks.push({ check: 'direct_api_negative_station_and_param', status: 'pass' });

      record.status = 'pass';
      record.durationMs = Date.now() - started;
      console.log(`PASS ${station.no}/42 ${station.id} (${record.durationMs}ms, ${computed.length}/${declaredKeys.length} values)`);
    } catch (error) {
      record.status = 'fail';
      record.error = { code: error.code || null, message: error.message, stack: error.stack };
      record.durationMs = Date.now() - started;
      console.error(`FAIL ${station.id}: ${error.message}`);
    } finally {
      if (host) {
        await page.evaluate(() => window.__verifyHost?.detach?.()).catch(() => {});
        await host.dispose?.().catch?.(() => {});
      }
      report.results.push(record);
    }
  }

  // One explicit cross-station session/revision test on the real page.
  if (!only) {
    const security = { check: 'cross_station_and_old_revision', status: 'running' };
    try {
      const frame = page.frames().find((item) => item.url().includes('/holo-phys-lab/index.html'));
      const result = await frame.evaluate(() => {
        const app = window.__lab;
        const api = app.agent;
        const first = app.current.id;
        const other = first === 'chaos' ? 'orbit' : 'chaos';
        const oldRevision = app.__stationControl.revision;
        const before = JSON.stringify(api.getState(first).params);
        api.selectStation(other);
        const otherBefore = JSON.stringify(api.getState(other).params);
        const errors = {};
        try { api.reset(first); } catch (error) { errors.oldStation = error.code; }
        try { api.setParams(other, {}, { expectedRevision: oldRevision }); } catch (error) { errors.oldRevision = error.code; }
        try { api.selectStation('missing'); } catch (error) { errors.unknownStation = error.code; }
        return { first, other, before, otherBefore, after: JSON.stringify(api.getState(other).params), errors };
      });
      assert.equal(result.errors.oldStation, 'STATION_NOT_ACTIVE');
      assert.equal(result.errors.oldRevision, 'STALE_STATE');
      assert.equal(result.errors.unknownStation, 'UNKNOWN_STATION');
      assert.equal(result.otherBefore, result.after, 'rejected cross-station/stale calls must not mutate new station');
      security.status = 'pass';
      security.details = result;
    } catch (error) {
      security.status = 'fail';
      security.error = { message: error.message, stack: error.stack };
      report.status = 'fail';
    }
    report.security = security;
  }

  // file:// proves the rebuilt HTML is genuinely self-contained; the VEP
  // postMessage bridge intentionally requires HTTP(S), so use the direct API.
  if (!only) {
    const offline = { check: 'file_url_single_file_api', status: 'running' };
    const offlinePage = await context.newPage();
    const offlineErrors = [];
    offlinePage.on('pageerror', (error) => offlineErrors.push(error.message));
    try {
      const filePath = path.join(repoRoot, 'experiments/physics/holo-phys-lab/index.html')
        .split(path.sep).join('/');
      await offlinePage.goto(`file:///${filePath}#chaos`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await offlinePage.waitForFunction(() => window.__lab?.agent && window.__lab.current?.id === 'chaos', null, { timeout: 60000 });
      const state = await offlinePage.evaluate(() => {
        const api = window.__lab.agent;
        const before = api.getState('chaos').params.g;
        const changed = api.setParams('chaos', { g: 1.23 });
        const measurements = api.getMeasurements('chaos');
        return {
          before, requested: 1.23, actual: changed.params.g, sourceActual: changed.sourceParams.g,
          computed: Object.values(measurements.values).filter((item) => item.status === 'computed').length,
          stationCount: api.listStations().length,
        };
      });
      assert.equal(state.actual, 1.23);
      assert.ok(state.computed > 0);
      assert.equal(state.stationCount, 42);
      assert.deepEqual(offlineErrors, []);
      offline.status = 'pass';
      offline.details = { ...state, pageErrors: offlineErrors };
    } catch (error) {
      offline.status = 'fail';
      offline.error = { message: error.message, stack: error.stack, pageErrors: offlineErrors };
    } finally {
      await offlinePage.close();
    }
    report.offline = offline;
  }

  const failed = report.results.filter((item) => item.status !== 'pass');
  report.status = failed.length === 0 && report.security?.status !== 'fail'
    && report.offline?.status !== 'fail' ? 'pass' : 'fail';
  report.summary = {
    total: report.results.length,
    passed: report.results.filter((item) => item.status === 'pass').length,
    failed: failed.length,
    parameterRoundtrips: report.results.filter((item) => item.checks.some((check) => check.check === 'declared_param_roundtrip')).length,
    measurementRuns: report.results.filter((item) => item.checks.some((check) => check.check === 'run_and_measurements')).length,
  };
} catch (error) {
  report.status = 'fail';
  report.fatalError = { message: error.message, stack: error.stack };
  console.error('FATAL', error);
} finally {
  report.finishedAt = new Date().toISOString();
  report.pageErrors = pageErrors;
  report.consoleErrors = consoleErrors.slice(0, 100);
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log('REPORT', reportPath, report.status, report.summary || report.fatalError?.message || '');
  await browser.close();
  if (report.status !== 'pass') process.exitCode = 1;
}
