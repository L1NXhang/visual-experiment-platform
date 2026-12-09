import assert from 'node:assert/strict';
import { LabHost } from '../assets/lab-bridge/host.js';
import { createEnvelope, MESSAGE_TYPES as T, PROTOCOL_VERSION } from '../assets/lab-bridge/protocol.js';

class FakeWindow {
  constructor(origin = 'https://lab.example') {
    this.origin = origin;
    this.listeners = new Map();
    this.sent = [];
    this.location = { origin };
  }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  emit(event) { for (const fn of [...(this.listeners.get('message') || [])]) fn(event); }
  postMessage(data, origin) { this.sent.push({ data, origin }); }
}

function setup() {
  const parent = new FakeWindow();
  const child = new FakeWindow();
  const frame = { contentWindow: child, ownerDocument: { defaultView: parent }, addEventListener() {} };
  const host = new LabHost({
    frame, parentWindow: parent, expectedOrigin: 'https://lab.example', selfOrigin: 'https://lab.example',
    experimentId: 'physics.solar-system', variantId: 'M6',
    createSessionId: () => 'ses_test', createRequestId: () => 'req_test',
  });
  host.attach();
  return { parent, child, frame, host };
}

function inbound(host, parent, source, message, origin = 'https://lab.example') {
  parent.emit({ origin, source, data: message });
}

function ready(host, parent, child, sessionId = 'ses_test', requestId = 'req_test') {
  const message = createEnvelope({
    sessionId, requestId, experimentId: 'physics.solar-system', variantId: 'M6',
    type: T.READY, payload: { revision: 0 },
  }, { direction: 'runtime' });
  inbound(host, parent, child, message);
  return message;
}

const experiment = { experimentId: 'physics.solar-system', variantId: 'M6' };

await assert.rejects(async () => {
  const { host } = setup();
  await host.whenReady({ timeoutMs: 1 });
}, /超时/);

{
  const { parent, child, host } = setup();
  ready(host, parent, child);
  assert.equal(host.ready, true);
  assert.equal(host.revision, 0);
  const before = host.getStats().accepted;
  const message = createEnvelope({ sessionId: 'ses_test', requestId: 'req_test', ...experiment, type: T.READY, payload: { revision: 0 } }, { direction: 'runtime' });
  inbound(host, parent, child, message, 'https://evil.example');
  assert.ok(host.getRejectionCount('ORIGIN_MISMATCH') >= 1);
  inbound(host, parent, {}, message);
  assert.ok(host.getRejectionCount('SOURCE_MISMATCH') >= 1);
  assert.equal(host.getStats().accepted, before);
}

{
  const { parent, child, host } = setup();
  ready(host, parent, child);
  const wrongSession = createEnvelope({ sessionId: 'ses_old', requestId: 'req_x', ...experiment, type: T.READY, payload: { revision: 0 } }, { direction: 'runtime' });
  inbound(host, parent, child, wrongSession);
  assert.ok(host.getRejectionCount('SESSION_MISMATCH') >= 1);
  const wrongVersion = { ...wrongSession, protocolVersion: PROTOCOL_VERSION + 1, sessionId: 'ses_test' };
  inbound(host, parent, child, wrongVersion);
  assert.ok(host.getStats().byReason.UNSUPPORTED_VERSION >= 1);
}

{
  const { parent, child, host } = setup();
  ready(host, parent, child);
  const request = 'req_config';
  const promise = host.configure(0, { m1: 1.5 }, { requestId: request });
  const ack = createEnvelope({ sessionId: 'ses_test', requestId: request, ...experiment, type: T.CONFIGURE_ACK, payload: { revision: 1, params: { m1: 1.5 } } }, { direction: 'runtime' });
  inbound(host, parent, child, ack);
  const value = await promise;
  assert.equal(value.revision, 1);
  // Replaying the same request ID/payload returns the original settled value.
  const replay = host.configure(0, { m1: 1.5 }, { requestId: request });
  assert.equal((await replay).revision, 1);
  await assert.rejects(host.configure(0, { m1: 2 }, { requestId: request }), /不同请求/);
}

{
  const { parent, child, host } = setup();
  ready(host, parent, child);
  host.detach();
  const late = createEnvelope({ sessionId: 'ses_test', requestId: 'req_test', ...experiment, type: T.READY, payload: { revision: 9 } }, { direction: 'runtime' });
  inbound(host, parent, child, late);
  assert.equal(host.ready, false);
  assert.equal(host.getStats().attached, false);
}

console.log('lab bridge protocol tests passed: timeout, origin/source, session/version, idempotency/conflict, detach');
