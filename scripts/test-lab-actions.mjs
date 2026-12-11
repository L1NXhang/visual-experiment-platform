import assert from 'node:assert/strict';
import { LabRuntime } from '../assets/lab-bridge/runtime.js';
import { LabHost } from '../assets/lab-bridge/host.js';
import { validatePayload, MESSAGE_TYPES as T } from '../assets/lab-bridge/protocol.js';

class MemoryWindow {
  constructor(origin = 'https://lab.example') {
    this.origin = origin;
    this.location = { origin };
    this.document = { referrer: origin };
    this.listeners = new Map();
    this.sent = [];
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  postMessage(data) { this.sent.push(structuredClone(data)); console.log('POST', this.location.origin, data.type, data.payload); }
  emit(data, source) {
    for (const fn of [...(this.listeners.get('message') || [])]) {
      fn({ origin: 'https://lab.example', source, data });
    }
  }
}

const parent = new MemoryWindow();
const child = new MemoryWindow();
// Separate the child Window from the parent-held WindowProxy: in a real
// browser, child.postMessage means "send to parent", while the host's
// frame.contentWindow.postMessage means "send to child".
const parentTransport = {};
const childTransport = {
  postMessage(data) { child.emit(data, parentTransport); },
};
parentTransport.postMessage = (data) => parent.emit(data, childTransport);

let resetCalls = 0;
const runtime = new LabRuntime({
  window: child, parentWindow: parentTransport,
  experimentId: 'physics.student-01-projectile-motion', variantId: '',
  validateParams: (params) => params,
  run: () => ({ result: {}, measurements: {} }),
  actions: {
    reset: async () => { resetCalls += 1; return { phase: 'ready', t: 0 }; },
  },
  createRunId: () => 'run-action-test',
});
runtime.attach();
const frame = { contentWindow: childTransport, ownerDocument: { defaultView: parent }, addEventListener() {} };
const host = new LabHost({
  frame,
  parentWindow: parent, expectedOrigin: 'https://lab.example', selfOrigin: 'https://lab.example',
  experimentId: 'physics.student-01-projectile-motion', variantId: '',
  createSessionId: () => 'ses_actions', createRequestId: () => 'req_host',
  onReject: (event) => console.log('HOST_REJECT', JSON.stringify(event)),
});
host.attach();
await host.whenReady({ timeoutMs: 2000 });
const result = await host.action('reset', {}, { requestId: 'req-reset' });
assert.equal(result.name, 'reset');
assert.equal(result.state.phase, 'ready');
assert.equal(resetCalls, 1);
await host.action('reset', {}, { requestId: 'req-reset' });
assert.equal(resetCalls, 1, 'same request must replay without another side effect');
await assert.rejects(host.action('evaluate', { code: 'alert(1)' }, { requestId: 'req-evil' }), (error) => {
  assert.equal(error.code, 'ACTION_NOT_ALLOWED');
  return true;
});
host.detach();
runtime.destroy();

const measurementPayload = (value) => ({
  values: { tape: { value, unit: 'm', status: 'computed', method: 'test', precision: 0.001 } },
  provenance: 'client_simulation', runId: 'run-structured', revision: 1, warnings: [],
});
assert.doesNotThrow(() => validatePayload(T.MEASUREMENTS_RESULT, measurementPayload({
  count: 2, indices: [1, 2], nested: { ok: true },
})));
assert.doesNotThrow(() => validatePayload(T.MEASUREMENTS_RESULT, measurementPayload([0.01, 0.02])));
assert.throws(() => validatePayload(T.MEASUREMENTS_RESULT, measurementPayload(Number.POSITIVE_INFINITY)),
  /有限|finite/);
console.log('lab action tests passed: allowlisted action, result, idempotent replay, rejected unknown action, structured measurements');
