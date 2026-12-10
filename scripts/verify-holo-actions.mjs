#!/usr/bin/env node
/**
 * Focused real-browser verification of every declared holo semanticAction.
 *
 * Actions are sent through LabHost -> postMessage -> LabRuntime, never by
 * calling experiment action functions directly. The raw report can be merged
 * into an existing holo-stations.json with --merge-into <report>.
 *
 * Usage:
 *   node scripts/verify-holo-actions.mjs [--only chaos,orbit] \
 *     [--report scripts/lab-results/holo-action-evidence.json] \
 *     [--merge-into scripts/lab-results/holo-stations.json]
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
const reportPath = path.resolve(root, argValue('--report', 'scripts/lab-results/holo-action-evidence.json'));
const mergePath = argValue('--merge-into') ? path.resolve(root, argValue('--merge-into')) : null;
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
const consoleErrors = [];
page.on('pageerror', (error) => pageErrors.push({ message: error.message, stack: error.stack }));
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 1000));
});

const report = {
  schemaVersion: 1,
  kind: 'holo_declared_semantic_actions_labhost',
  status: 'running',
  startedAt: new Date().toISOString(),
  runNonce,
  base,
  portalId: 'physics.holo-phys-lab',
  realBrowser: true,
  transport: 'LabHost action request -> LabRuntime -> station adapter',
  requestedStationCount: stations.length,
  results: [],
  pageErrors,
  consoleErrors,
};

function wireDefaults(capability) {
  return Object.fromEntries(Object.entries(capability.parameters).map(([key, definition]) => [
    key,
    definition.valueWrapper ? { value: definition.default.value } : definition.default,
  ]));
}

function compactState(state) {
  if (!state || typeof state !== 'object') return null;
  return {
    stationId: state.stationId ?? null,
    preset: state.preset ?? null,
    paused: state.paused ?? null,
    mode: state.mode ?? null,
    time: state.time ?? null,
    actionId: state.actionId ?? null,
  };
}

function errorCopy(error) {
  return {
    code: error?.code || null,
    message: error?.message || String(error),
    details: error?.details || null,
  };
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
      actions: [],
      actionsVerified: [],
      actionFailures: [],
    };
    let hostAttached = false;
    try {
      const capability = JSON.parse(await readFile(path.join(
        root, 'experiments/physics/holo-phys-lab/capabilities', `${station.id}.v1.json`,
      ), 'utf8'));
      const declaredActions = Object.keys(capability.semanticActions || {});
      const defaults = wireDefaults(capability);

      await page.evaluate(() => {
        const old = document.getElementById('verify-frame');
        if (!old) {
          const iframe = document.createElement('iframe');
          iframe.id = 'verify-frame';
          iframe.style.cssText = 'position:fixed;inset:0;width:1280px;height:800px;border:0;z-index:99999;background:#06101a';
          document.body.append(iframe);
        }
      });
      let frame = page.frames().find((item) => item.url().includes(`#${station.id}`));
      if (!frame) frame = page.frames().find((item) => item.url().includes('/holo-phys-lab/index.html'));
      if (!frame) {
        frame = page.frames().find((item) => item.url() === 'about:blank' && item !== page.mainFrame());
      }
      assert.ok(frame, `frame for ${station.id} not found`);
      await frame.goto(`${experimentUrl}?actions=${runNonce}-${station.id}-${Date.now()}#${encodeURIComponent(station.id)}`, {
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
          // Navigation can temporarily destroy the execution context.
        }
        await page.waitForTimeout(250);
      }
      assert.equal(readyState?.station, station.id, `station not ready: ${JSON.stringify(readyState)}`);
      assert.equal(readyState.hasAgent, true, `agent missing: ${JSON.stringify(readyState)}`);
      assert.equal(readyState.runtime, true, `runtime missing: ${JSON.stringify(readyState)}`);

      await page.evaluate((variantId) => {
        window.__verifyHost?.detach?.();
        const iframe = document.getElementById('verify-frame');
        const host = new window.__VerifyLabHost({
          frame: iframe,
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

      const call = async (method, ...args) => page.evaluate(async ({ method, args }) => {
        try {
          return { ok: true, value: await window.__verifyHost[method](...args) };
        } catch (error) {
          return {
            ok: false,
            error: { code: error.code || null, message: error.message, details: error.details || null },
          };
        }
      }, { method, args });

      const ready = await call('whenReady', { timeoutMs: 30000 });
      assert.equal(ready.ok, true, JSON.stringify(ready.error));
      assert.equal(ready.value.variantId, station.id);

      const configured = await call('configure', ready.value.revision, defaults, { timeoutMs: 30000 });
      assert.equal(configured.ok, true, JSON.stringify(configured.error));
      for (const [key, value] of Object.entries(defaults)) {
        assert.deepEqual(configured.value.params[key], value, `configure readback ${key}`);
      }
      record.setupParameterCount = Object.keys(defaults).length;
      record.configuredDefaults = Object.keys(defaults);

      for (const name of declaredActions) {
        const definition = capability.semanticActions[name];
        const startedAction = Date.now();
        const actionRecord = { name, status: 'running' };
        let args = {};
        try {
          // Give stateful custom actions a clean, running experiment. These are
          // setup calls through the same formal protocol, not debug hooks.
          if (name.startsWith('do_')) {
            const resetSetup = await call('action', 'reset', {});
            assert.equal(resetSetup.ok, true, `setup reset: ${JSON.stringify(resetSetup.error)}`);
            const resumeSetup = await call('action', 'resume', {});
            assert.equal(resumeSetup.ok, true, `setup resume: ${JSON.stringify(resumeSetup.error)}`);
          }

          if (name === 'apply_preset') {
            const presets = definition.argsSchema?.presetId?.enum
              || capability.presets.map((item) => item.id);
            assert.ok(presets.length, 'apply_preset has no declared preset values');
            const state = await frame.evaluate((id) => window.__lab.agent.getState(id), station.id);
            args.presetId = presets.find((id) => id !== state.preset) || presets[0];
          }

          const result = await call('action', name, args, { timeoutMs: 30000 });
          assert.equal(result.ok, true, JSON.stringify(result.error));
          assert.equal(result.value.name, name);
          const state = result.value.state;
          assert.equal(state.stationId, station.id);
          if (name === 'apply_preset') assert.equal(state.preset, args.presetId);
          if (name === 'pause') assert.equal(state.paused, true);
          if (name === 'resume') assert.equal(state.paused, false);
          if (name === 'reset') assert.equal(state.time, 0);
          if (name === 'step') assert.ok(state.time > state.previousTime, 'step did not advance time');
          if (name.startsWith('do_')) {
            assert.equal(state.actionId, definition.sourceActionId || name.slice(3));
          }

          actionRecord.status = 'pass';
          actionRecord.args = args;
          actionRecord.sourceActionId = definition.sourceActionId || null;
          actionRecord.state = compactState(state);
          actionRecord.durationMs = Date.now() - startedAction;
          record.actionsVerified.push(name);
        } catch (error) {
          actionRecord.status = 'fail';
          actionRecord.args = args;
          actionRecord.error = errorCopy(error);
          actionRecord.durationMs = Date.now() - startedAction;
          record.actionFailures.push({ name, ...actionRecord.error });
        }
        record.actions.push(actionRecord);
      }

      record.status = record.actionFailures.length === 0 ? 'pass' : 'fail';
      record.durationMs = Date.now() - started;
      const total = declaredActions.length;
      console.log(`${record.status === 'pass' ? 'PASS' : 'FAIL'} ${station.id} `
        + `${record.actionsVerified.length}/${total} actions`
        + `${record.actionFailures.length ? ` :: ${record.actionFailures.map((item) => `${item.name}:${item.code || item.message}`).join('; ')}` : ''}`);
    } catch (error) {
      record.status = 'fail';
      record.error = errorCopy(error);
      record.durationMs = Date.now() - started;
      console.error(`FAIL ${station.id}: ${error.message}`);
    } finally {
      if (hostAttached) {
        await page.evaluate(() => window.__verifyHost?.detach?.()).catch(() => {});
      }
      report.results.push(record);
    }
  }

  report.summary = {
    total: report.results.length,
    passed: report.results.filter((item) => item.status === 'pass').length,
    failed: report.results.filter((item) => item.status !== 'pass').length,
    actionsRequired: report.results.reduce((sum, item) => sum + item.actions.length, 0),
    actionsVerified: report.results.reduce((sum, item) => sum + item.actionsVerified.length, 0),
    actionsFailed: report.results.reduce((sum, item) => sum + item.actionFailures.length, 0),
  };
  report.status = report.summary.failed === 0 ? 'pass' : 'fail';
} catch (error) {
  report.status = 'fail';
  report.fatalError = errorCopy(error);
  console.error('FATAL', error);
} finally {
  report.finishedAt = new Date().toISOString();
  report.pageErrors = pageErrors;
  report.consoleErrors = consoleErrors.slice(0, 100);
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log('REPORT', reportPath, report.status, report.summary || report.fatalError);

  if (mergePath) {
    const baseReport = JSON.parse(await readFile(mergePath, 'utf8'));
    baseReport.results ||= [];
    const byId = new Map(baseReport.results.map((item) => [item.variantId || item.targetId, item]));
    for (const result of report.results) {
      const row = byId.get(result.variantId);
      if (!row) continue;
      row.actions = result.actions;
      row.actionsVerified = result.actionsVerified;
      row.actionFailures = result.actionFailures;
      row.actionRunStatus = result.status;
      row.actionVerification = {
        status: result.status,
        verified: result.actionsVerified.length,
        required: result.actions.length,
        runNonce,
        report: path.relative(root, reportPath).split(path.sep).join('/'),
      };
      row.checks ||= [];
      row.checks = row.checks.filter((check) => (typeof check === 'string' ? check : check.check)
        !== 'declared_semantic_actions_labhost');
      row.checks.push({
        check: 'declared_semantic_actions_labhost',
        status: result.status,
        verified: result.actionsVerified.length,
        required: result.actions.length,
      });
    }
    baseReport.actionVerification = {
      status: report.status,
      runNonce,
      startedAt: report.startedAt,
      finishedAt: report.finishedAt,
      ...(report.summary || {}),
      report: path.relative(root, reportPath).split(path.sep).join('/'),
    };
    if (report.status !== 'pass') baseReport.status = 'fail';
    await writeFile(mergePath, `${JSON.stringify(baseReport, null, 2)}\n`, 'utf8');
    console.log('MERGED', mergePath);
  }

  await browser.close();
  if (report.status !== 'pass') process.exitCode = 1;
}
