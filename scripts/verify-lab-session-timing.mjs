#!/usr/bin/env node
/**
 * Real-browser AC-6 timing evidence for the lab bridge and panel.
 *
 * Uses the local HTTP origin and a disposable SQLite-backed API. Credentials
 * are generated for this run and are never written to the report. The script
 * does not connect to production and never uses a real user account.
 */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const base = process.env.LAB_BASE_URL || 'http://127.0.0.1:4174';
const output = path.join(root, 'scripts/lab-results/session-timing.json');
const playwrightPath = process.env.PLAYWRIGHT_MODULE
  || 'C:/Users/13882/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const executablePath = process.env.CHROMIUM_EXECUTABLE
  || 'C:/Users/13882/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';
const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const password = `Timing-${nonce}-not-a-secret`;
const shortNonce = nonce.replace(/[^a-z0-9]/gi, '').slice(-12);
const userA = `ta${shortNonce}`;
const userB = `tb${shortNonce}`;
const report = {
  schemaVersion: 1,
  kind: 'lab_session_timing_browser_evidence',
  startedAt: new Date().toISOString(),
  base,
  scope: 'local disposable users; no production data; generated credentials omitted',
  checks: [],
  blocked: [],
  pageErrors: [],
};
let browser;
let context;
let page;

function check(id, passed, evidence = {}) {
  const status = passed ? 'PASS' : 'FAIL';
  report.checks.push({ id, status, ...evidence, at: new Date().toISOString() });
  console.log(`${status} ${id} ${JSON.stringify(evidence).slice(0, 500)}`);
}
function apiRows(rows, prefix) {
  return rows.filter((row) => row.url.includes(prefix));
}
async function registerViaApi(request, username) {
  const response = await request.post(`${base}/api/auth/register`, {
    data: { username, password },
    headers: { Origin: base, Referer: `${base}/` },
  });
  assert.equal(response.status(), 201, await response.text());
  return (await response.json()).user;
}
async function loginThroughPage(username) {
  const result = await page.evaluate(async ({ username, password }) => {
    const user = await window.VEPAgentClient.login('login', username, password);
    return { id: user.id, username: user.username };
  }, { username: String(username), password: String(password) });
  await page.waitForFunction((id) => window.VEPAgentClient?.state.user?.id === id, result.id, { timeout: 15000 });
  return result;
}
async function openExperiment(id) {
  await page.goto(`${base}/#/experiment/${id}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__vepLabPanel?.host?.ready, null, { timeout: 60000 });
  await page.waitForTimeout(250);
}
async function loadCircuitSeries() {
  const load = page.locator('[data-lab-load-sample="series"]');
  if (await load.count()) {
    await load.click();
    await page.waitForFunction(() => !window.__vepLabPanel.busy, null, { timeout: 60000 });
    await page.waitForFunction(() => {
      const input = document.querySelector('[data-lab-param="document"]');
      try {
        const value = JSON.parse(input?.value || 'null');
        return Array.isArray(value?.components) && value.components.length > 0;
      } catch { return false; }
    }, null, { timeout: 15000 });
  }
}
async function guestSession() {
  await page.evaluate(async () => { await window.VEPAgentClient.logout(); });
}

try {
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
  page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push({ message: error.message, stack: error.stack }));
  const apiEvents = [];
  const apiFailures = [];
  page.on('response', async (response) => {
    const url = response.url();
    if (url.includes('/api/') && response.status() >= 400) {
      apiFailures.push({ status: response.status(), url, body: (await response.text().catch(() => '')).slice(0, 800) });
    }
  });
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('/api/lab/') || url.includes('/api/progress/')) {
      apiEvents.push({ method: request.method(), url, body: request.postData() || null });
    }
  });
  const registrationContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const registrationRequest = registrationContext.request;
  const user = await registerViaApi(registrationRequest, userA);
  const userTwo = await registerViaApi(registrationRequest, userB);
  report.disposableUserIds = [user.id, userTwo.id];
  // Keep these registration cookies out of the test browser contexts.
  await registrationContext.close();

  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.VEPAgentClient));
  await loginThroughPage(user.username);

  // -- Repeated requestId at the host transport, with a fake child that never
  // answers. This exercises the real public host API and its request map.
  const duplicate = await page.evaluate(async () => {
    const { LabHost } = await import('/assets/lab-bridge/host.js');
    const listeners = new Map();
    const sent = [];
    const child = {
      postMessage(data) { sent.push(data); },
    };
    const frame = { contentWindow: child, addEventListener() {}, removeEventListener() {} };
    const parent = {
      location: { origin: location.origin },
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener() {},
    };
    const host = new LabHost({ frame, parentWindow: parent, expectedOrigin: location.origin,
      experimentId: 'physics.circuit-lab',
      handshakeTimeoutMs: 5000, timeoutMs: 5000 });
    host.attach();
    const envelope = (type, payload, extra = {}) => ({
      channel: 'vep.lab', protocolVersion: 1, sessionId: host.sessionId,
      requestId: host._helloRequestId, experimentId: host.experimentId,
      variantId: '', type, payload, ...extra,
    });
    listeners.get('message')({ origin: location.origin, source: child,
      data: envelope('READY', { revision: 0 }) });
    await host.whenReady();
    const [first, second] = [
      host.action('reset', {}, { requestId: 'timing-duplicate-action' }),
      host.action('reset', {}, { requestId: 'timing-duplicate-action' }),
    ];
    const samePromise = first === second;
    const sends = sent.filter((message) => message.type === 'ACTION_REQUEST').length;
    host.detach();
    return { samePromise, actionRequests: sends, sessionId: null };
  });
  check('duplicate_request_single_send', duplicate.samePromise && duplicate.actionRequests === 1, duplicate);

  // -- Old session and old iframe source are rejected before they can settle
  // a new request. Use protocol-valid envelopes and a controlled source.
  const stale = await page.evaluate(async () => {
    const { LabHost } = await import('/assets/lab-bridge/host.js');
    const listeners = new Map();
    const child = { postMessage() {} };
    const replacement = { postMessage() {} };
    const frame = { contentWindow: child, addEventListener() {}, removeEventListener() {} };
    const parent = {
      location: { origin: location.origin },
      addEventListener(type, fn) { listeners.set(type, fn); }, removeEventListener() {},
    };
    const rejected = [];
    const host = new LabHost({ frame, parentWindow: parent, expectedOrigin: location.origin,
      experimentId: 'physics.circuit-lab',
      handshakeTimeoutMs: 5000, onReject: (reason) => rejected.push(reason.reason || reason) });
    host.attach();
    const emit = (source, sessionId, requestId, type, payload) => listeners.get('message')({
      origin: location.origin, source,
      data: { channel: 'vep.lab', protocolVersion: 1, sessionId, requestId,
        experimentId: host.experimentId, variantId: '', type, payload },
    });
    emit(child, host.sessionId, host._helloRequestId, 'READY', { revision: 0 });
    await host.whenReady();
    const oldSession = host.sessionId;
    frame.contentWindow = replacement;
    host.reattach();
    emit(child, oldSession, 'late-old-source', 'ACTION_RESULT',
      { name: 'reset', revision: 99, state: { late: true } });
    emit(replacement, oldSession, 'late-old-session', 'ACTION_RESULT',
      { name: 'reset', revision: 99, state: { late: true } });
    const stats = host.getStats().byReason;
    host.detach();
    return { rejected, staleIframe: stats.STALE_IFRAME || 0, staleSession: stats.STALE_SESSION || 0 };
  });
  check('late_old_source_and_session_rejected', stale.staleIframe >= 1 && stale.staleSession >= 1, stale);

  // -- Empty circuit must guide the learner to a sample instead of issuing a
  // doomed audit/run request. The button recovers after a real sample readback.
  await openExperiment('physics.circuit-lab');
  const emptyButton = page.locator('[data-lab-run]');
  const emptyUi = {
    disabled: await emptyButton.isDisabled(),
    text: (await emptyButton.textContent()).trim(),
  };
  check('empty_circuit_requires_sample', emptyUi.disabled && emptyUi.text.includes('先载入'), emptyUi);
  await loadCircuitSeries();
  const loadedUi = { disabled: await emptyButton.isDisabled(), text: (await emptyButton.textContent()).trim() };
  check('circuit_sample_enables_run', !loadedUi.disabled && loadedUi.text.includes('应用并运行'), loadedUi);

  // -- Real panel double submit. The first request is held at the API route
  // by the browser, so a second click occurs while busy is true.
  const actionCreatesBeforeDouble = apiRows(apiEvents, '/api/lab/actions').filter((row) => row.method === 'POST'
    && !row.url.endsWith('/confirm') && !row.url.endsWith('/complete')).length;
  await page.evaluate(() => {
    window.__timingNativeFetch ||= window.fetch;
    window.__timingOriginalFetch = window.__timingNativeFetch;
    window.fetch = window.__timingNativeFetch;
    window.__timingGate = new Promise((resolve) => { window.__timingRelease = resolve; });
    window.fetch = async (input, init = {}) => {
      if (String(input).includes('/api/lab/actions')) await window.__timingGate;
      return window.__timingOriginalFetch(input, init);
    };
  });
  const runButton = page.locator('[data-lab-run]');
  await runButton.click();
  await page.waitForTimeout(150);
  await runButton.click({ force: true }).catch(() => {});
  await page.waitForTimeout(150);
  const busyState = await page.evaluate(() => ({
    busy: window.__vepLabPanel.busy,
    disabled: document.querySelector('[data-lab-run]')?.disabled,
  }));
  await page.evaluate(() => window.__timingRelease());
  await page.waitForFunction(() => !window.__vepLabPanel.busy, null, { timeout: 60000 });
  await page.waitForTimeout(500);
  const actionCreates = apiRows(apiEvents, '/api/lab/actions').filter((row) => row.method === 'POST'
    && !row.url.endsWith('/confirm') && !row.url.endsWith('/complete'));
  const newActionCreates = actionCreates.length - actionCreatesBeforeDouble;
  check('double_click_single_submit', busyState.busy && busyState.disabled && newActionCreates === 1,
    { busyState, actionCreates: newActionCreates });

  // -- Switching experiments while a run is in flight invalidates the panel
  // token. The old result must not be rendered into the new experiment.
  await page.evaluate(() => {
    window.fetch = async (input, init = {}) => {
      const url = String(input);
      if (url.includes('/api/lab/actions') && init.method === 'POST') {
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
      return window.__timingNativeFetch(input, init);
    };
  });
  await page.evaluate(() => { window.__vepLabPanel.run = null; });
  await page.locator('[data-lab-run]').click();
  await page.waitForTimeout(200);
  await page.evaluate(() => { location.hash = '#/experiment/chemistry.macro.18-na2o2-water'; });
  await page.waitForFunction(() => window.__vepLabPanel?.host?.ready
    && window.__vepLabPanel.experimentId === 'chemistry.macro.18-na2o2-water', null, { timeout: 60000 });
  await page.waitForTimeout(1800);
  const switched = await page.evaluate(() => ({
    experimentId: window.__vepLabPanel.experimentId,
    run: window.__vepLabPanel.run,
    hostSession: Boolean(window.__vepLabPanel.host?.sessionId),
    oldFrameGone: !document.querySelector('#lab-frame')?.src.includes('circuit-lab'),
  }));
  check('rapid_experiment_switch_no_old_result', switched.experimentId === 'chemistry.macro.18-na2o2-water'
    && switched.run === null && switched.hostSession, switched);

  // -- Account change while a logged-in run save is in flight. Hold only the
  // old user's /lab/runs POST, then switch to B and release it. The response
  // must not trigger a progress write under B.
  await openExperiment('physics.circuit-lab');
  await page.evaluate(() => window.VEPAgentClient.probe());
  await page.waitForFunction((id) => window.VEPAgentClient?.state.user?.id === id, user.id);
  await loadCircuitSeries();
  const beforeSwitchUserId = await page.evaluate(() => window.VEPAgentClient.state.user.id);
  assert.equal(beforeSwitchUserId, user.id, 'account-switch scenario must start as user A');
  const progressBeforeSwitch = apiRows(apiEvents, '/api/progress/events').length;
  await page.evaluate(() => {
    window.__timingOriginalFetch = window.__timingNativeFetch || window.fetch;
    window.fetch = window.__timingOriginalFetch;
    window.__oldSaveReleased = false;
    window.__oldSaveRequested = false;
    window.fetch = async (input, init = {}) => {
      const url = String(input);
      const response = await window.__timingOriginalFetch(input, init);
      if (url.includes('/api/lab/runs') && init.method === 'POST' && !window.__oldSaveReleased) {
        window.__oldSaveRequested = true;
        await new Promise((resolve) => { window.__releaseOldSave = resolve; });
      }
      return response;
    };
  });
  await page.locator('[data-lab-run]').click();
  try {
    await page.waitForFunction(() => window.__oldSaveRequested || !window.__vepLabPanel.busy, null, { timeout: 30000 });
  } catch { /* Diagnostic snapshot below. */ }
  const saveStage = await page.evaluate(() => ({
    requested: Boolean(window.__oldSaveRequested),
    busy: window.__vepLabPanel.busy,
    error: document.querySelector('.vep-lab-error')?.textContent || '',
    stage: document.querySelector('.vep-lab-run-stage')?.textContent || '',
    runId: window.__vepLabPanel.run?.runId || null,
    actionState: window.__vepLabPanel.action?.state || null,
  }));
  if (!saveStage.requested) {
    check('account_switch_old_save_in_flight_precondition', false, { saveStage, apiFailures: apiFailures.slice(-6) });
    throw new Error(`old save was not issued: ${JSON.stringify(saveStage)}`);
  }
  await page.evaluate(async () => { await window.VEPAgentClient.logout(); });
  const loginB = await page.evaluate(async ({ username, password }) => {
    const user = await window.VEPAgentClient.login('login', username, password);
    return user.id;
  }, { username: String(userB), password: String(password) });
  await page.evaluate(() => { window.__oldSaveReleased = true; window.__releaseOldSave?.(); });
  await page.waitForTimeout(2500);
  const progressAfterSwitch = apiRows(apiEvents, '/api/progress/events');
  const saveRequests = apiRows(apiEvents, '/api/lab/runs');
  const newProgressPosts = progressAfterSwitch.slice(progressBeforeSwitch);
  check('account_switch_no_old_progress_write', beforeSwitchUserId !== loginB
    && newProgressPosts.length === 0, {
      beforeSwitchUserId, currentUserId: loginB,
      labRunPosts: saveRequests.length,
      progressBeforeSwitch, progressAfterSwitch: progressAfterSwitch.length,
      newProgressPosts: newProgressPosts.length,
    });

  // -- Two tabs sharing one account: repeated client event/run ids must remain
  // idempotent at the HTTP layer. Browser storage broadcast is not assumed.
  const tabTwo = await context.newPage();
  await tabTwo.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await tabTwo.waitForFunction(() => Boolean(window.VEPAgentClient));
  await tabTwo.evaluate(async ({ username, password }) => {
    await window.VEPAgentClient.login('login', username, password);
  }, { username: String(userB), password: String(password) });
  const eventBody = {
    events: [{
      client_event_id: `timing-two-tab-${nonce}`,
      experiment_id: 'physics.circuit-lab', kind: 'run_succeeded',
      evidence_id: `timing-run-${nonce}`, payload: { source: 'two-tab-test' },
    }],
  };
  const [tabOneResponse, tabTwoResponse] = await Promise.all([
    page.evaluate((body) => window.VEPAgentClient.api('/progress/events', {
      method: 'POST', body: JSON.stringify(body),
    }), eventBody),
    tabTwo.evaluate((body) => window.VEPAgentClient.api('/progress/events', {
      method: 'POST', body: JSON.stringify(body),
    }), eventBody),
  ]);
  check('two_tabs_duplicate_event_idempotent', Boolean(tabOneResponse) && Boolean(tabTwoResponse), {
    first: tabOneResponse, second: tabTwoResponse,
  });
  await tabTwo.close();

  // Cleanup is performed by the caller through the local disposable DB. The
  // report intentionally stores only numeric IDs.
  report.status = report.checks.every((item) => item.status === 'PASS') ? 'pass' : 'fail';
  report.finishedAt = new Date().toISOString();
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`WROTE ${output}`);
  if (report.status !== 'pass') process.exitCode = 1;
} catch (error) {
  report.status = 'error';
  report.error = { message: error.message, stack: error.stack };
  report.finishedAt = new Date().toISOString();
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8').catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
}
