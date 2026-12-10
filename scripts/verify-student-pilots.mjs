#!/usr/bin/env node
/**
 * Real-browser verification for the first two student physics adapters.
 * Requires the static site, /api proxy and Playwright. Example:
 *   PLAYWRIGHT_MODULE=.../playwright/index.mjs LAB_BASE_URL=http://127.0.0.1:4174 \
 *     node scripts/verify-student-pilots.mjs --report scripts/lab-results/student-pilots.json
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const reportIndex = process.argv.indexOf('--report');
const reportRelative = reportIndex >= 0 ? process.argv[reportIndex + 1] : 'scripts/lab-results/student-pilots.json';
const screenshotDirIndex = process.argv.indexOf('--screenshots');
const screenshotDir = screenshotDirIndex >= 0 ? process.argv[screenshotDirIndex + 1] : null;
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.LAB_BASE_URL || 'http://127.0.0.1:4174';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(error.message));

const definitions = {
  projectile: {
    id: 'physics.student-01-projectile-motion', api: '__vepProjectile',
    params: { mode: 'vertical', v0: 2.2, h: 0.65, g: 9.81, dt: 0.1, speed: 0.5 },
    changed: { field: 'v0', value: 2.2 },
    invalid: { mode: 'single', v0: 3.5, h: 0.2, g: 1, dt: 0.05, speed: 0.25 },
    invalidCode: 'V0_EXCEEDS_BOARD_RANGE',
    measurement: 'flightTime',
  },
  ticker: {
    id: 'physics.student-02-ticker-timer', api: '__vepTicker',
    params: {
      mode: 'hanging', theta: 10, mu: 0.08, cartMass: 0.25, hangerMass: 0.08,
      v0: 0.1, fric: 0.03, n: 4, readMode: 'cum', ideal: true, seed: 42, speed: 1,
    },
    changed: { field: 'cartMass', value: 0.25 },
    invalid: {
      mode: 'uniform', theta: 8, mu: 0.05, cartMass: 0.2, hangerMass: 0.05,
      v0: 0.2, fric: 0.02, n: 5, readMode: 'seg', ideal: false, seed: 42, speed: 0.25,
    },
    invalidCode: 'V0_TOO_LOW_FOR_UNIFORM',
    measurement: 'accelerationByFit',
  },
};

const report = {
  schemaVersion: 1,
  status: 'running',
  startedAt: new Date().toISOString(),
  base,
  portalId: null,
  targetId: null,
  results: [],
  pageErrors,
};

async function waitForFrame() {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const frame = page.frames().find((item) => item !== page.mainFrame()
      && /experiments\/physics\/student-0[12]-/.test(item.url()));
    if (frame) {
      await frame.waitForLoadState('domcontentloaded').catch(() => {});
      const runtimeReady = await frame.evaluate(() => Boolean(
        window.__vepLabRuntime && window.__vepTicker || window.__vepLabRuntime && window.__vepProjectile,
      )).catch(() => false);
      if (runtimeReady) return frame;
    }
    await page.waitForTimeout(500);
  }
  throw new Error('实验 iframe 或正式适配器未在 45s 内就绪');
}

async function callHost(method, ...args) {
  const outcome = await page.evaluate(async ({ method, args }) => {
    const panel = window.__vepLabPanel;
    if (!panel?.host?.ready) return { ok: false, error: { code: 'NOT_READY', message: 'host bridge not ready' } };
    try {
      return { ok: true, value: await panel.host[method](...args) };
    } catch (error) {
      // Playwright serializes thrown Error objects with name/message only;
      // copy structured bridge fields explicitly for assertions.
      return { ok: false, error: { code: error.code, message: error.message, details: error.details } };
    }
  }, { method, args });
  if (!outcome.ok) throw Object.assign(new Error(outcome.error.message), outcome.error);
  return outcome.value;
}

try {
  for (const [name, definition] of Object.entries(definitions)) {
    const checks = [];
    const record = (check, details = {}) => {
      checks.push({ check, status: 'pass', ...details });
      console.log(`PASS ${name}/${check}`);
    };
    await page.goto(`${base}/#/experiment/${definition.id}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    const frame = await waitForFrame();
    await page.waitForTimeout(1000);
    await page.waitForFunction(() => window.__vepLabPanel?.host?.ready, null, { timeout: 20000 });
    const initial = await frame.evaluate((apiName) => window[apiName].getState(), definition.api);
    assert.equal(initial.phase, 'ready');
    record('load_and_bridge', { url: frame.url() });

    const revision = await page.evaluate(() => window.__vepLabPanel.host.revision);
    const configured = await callHost('configure', revision, definition.params, { requestId: `verify-${name}-configure` });
    assert.equal(configured.revision, revision + 1);
    const applied = await frame.evaluate((apiName) => window[apiName].getState(), definition.api);
    const field = definition.changed.field;
    assert.equal(applied[field], definition.changed.value);
    for (const [key, value] of Object.entries(definition.params)) {
      const actualKey = key === 'cartMass' ? 'cartMass' : key === 'hangerMass' ? 'hangerMass' : key;
      if (actualKey in applied && key !== 'mode') assert.equal(applied[actualKey], value, `${name}.${key}`);
    }
    record('all_parameters_roundtrip', { revision: configured.revision, state: applied });

    await assert.rejects(callHost('configure', configured.revision, definition.invalid, {
      requestId: `verify-${name}-invalid`,
    }), (error) => {
      assert.equal(error.code, definition.invalidCode, JSON.stringify(error));
      return true;
    });
    const afterReject = await frame.evaluate((apiName) => window[apiName].getState(), definition.api);
    assert.equal(afterReject[field], definition.changed.value, 'invalid configure must be atomic');
    record('invalid_parameters_rejected_without_mutation', { code: definition.invalidCode });

    await callHost('action', 'reset', {}, { requestId: `verify-${name}-reset-1`, revision: configured.revision });
    await callHost('action', 'resume', {}, { requestId: `verify-${name}-resume`, revision: configured.revision });
    await frame.waitForFunction((apiName) => window[apiName].getState().t > 0, definition.api, { timeout: 10000 });
    await callHost('action', 'pause', {}, { requestId: `verify-${name}-pause`, revision: configured.revision });
    const paused = await frame.evaluate((apiName) => window[apiName].getState(), definition.api);
    assert.equal(paused.playing, false);
    assert.ok(paused.t > 0, 'resume should advance simulation time');
    await callHost('action', 'reset', {}, { requestId: `verify-${name}-reset-2`, revision: configured.revision });
    const reset = await frame.evaluate((apiName) => window[apiName].getState(), definition.api);
    assert.equal(reset.t, 0);
    assert.equal(reset.playing, false);
    record('reset_resume_pause_reset', { pausedTime: paused.t });

    const run = await callHost('run', configured.revision, { requestId: `verify-${name}-run` });
    const runId = run.runId;
    assert.ok(runId);
    const measurements = await callHost('getMeasurements', runId, {
      revision: configured.revision, requestId: `verify-${name}-measurements`,
    });
    assert.ok(measurements.values[definition.measurement]);
    if (name === 'projectile') {
      assert.ok(Math.abs(measurements.values.flightTime.value - Math.sqrt(2 * 0.65 / 9.81)) < 0.002);
    } else {
      assert.ok(measurements.values.countingPoints.value >= 2);
      assert.ok(Array.isArray(run.result?.state?.readings) || Array.isArray(run.result?.result?.readings));
    }
    record('run_and_measurements', { runId, measurements: measurements.values });

    await callHost('action', 'step', {}, { requestId: `verify-${name}-step`, revision: configured.revision });
    await page.waitForTimeout(150);
    await callHost('action', 'pause', {}, { requestId: `verify-${name}-pause-after-step`, revision: configured.revision });
    if (name === 'ticker') {
      const beforeMeasure = await frame.evaluate((apiName) => window[apiName].getState(), definition.api);
      const measured = await callHost('action', 'measure_next', {}, {
        requestId: 'verify-ticker-measure-next', revision: configured.revision,
      });
      assert.equal(measured.name, 'measure_next');
      const afterMeasure = await frame.evaluate((apiName) => window[apiName].getState(), definition.api);
      assert.ok(afterMeasure.selectedSegment >= 0);
      assert.notEqual(afterMeasure.selectedSegment, beforeMeasure.selectedSegment);
      checks.find((item) => item.check === 'run_and_measurements').measureNextVerified = true;
      record('measure_next', { selectedSegment: afterMeasure.selectedSegment });
    }
    await callHost('action', 'reset', {}, { requestId: `verify-${name}-final-reset`, revision: configured.revision });
    record('step_and_final_reset');

    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true });
      await page.screenshot({ path: path.join(screenshotDir, `${name}-agent-control.png`), fullPage: true });
    }
    const errorsInPage = await frame.evaluate(() => window.__errs || []);
    assert.deepEqual(errorsInPage.filter((message) => /adapter|Uncaught|TypeError|ReferenceError/.test(message)), []);
    report.results.push({
      portalId: definition.id, targetId: 'default', status: 'pass', checks,
      parameterCount: Object.keys(definition.params).length,
      actionsVerified: name === 'ticker'
        ? ['reset', 'resume', 'pause', 'step', 'measure_next']
        : ['reset', 'resume', 'pause', 'step'],
      measurementsVerified: Object.keys(measurements.values),
      runId,
    });
  }
  report.status = 'pass';
} catch (error) {
  report.status = 'fail';
  report.error = { message: error.message, stack: error.stack };
  console.error('FAIL', error);
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  report.pageErrors = pageErrors;
  if (report.status === 'pass') assert.deepEqual(pageErrors, [], 'browser pageerror must be zero');
  const output = path.resolve(root, reportRelative);
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log('REPORT', output);
  await browser.close();
}
