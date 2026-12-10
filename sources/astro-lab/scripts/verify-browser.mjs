#!/usr/bin/env node
// Real Chromium verification of the built single-file solar-system page.
// Writes scripts/lab-results/solar-m1-m9.json only after executing these checks.

import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const playwrightPath = 'C:/Users/13882/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(playwrightPath).href);

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const reportPath = resolve(root, 'scripts/lab-results/solar-m1-m9.json');
const base = process.env.VEP_LAB_BASE || 'http://127.0.0.1:4174';
const executablePath = 'C:/Users/13882/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';
const onlyArgIndex = process.argv.indexOf('--only');
const mergeExisting = process.argv.includes('--merge-existing');
const ids = onlyArgIndex >= 0
  ? process.argv[onlyArgIndex + 1].split(',').map((item) => item.trim()).filter(Boolean)
  : ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9'];
const samples = {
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

const startedAt = new Date().toISOString();
const consoleErrors = [];
const pageErrors = [];
const badResponses = [];
let browser;
let currentTarget = null;
const results = [];
let fatal = null;

try {
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/favicon.ico', (route) => route.fulfill({ status: 204, body: '' }));
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(String(error?.stack || error)));
  page.on('response', (response) => {
    if (response.status() >= 400) badResponses.push({ status: response.status(), url: response.url() });
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push({ targetId: currentTarget, text: message.text(), location: message.location() });
    }
  });

  // Same-origin JSON document is a lightweight parent; replace its body with
  // one iframe. The product page itself is the actual built artifact.
  await page.goto(`${base}/experiments/physics/solar-system/experiment.json`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((src) => {
    document.body.innerHTML = `<iframe id="lab-frame" title="solar lab" src="${src}" style="width:1200px;height:900px;border:0"></iframe>`;
  }, `${base}/experiments/physics/solar-system/index.html`);
  await page.waitForFunction(() => {
    const child = document.getElementById('lab-frame')?.contentWindow;
    return Boolean(child?.__vepSolarLabRuntimes && child?.__astro?.shell);
  }, { timeout: 30000 });

  for (const id of ids) {
    currentTarget = id;
    const outcome = await page.evaluate(async ({ id, params }) => {
      const { LabHost } = await import('/assets/lab-bridge/host.js');
      const frame = document.getElementById('lab-frame');
      const host = new LabHost({
        frame,
        parentWindow: window,
        expectedOrigin: location.origin,
        selfOrigin: location.origin,
        experimentId: 'physics.solar-system',
        variantId: id,
        handshakeTimeoutMs: 15000,
        timeoutMs: 20000,
      });
      host.attach();
      const record = { targetId: id, checks: [], measurements: null, actionsVerified: [] };
      try {
        await host.whenReady({ timeoutMs: 15000 });
        record.checks.push({ check: 'load_and_bridge', status: 'pass', revision: host.revision });

        const selected = await host.action('select_model', { model: id });
        if (selected.state.variantId !== id) throw new Error('select_model returned wrong variant');
        record.checks.push({ check: 'select_model', status: 'pass', state: selected.state });
        record.actionsVerified.push('select_model');

        const configured = await host.configure(host.revision, params, { timeoutMs: 20000 });
        for (const [key, value] of Object.entries(params)) {
          if (configured.params[key] !== value) throw new Error(`configure mismatch ${key}`);
        }
        record.checks.push({ check: 'non_default_configure_readback', status: 'pass', params: configured.params });
        record.parameterCount = Object.keys(params).length;
        record.parametersVerified = Object.keys(params);

        const final = await host.run(configured.revision, { timeoutMs: 30000 });
        if (!final.runId) throw new Error('missing runId');
        const measured = await host.getMeasurements(final.runId, { timeoutMs: 20000 });
        const entries = Object.entries(measured.values);
        if (!entries.length) throw new Error('no measurements');
        for (const [name, item] of entries) {
          if (!item || !['computed', 'state_snapshot', 'unavailable'].includes(item.status)) throw new Error(`bad measurement ${name}`);
          if (item.value !== null && !Number.isFinite(item.value)) throw new Error(`nonfinite ${name}`);
        }
        record.measurements = measured.values;
        record.measurementCount = entries.length;
        record.checks.push({
          check: 'run_and_getMeasurements', status: 'pass', runId: final.runId,
          measurementCount: entries.length,
        });

        const paused = await host.action('pause', {});
        if (paused.state.paused !== true) throw new Error('pause did not take effect');
        const resumed = await host.action('resume', {});
        if (resumed.state.paused !== false) throw new Error('resume did not take effect');
        record.checks.push({ check: 'pause_resume', status: 'pass' });
        record.actionsVerified.push('pause', 'resume');

        const reset = await host.action('reset', {});
        for (const [key, value] of Object.entries(params)) {
          if (reset.state.params[key] !== value) throw new Error(`reset lost ${key}`);
        }
        if (reset.state.paused !== false) throw new Error('reset remained paused');
        record.checks.push({ check: 'reset_preserves_config', status: 'pass', state: reset.state });
        record.actionsVerified.push('reset');

        if (id === 'M4') {
          const burn1 = await host.action('burn1', {});
          if (burn1.state.phase !== 'tr') throw new Error('burn1 did not enter transfer');
          await new Promise((resolve, reject) => {
            const started = Date.now();
            const timer = setInterval(() => {
              const state = frame.contentWindow.__astro?.shell?.getState?.();
              if (state?.canBurn2) { clearInterval(timer); resolve(); }
              else if (Date.now() - started > 20000) {
                clearInterval(timer);
                reject(new Error('timed out waiting for M4 apoapsis'));
              }
            }, 100);
          });
          const burn2 = await host.action('burn2', {});
          if (burn2.state.phase !== 'c2') throw new Error('burn2 did not circularize');
          record.checks.push({ check: 'burn1_wait_apoapsis_burn2', status: 'pass' });
          record.actionsVerified.push('burn1', 'burn2');
          record.actionEvidence = {
            burn1: { status: 'pass', phaseBefore: reset.state.phase, phaseAfter: burn1.state.phase },
            burn2: { status: 'pass', waitedFor: 'atApoapsis', phaseAfter: burn2.state.phase },
          };
        }

        if (id === 'M9') {
          const chaosConfigured = await host.configure(host.revision, {
            ...params, config: 'chaos', seed: 7,
          });
          const chaosFinal = await host.run(chaosConfigured.revision, { timeoutMs: 30000 });
          const chaosMeasured = await host.getMeasurements(chaosFinal.runId);
          if (chaosMeasured.values.simulationTimeYears.value !== 0) {
            throw new Error('new chaos seed did not reset integration time');
          }
          if (!chaosMeasured.values.totalEnergy.value) throw new Error('missing chaos energy');
          record.checks.push({
            check: 'chaos_seed_run_measurements', status: 'pass',
            runId: chaosFinal.runId, measurementCount: Object.keys(chaosMeasured.values).length,
          });
        }

        await host.action('select_model', { model: id });
        const dom = frame.contentDocument;
        const canvas = dom.getElementById('mcanvas');
        const readoutRows = dom.querySelectorAll('#mread .mr-row').length;
        if (!canvas || canvas.width <= 0 || canvas.height <= 0 || readoutRows === 0) {
          throw new Error(`model UI not rendered: canvas=${!!canvas}, readouts=${readoutRows}`);
        }
        record.checks.push({
          check: 'canvas_and_readout_dom', status: 'pass',
          canvas: { width: canvas.width, height: canvas.height }, readoutRows,
        });

        let rejected = false;
        try {
          await host.action('select_model', { model: id === 'M9' ? 'M1' : 'M9' });
        } catch (error) {
          rejected = error.code === 'INVALID_ACTION';
        }
        if (!rejected) throw new Error('invalid model action was not rejected');
        record.checks.push({ check: 'invalid_model_action_rejected', status: 'pass' });
        record.status = 'pass';
      } catch (error) {
        record.status = 'fail';
        record.error = { code: error.code || null, message: error.message, stack: String(error.stack || '') };
      } finally {
        host.detach();
      }
      return record;
    }, { id, params: samples[id] });
    results.push(outcome);
    const targetErrors = consoleErrors.filter((entry) => entry.targetId === id);
    if (targetErrors.length && outcome.status === 'pass') {
      outcome.status = 'fail';
      outcome.error = { code: 'BROWSER_CONSOLE_ERROR', message: targetErrors.map((entry) => entry.text).join('\n') };
    }
    console.log(`${id}: ${outcome.status}${outcome.error ? ` — ${outcome.error.message}` : ''}`);
    if (outcome.status !== 'pass') assert.fail(`${id}: ${outcome.error?.message || 'failed'}`);
  }
} catch (error) {
  fatal = { message: error.message, stack: String(error.stack || '') };
  console.error('browser verification failed:', error);
} finally {
  await browser?.close();
}

const report = {
  schemaVersion: 1,
  status: fatal || results.some((item) => item.status !== 'pass') ? 'fail' : 'pass',
  startedAt,
  finishedAt: new Date().toISOString(),
  base,
  browser: { executablePath, headless: true },
  portalId: 'physics.solar-system',
  targetId: 'M1-M9',
  realBrowser: true,
  results,
  consoleErrors,
  pageErrors,
  badResponses,
  fatal,
  scope: 'Actual built single-file iframe via LabHost: select/configure/run/measurements/pause/resume/reset and DOM checks. Does not constitute human visual approval.',
};

if (fatal) report.status = 'fail';
let finalReport = report;
if (mergeExisting && onlyArgIndex >= 0) {
  const previous = JSON.parse(await readFile(reportPath, 'utf8'));
  const replacements = new Map(results.filter((item) => item.status === 'pass').map((item) => [item.targetId, item]));
  finalReport = {
    ...previous,
    ...report,
    startedAt: previous.startedAt,
    targetId: previous.targetId || report.targetId,
    results: (previous.results || []).map((item) => replacements.get(item.targetId) || item),
    consoleErrors: [...(previous.consoleErrors || []), ...consoleErrors],
    pageErrors: [...(previous.pageErrors || []), ...pageErrors],
    badResponses: [...(previous.badResponses || []), ...badResponses],
    fatal: report.fatal || previous.fatal,
    status: report.status === 'pass' && previous.status === 'pass' ? 'pass' : 'fail',
    partialRerun: { ids, startedAt, finishedAt: report.finishedAt, status: report.status },
  };
}
await mkdir(dirname(reportPath), { recursive: true });
await writeFile(reportPath, `${JSON.stringify(finalReport, null, 2)}\n`, 'utf8');
console.log(`report written: ${reportPath} (${finalReport.status})`);
if (finalReport.status !== 'pass') process.exit(1);
