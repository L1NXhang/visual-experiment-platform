#!/usr/bin/env node
/** Browser verification for the legacy cart's semantic actions and measurements. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const report = {
  status: 'running', portalId: 'physics.student-07-acceleration-force-mass', targetId: 'default',
  startedAt: new Date().toISOString(), results: [], pageErrors: errors,
};
const request = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
try {
  await page.goto(`${process.env.LAB_BASE_URL || 'http://127.0.0.1:4174'}/#/experiment/${report.portalId}`,
    { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForFunction(() => window.__vepLabPanel?.host?.ready, null, { timeout: 30000 });
  const frame = page.frames().find(item => item !== page.mainFrame()
    && /student-07-acceleration-force-mass/.test(item.url()));
  assert.ok(frame, 'cart experiment frame missing');
  const call = async (method, ...args) => {
    const result = await page.evaluate(async ({ method, args }) => {
      try { return { ok: true, value: await window.__vepLabPanel.host[method](...args) }; }
      catch (error) { return { ok: false, error: { code: error.code, message: error.message } }; }
    }, { method, args });
    if (!result.ok) throw Object.assign(new Error(result.error.message), result.error);
    return result.value;
  };
  const params = {
    stage: 'force', cartMass: 0.2, hangerMass: 0.05, rampAngle: 0,
    frictionCoefficient: 0.05, tapeResistance: 0.02, n: 5, seed: 20261205,
    readMode: 'seg', measurementMode: 'ideal',
  };
  const configured = await call('configure', 0, params, { requestId: request('cart-config') });
  const revision = configured.revision;
  const run = await call('run', revision, { requestId: request('cart-run') });
  const measurements = await call('getMeasurements', run.runId, { revision, requestId: request('cart-measure') });
  const verified = [];
  for (const [name, waitForTime] of [['reset', false], ['resume', true], ['pause', false], ['step', true], ['measure_next', false]]) {
    const before = await frame.evaluate(() => ({ t: window.__lab.sim.t, selected: window.__lab.tape.sel, playing: window.__lab.sim.playing }));
    const result = await call('action', name, {}, { revision, requestId: request(`cart-${name}`) });
    if (waitForTime) {
      await page.waitForTimeout(500);
      if (name === 'resume') await call('action', 'pause', {}, { revision, requestId: request('cart-pause-auto') });
    }
    const after = await frame.evaluate(() => ({ t: window.__lab.sim.t, selected: window.__lab.tape.sel, playing: window.__lab.sim.playing }));
    if (name === 'reset') assert.equal(after.t, 0);
    if (name === 'measure_next') assert.notEqual(after.selected, before.selected);
    verified.push({ name, status: 'pass', before, after, result });
  }
  report.status = 'pass';
  report.results = [{
    portalId: report.portalId, targetId: 'default', status: 'pass',
    parameterCount: Object.keys(params).length,
    actionsVerified: verified.map(item => item.name),
    measurementsVerified: Object.keys(measurements.values),
    actionChecks: verified, runId: run.runId,
  }];
} catch (error) {
  report.status = 'fail';
  report.error = { message: error.message, code: error.code, stack: error.stack };
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  report.pageErrors = errors;
  const file = path.join(root, 'scripts/lab-results/cart-actions.json');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);
  console.log(report.status, report.error?.message || 'cart actions verified');
  await browser.close();
}
