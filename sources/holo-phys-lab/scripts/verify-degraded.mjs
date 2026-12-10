#!/usr/bin/env node
/** Focused portal/degradation probes; merges evidence into holo-stations.json. */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const reportPath = path.join(repoRoot, 'scripts/lab-results/holo-stations.json');
const report = JSON.parse(await readFile(reportPath, 'utf8'));
const spec = process.env.PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = await import(/^[A-Za-z]:[\\/]/.test(spec) ? `file:///${spec.split(path.sep).join('/')}` : spec);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const base = process.env.LAB_BASE_URL || 'http://127.0.0.1:4174';
const evidence = { checkedAt: new Date().toISOString(), portal: [], webglFailure: null };

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const stationId of ['chaos', 'rigid', 'decay']) {
    const nonce = Date.now();
    await page.goto(`${base}/?holo-verify=${nonce}#/experiment/physics.holo-phys-lab?exp=${stationId}&verify=${nonce}`, {
      waitUntil: 'domcontentloaded', timeout: 45000,
    });
    await page.waitForFunction((id) => {
      const frame = document.getElementById('lab-frame');
      return frame?.dataset.exp === id && frame.contentWindow?.__lab?.current?.id === id
        && frame.contentWindow?.__vepHoloLabRuntime;
    }, stationId, { timeout: 60000 });
    await page.waitForFunction(() => window.__vepLabPanel?.host?.ready === true, null, { timeout: 30000 });
    const state = await page.evaluate(() => {
      const frame = document.getElementById('lab-frame');
      const win = frame.contentWindow;
      return {
        station: win.__lab.current.id,
        runtimeVariant: win.__vepHoloLabRuntime.variantId,
        hostVariant: window.__vepLabPanel.host.variantId,
        revision: window.__vepLabPanel.host.revision,
        panelCapability: window.__vepLabPanel.capability?.variantId,
        frameUrl: frame.contentWindow.location.href,
      };
    });
    assert.equal(state.station, stationId);
    assert.equal(state.runtimeVariant, stationId);
    assert.equal(state.hostVariant, stationId);
    assert.equal(state.panelCapability, stationId);
    const configured = await page.evaluate(async () => {
      const panel = window.__vepLabPanel;
      const capability = panel.capability;
      const [key, definition] = Object.entries(capability.parameters)[0];
      let value = definition.default;
      if (definition.enum) value = definition.enum.find((item) => item !== definition.default);
      else if (definition.type === 'boolean') value = !value;
      else if (definition.valueWrapper) value = { value: definition.properties.value.min };
      else value = definition.min;
      try {
        return { ok: true, value: await panel.host.configure(panel.host.revision, { [key]: value }, {
          requestId: `portal-verify-${Date.now()}-${key}`,
        }) };
      } catch (error) {
        return { ok: false, error: { code: error.code, message: error.message } };
      }
    });
    assert.equal(configured.ok, true, JSON.stringify(configured.error));
    evidence.portal.push({ stationId, status: 'pass', ...state, configureRevision: configured.value.revision });
    console.log('PORTAL PASS', stationId);
  }
  assert.deepEqual(errors, []);
  evidence.portalPageErrors = errors;
  await context.close();

  const noGl = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await noGl.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (String(type).includes('webgl')) return null;
      return original.call(this, type, ...args);
    };
  });
  const degraded = await noGl.newPage();
  const bootErrors = [];
  degraded.on('pageerror', (error) => bootErrors.push(error.message));
  await degraded.goto(`${base}/experiments/physics/holo-phys-lab/index.html?nowebgl=${Date.now()}#chaos`, {
    waitUntil: 'domcontentloaded', timeout: 45000,
  });
  await degraded.waitForFunction(() => window.__vepHoloBoot?.ok === false, null, { timeout: 30000 });
  const boot = await degraded.evaluate(() => ({
    ...window.__vepHoloBoot,
    note: document.getElementById('boot-note')?.textContent || '',
    bootClass: document.getElementById('boot-note')?.className || '',
  }));
  assert.match(boot.message, /WebGL2|WebGL/);
  assert.match(boot.note, /WebGL2/);
  evidence.webglFailure = { status: 'pass', ...boot, pageErrors: bootErrors };
  console.log('WEBGL DEGRADED PASS', boot.code);
  await noGl.close();
  report.portalVerification = evidence.portal;
  report.webglDegradation = evidence.webglFailure;
  report.status = 'pass';
} catch (error) {
  evidence.status = 'fail';
  evidence.error = { message: error.message, stack: error.stack };
  report.degradationVerification = evidence;
  report.status = 'fail';
  console.error(error);
  process.exitCode = 1;
} finally {
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await browser.close();
}
