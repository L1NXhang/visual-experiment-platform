/**
 * Parent-page host for the VEP experiment bridge v1.
 *
 * Security model: one host instance is bound to one exact iframe WindowProxy,
 * one exact HTTP(S) origin, one experiment/variant pair and one random session.
 * This is not a generic postMessage RPC transport.
 */

import {
  CHANNEL,
  ERROR_CODES,
  MESSAGE_TYPES as T,
  REJECTION_REASONS,
  ProtocolError,
  assertIdentifier,
  assertJsonValue,
  assertRevision,
  assertSameOrigin,
  assertTimeout,
  cloneJson,
  createRequestId,
  createSessionId,
  createEnvelope,
  normalizeError,
  normalizeExactOrigin,
  parseEnvelope,
  stableStringify,
} from './protocol.js';

const DEFAULT_REQUEST_TIMEOUT_MS = 10000;
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 10000;
const MAX_REQUEST_HISTORY = 500;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  // The host stores handshake promises; prevent an unobserved timeout from
  // becoming an unhandled rejection before UI code calls whenReady().
  promise.catch(() => {});
  return { promise, resolve, reject };
}

function methodForType(type) {
  switch (type) {
    case T.CONFIGURE_ACK: return 'configure';
    case T.ACTION_RESULT: return 'action';
    case T.RUN_ACCEPTED:
    case T.RESULT: return 'run';
    case T.MEASUREMENTS_RESULT: return 'measurements';
    case T.CANCEL_ACK: return 'cancel';
    case T.CANCELLED:
    case T.TIMEOUT: return 'run';
    case T.ERROR: return 'error';
    default: return null;
  }
}

function emptyRejections() {
  return Object.fromEntries(Object.values(REJECTION_REASONS).map((reason) => [reason, 0]));
}

export class LabHost {
  /**
   * @param {object} options
   * @param {HTMLIFrameElement|{contentWindow: Window}} options.frame
   * @param {Window} [options.parentWindow] Window that receives message events.
   * @param {Window} [options.transport] Exact child Window used for postMessage.
   * @param {string} options.experimentId
   * @param {string} options.variantId
   * @param {string} [options.expectedOrigin] Defaults to parentWindow.location.origin.
   * @param {number} [options.timeoutMs=10000]
   * @param {number} [options.handshakeTimeoutMs=10000]
   * @param {number} [options.acceptTimeoutMs] RUN_ACCEPTED timeout; defaults to timeoutMs.
   * @param {number} [options.runTimeoutMs] Terminal RUN timeout after acceptance; defaults to timeoutMs.
   * @param {object} [options.timers] Injectable setTimeout/clearTimeout implementation.
   * @param {(event: object) => void} [options.onEvent]
   * @param {(event: object) => void} [options.onReject] Alias: onSecurityEvent.
   * @param {(event: object) => void} [options.onSecurityEvent]
   * @param {() => string} [options.createSessionId]
   * @param {() => string} [options.createRequestId]
   * @param {number} [options.maxRequestHistory=500]
   */
  constructor(options) {
    if (!options || !options.frame) throw new TypeError('LabHost requires options.frame');
    this.frame = options.frame;
    this.experimentId = assertIdentifier(options.experimentId, 'experimentId');
    this.variantId = assertIdentifier(options.variantId ?? '', 'variantId', { allowEmpty: true });

    const inferredParent = options.parentWindow
      ?? this.frame.ownerDocument?.defaultView
      ?? globalThis.window;
    if (!inferredParent || typeof inferredParent.addEventListener !== 'function') {
      throw new TypeError('LabHost requires a parentWindow with addEventListener');
    }
    this.parentWindow = inferredParent;
    this.transport = options.transport ?? this.frame.contentWindow;
    if (!this.transport || typeof this.transport.postMessage !== 'function') {
      throw new TypeError('LabHost requires frame.contentWindow.postMessage');
    }

    const fallbackOrigin = this.parentWindow.location?.origin ?? globalThis.location?.origin;
    this.expectedOrigin = assertSameOrigin(
      normalizeExactOrigin(options.expectedOrigin, fallbackOrigin),
      normalizeExactOrigin(options.selfOrigin, fallbackOrigin),
    );

    this.timeoutMs = assertTimeout(options.timeoutMs, 'timeoutMs', DEFAULT_REQUEST_TIMEOUT_MS);
    this.handshakeTimeoutMs = assertTimeout(
      options.handshakeTimeoutMs,
      'handshakeTimeoutMs',
      DEFAULT_HANDSHAKE_TIMEOUT_MS,
    );
    this.acceptTimeoutMs = options.acceptTimeoutMs === undefined
      ? this.timeoutMs
      : assertTimeout(options.acceptTimeoutMs, 'acceptTimeoutMs', this.timeoutMs);
    this.runTimeoutMs = options.runTimeoutMs === undefined
      ? this.timeoutMs
      : assertTimeout(options.runTimeoutMs, 'runTimeoutMs', this.timeoutMs);
    this.timers = options.timers ?? globalThis;
    this.maxRequestHistory = options.maxRequestHistory ?? MAX_REQUEST_HISTORY;
    if (!Number.isSafeInteger(this.maxRequestHistory) || this.maxRequestHistory < 1) {
      throw new TypeError('maxRequestHistory must be a positive safe integer');
    }

    this.onEvent = options.onEvent;
    this.onReject = options.onReject ?? options.onSecurityEvent;
    this._createSessionId = options.createSessionId ?? createSessionId;
    this._createRequestId = options.createRequestId ?? createRequestId;

    this._attached = false;
    this._generation = 0;
    this._contentWindow = this.transport;
    this._sessionId = null;
    this._helloRequestId = null;
    this._ready = false;
    this._readyRevision = null;
    this._readyDeferred = null;
    this._readyTimer = null;

    this._pending = new Map();
    this._requests = new Map();
    this._runs = new Map();
    this._activeRun = null;
    this._oldSources = new WeakSet();
    this._knownOldSources = [];
    this._oldSessions = new Set();

    this._stats = {
      received: 0,
      accepted: 0,
      rejected: 0,
      sent: 0,
      byReason: emptyRejections(),
    };

    this._onMessage = (event) => this._receive(event);
    this._onFrameLoad = () => {
      if (!this._attached) return;
      // Do not strand a runtime that already completed HELLO/READY when the
      // ordinary iframe load event arrives afterwards.  Actual WindowProxy
      // replacement and late bootstrap READY still establish a fresh session.
      if (this._ready && this.frame.contentWindow === this._contentWindow) return;
      this.reattach({ reason: 'frame_load' });
    };
  }

  get sessionId() {
    return this._sessionId;
  }

  get ready() {
    return this._ready;
  }

  get revision() {
    return this._readyRevision;
  }

  get activeRunId() {
    return this._activeRun?.runId ?? null;
  }

  getStats() {
    return {
      ...this._stats,
      byReason: { ...this._stats.byReason },
      pendingRequests: this._pending.size,
      attached: this._attached,
      ready: this._ready,
      sessionId: this._sessionId,
    };
  }

  getRejectionCount(reason) {
    return this._stats.byReason[reason] ?? 0;
  }

  attach() {
    if (this._attached) return this;
    this._attached = true;
    this._generation += 1;
    this.parentWindow.addEventListener('message', this._onMessage);
    if (typeof this.frame.addEventListener === 'function') {
      this.frame.addEventListener('load', this._onFrameLoad);
    }
    this._beginSession({ reason: 'attach' });
    return this;
  }

  /** Explicitly invalidate the current session and bind a new HELLO. */
  reattach() {
    if (!this._attached) {
      this.attach();
      return this;
    }
    if (this._contentWindow && this._contentWindow !== this.frame.contentWindow) {
      this._rememberOldSource(this._contentWindow);
      this._contentWindow = this.frame.contentWindow;
      this.transport = this._contentWindow;
    }
    this._beginSession({ reason: 'reattach' });
    return this;
  }

  whenReady(options = {}) {
    if (!this._attached) {
      return Promise.reject(new ProtocolError(ERROR_CODES.DETACHED, 'LabHost 尚未 attach'));
    }
    if (this._ready) {
      return Promise.resolve({
        sessionId: this._sessionId,
        revision: this._readyRevision,
        experimentId: this.experimentId,
        variantId: this.variantId,
      });
    }
    if (options.timeoutMs === undefined) return this._readyDeferred.promise;

    const timeoutMs = assertTimeout(options.timeoutMs, 'timeoutMs', this.handshakeTimeoutMs);
    return new Promise((resolve, reject) => {
      const generation = this._generation;
      const timer = this.timers.setTimeout(() => {
        if (generation !== this._generation || this._ready) return;
        reject(new ProtocolError(ERROR_CODES.TIMEOUT, '等待实验 READY 超时', {
          retryable: true,
        }));
      }, timeoutMs);
      this._readyDeferred.promise.then(
        (value) => {
          this.timers.clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          this.timers.clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  configure(expectedRevision, params, options = {}) {
    const requestId = options.requestId ?? this._safeRequestId();
    const fingerprint = this._fingerprint({ expectedRevision, params });
    const duplicate = this._duplicateRequest(requestId, 'configure', fingerprint);
    if (duplicate) return duplicate.promise;

    const record = this._createRequestRecord({
      requestId,
      kind: 'configure',
      fingerprint,
      timeoutMs: options.timeoutMs ?? this.timeoutMs,
      expectedRevision,
    });

    try {
      assertRevision(expectedRevision, 'expectedRevision');
      assertJsonValue(params, 'params');
      if (!params || typeof params !== 'object' || Array.isArray(params)) {
        throw new ProtocolError(ERROR_CODES.INVALID_REQUEST, 'params 必须是普通对象', {
          field: 'params',
        });
      }
      this._requireReady();
      this._send(T.CONFIGURE_REQUEST, requestId, { expectedRevision, params });
      this._armTimeout(record, record.timeoutMs, ERROR_CODES.TIMEOUT);
    } catch (error) {
      this._failRequest(record, normalizeError(error), { removePending: true });
    }
    return record.promise;
  }

  /** Execute one adapter-declared semantic action (reset/pause/step/...). */
  action(name, args = {}, options = {}) {
    if (typeof name !== 'string' || !/^[a-z][A-Za-z0-9_.-]{0,63}$/.test(name)) {
      return Promise.reject(new ProtocolError(ERROR_CODES.INVALID_ACTION, 'action name 无效'));
    }
    const requestId = options.requestId ?? this._safeRequestId();
    const payload = { name, args, revision: options.revision ?? this._readyRevision };
    const fingerprint = this._fingerprint(payload);
    const duplicate = this._duplicateRequest(requestId, 'action', fingerprint);
    if (duplicate) return duplicate.promise;
    const record = this._createRequestRecord({
      requestId, kind: 'action', fingerprint,
      timeoutMs: options.timeoutMs ?? this.timeoutMs,
    });
    try {
      assertJsonValue(args, 'args');
      if (!args || typeof args !== 'object' || Array.isArray(args)) {
        throw new ProtocolError(ERROR_CODES.INVALID_REQUEST, 'action args 必须是对象');
      }
      assertRevision(payload.revision, 'revision');
      this._requireReady();
      this._send(T.ACTION_REQUEST, requestId, payload);
      this._armTimeout(record, record.timeoutMs, ERROR_CODES.TIMEOUT);
    } catch (error) {
      this._failRequest(record, normalizeError(error), { removePending: true });
    }
    return record.promise;
  }

  /**
   * Resolves with the final RESULT payload: {runId, revision, result, warnings}.
   * RUN_ACCEPTED is emitted through onEvent and updates activeRunId before then.
   */
  run(revision, options = {}) {
    const requestId = options.requestId ?? this._safeRequestId();
    const fingerprint = this._fingerprint({ revision });
    const duplicate = this._duplicateRequest(requestId, 'run', fingerprint);
    if (duplicate) return duplicate.promise;

    const record = this._createRequestRecord({
      requestId,
      kind: 'run',
      fingerprint,
      timeoutMs: options.timeoutMs ?? this.acceptTimeoutMs,
      revision,
      runId: null,
      accepted: false,
      terminal: false,
    });

    try {
      assertRevision(revision, 'revision');
      this._requireReady();
      if (this._hasActiveRun()) {
        throw new ProtocolError(ERROR_CODES.RUN_ACTIVE, '当前会话已有活动或结果未知的运行', {
          retryable: false,
        });
      }
      this._activeRun = record;
      this._send(T.RUN_REQUEST, requestId, { revision });
      // A synchronous fake/local transport may already have accepted and
      // installed the longer runTimeoutMs timer.
      if (!record.accepted) this._armTimeout(record, record.timeoutMs, ERROR_CODES.TIMEOUT);
    } catch (error) {
      if (this._activeRun === record) this._activeRun = null;
      this._failRequest(record, normalizeError(error), { removePending: true });
    }
    return record.promise;
  }

  getMeasurements(runId, options = {}) {
    const requestId = options.requestId ?? this._safeRequestId();
    const fingerprint = this._fingerprint({ runId, revision: options.revision ?? null });
    const duplicate = this._duplicateRequest(requestId, 'measurements', fingerprint);
    if (duplicate) return duplicate.promise;

    const record = this._createRequestRecord({
      requestId,
      kind: 'measurements',
      fingerprint,
      timeoutMs: options.timeoutMs ?? this.timeoutMs,
      runId,
      revision: options.revision,
    });

    try {
      assertIdentifier(runId, 'runId');
      if (options.revision !== undefined) assertRevision(options.revision, 'revision');
      this._requireReady();
      const knownRun = this._runs.get(runId);
      if (knownRun && options.revision !== undefined && knownRun.revision !== options.revision) {
        throw new ProtocolError(ERROR_CODES.REVISION_MISMATCH, 'runId 与 revision 不匹配', {
          field: 'revision',
        });
      }
      this._send(T.MEASUREMENTS_REQUEST, requestId, { runId });
      this._armTimeout(record, record.timeoutMs, ERROR_CODES.TIMEOUT);
    } catch (error) {
      this._failRequest(record, normalizeError(error), { removePending: true });
    }
    return record.promise;
  }

  /** Resolves with CANCEL_ACK payload. The corresponding run promise rejects CANCELLED. */
  cancel(runId, options = {}) {
    const requestId = options.requestId ?? this._safeRequestId();
    const fingerprint = this._fingerprint({ runId });
    const duplicate = this._duplicateRequest(requestId, 'cancel', fingerprint);
    if (duplicate) return duplicate.promise;

    const record = this._createRequestRecord({
      requestId,
      kind: 'cancel',
      fingerprint,
      timeoutMs: options.timeoutMs ?? this.timeoutMs,
      runId,
    });

    try {
      assertIdentifier(runId, 'runId');
      this._requireReady();
      this._send(T.CANCEL, requestId, { runId });
      this._armTimeout(record, record.timeoutMs, ERROR_CODES.TIMEOUT);
    } catch (error) {
      this._failRequest(record, normalizeError(error), { removePending: true });
    }
    return record.promise;
  }

  /** Best-effort cancellation, then permanently invalidate this host session. */
  detach(options = {}) {
    if (!this._attached && options.removeListeners !== false) return;
    const runId = this._activeRun?.runId;
    if (runId && this._ready && options.cancel !== false) {
      try {
        this._send(T.CANCEL, this._safeRequestId(), { runId }, { control: true });
      } catch {
        // Detach still succeeds if the child is already gone.
      }
    }

    this._attached = false;
    this._generation += 1;
    this._ready = false;
    this._readyRevision = null;
    if (this._readyTimer) this.timers.clearTimeout(this._readyTimer);
    this._readyTimer = null;

    const error = new ProtocolError(ERROR_CODES.DETACHED, '实验桥已 detach', {
      retryable: false,
    });
    for (const record of [...this._pending.values()]) {
      this._settleFailure(record, error);
    }
    for (const record of this._requests.values()) {
      if (!record.settled) this._settleFailure(record, error);
    }
    this._pending.clear();
    this._requests.clear();
    this._runs.clear();
    this._activeRun = null;
    this._sessionId = null;
    this._helloRequestId = null;
    this._readyDeferred = null;

    this.parentWindow.removeEventListener('message', this._onMessage);
    if (typeof this.frame.removeEventListener === 'function') {
      this.frame.removeEventListener('load', this._onFrameLoad);
    }
  }

  destroy(options = {}) {
    this.detach(options);
  }

  // ---------------------------------------------------------------------
  // Session and request bookkeeping
  // ---------------------------------------------------------------------

  _safeRequestId() {
    const id = this._createRequestId();
    assertIdentifier(id, 'requestId');
    return id;
  }

  _fingerprint(value) {
    try {
      return stableStringify(value);
    } catch {
      // Validation below produces the structured rejection. A null fingerprint
      // only affects replay of invalid requests, never valid command identity.
      return null;
    }
  }

  _beginSession({ reason }) {
    const previousSession = this._sessionId;
    if (previousSession) this._oldSessions.add(previousSession);

    const error = new ProtocolError(ERROR_CODES.SESSION_MISMATCH, '实验会话已切换', {
      retryable: true,
    });
    for (const record of this._pending.values()) this._settleFailure(record, error);
    for (const record of this._requests.values()) {
      if (!record.settled) this._settleFailure(record, error);
    }
    this._pending.clear();
    this._requests.clear();
    this._runs.clear();
    this._activeRun = null;
    if (this._readyTimer) this.timers.clearTimeout(this._readyTimer);

    this._generation += 1;
    this._sessionId = this._createSessionId();
    this._helloRequestId = this._safeRequestId();
    this._ready = false;
    this._readyRevision = null;
    this._readyDeferred = deferred();
    this._readyTimer = this.timers.setTimeout(() => {
      if (this._ready) return;
      this._readyDeferred.reject(new ProtocolError(ERROR_CODES.TIMEOUT, '等待实验 READY 超时', {
        retryable: true,
      }));
    }, this.handshakeTimeoutMs);

    try {
      this._send(T.HELLO, this._helloRequestId, {});
    } catch (sendError) {
      this._readyDeferred.reject(normalizeError(sendError, ERROR_CODES.SEND_FAILED));
    }

    this._emit({
      type: 'SESSION_RESET',
      sessionId: this._sessionId,
      reason,
      experimentId: this.experimentId,
      variantId: this.variantId,
    });
  }

  _requireReady() {
    if (!this._attached) {
      throw new ProtocolError(ERROR_CODES.DETACHED, 'LabHost 已 detach');
    }
    if (!this._ready) {
      throw new ProtocolError(ERROR_CODES.NOT_READY, '实验尚未 READY，请等待握手完成', {
        retryable: true,
      });
    }
    const currentWindow = this.frame?.contentWindow;
    if (currentWindow && currentWindow !== this._contentWindow) {
      this._rememberOldSource(this._contentWindow);
      throw new ProtocolError(REJECTION_REASONS.STALE_IFRAME, 'iframe 已被替换', {
        retryable: true,
      });
    }
  }

  _hasActiveRun() {
    return Boolean(this._activeRun && !this._activeRun.terminal);
  }

  _duplicateRequest(requestId, kind, fingerprint) {
    if (typeof requestId !== 'string') return null;
    const existing = this._requests.get(requestId);
    if (!existing) return null;
    if (existing.kind !== kind || existing.fingerprint !== fingerprint) {
      const error = new ProtocolError(
        ERROR_CODES.REQUEST_ID_CONFLICT,
        '同一 requestId 被用于不同请求',
        { field: 'requestId', retryable: false },
      );
      // Do not replace the original Promise/result. Return a distinct rejected
      // promise because replaying the original success would be misleading.
      const rejected = Promise.reject(error);
      rejected.catch(() => {});
      return { promise: rejected };
    }
    return existing;
  }

  _createRequestRecord(fields) {
    const d = deferred();
    const record = {
      ...fields,
      promise: d.promise,
      resolve: d.resolve,
      reject: d.reject,
      settled: false,
      timer: null,
      generation: this._generation,
      sessionId: this._sessionId,
    };
    this._requests.set(record.requestId, record);
    this._pending.set(record.requestId, record);
    this._pruneRequestHistory();
    return record;
  }

  _pruneRequestHistory() {
    if (this._requests.size <= this.maxRequestHistory) return;
    for (const [requestId, record] of this._requests) {
      if (record.settled && !this._pending.has(requestId)) {
        this._requests.delete(requestId);
        if (this._requests.size <= this.maxRequestHistory) return;
      }
    }
  }

  _armTimeout(record, timeoutMs, code) {
    if (record.settled) return;
    if (record.timer) this.timers.clearTimeout(record.timer);
    record.timeoutCode = code;
    record.timer = this.timers.setTimeout(() => {
      if (record.settled || record.generation !== this._generation) return;
      const error = new ProtocolError(code, code === ERROR_CODES.TIMEOUT
        ? '实验请求超时'
        : '实验请求已结束', {
        retryable: code === ERROR_CODES.TIMEOUT,
        requestId: record.requestId,
      });
      this._pending.delete(record.requestId);
      if (record.kind === 'run') {
        // Keep the active slot reserved after a local timeout: the child may
        // still be running and its final result is now unknown. reattach()
        // explicitly invalidates that uncertain run/session.
        record.timedOut = true;
      }
      this._settleFailure(record, error);
    }, timeoutMs);
  }

  _clearTimer(record) {
    if (record.timer) this.timers.clearTimeout(record.timer);
    record.timer = null;
  }

  _settleSuccess(record, value) {
    if (!record || record.settled) return;
    record.settled = true;
    record.status = 'succeeded';
    record.value = value;
    this._clearTimer(record);
    this._pending.delete(record.requestId);
    record.resolve(value);
    this._pruneRequestHistory();
  }

  _settleFailure(record, error) {
    if (!record || record.settled) return;
    record.settled = true;
    record.status = 'failed';
    record.error = error;
    this._clearTimer(record);
    this._pending.delete(record.requestId);
    record.reject(error);
    this._pruneRequestHistory();
  }

  _failRequest(record, error, options = {}) {
    if (options.removePending) this._pending.delete(record.requestId);
    if (record.kind === 'run') record.terminal = true;
    this._settleFailure(record, error);
  }

  _rememberOldSource(source) {
    if (!source) return;
    try {
      this._oldSources.add(source);
    } catch {
      this._knownOldSources.push(source);
    }
  }

  _isOldSource(source) {
    if (!source) return false;
    try {
      if (this._oldSources.has(source)) return true;
    } catch {
      // WeakSet.has can only fail for non-object values.
    }
    return this._knownOldSources.includes(source);
  }

  // ---------------------------------------------------------------------
  // Receive path
  // ---------------------------------------------------------------------

  _looksLikeBridgeMessage(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
    if (Object.prototype.hasOwnProperty.call(data, 'channel')) return true;
    if (Object.prototype.hasOwnProperty.call(data, 'protocolVersion')) return true;
    return Object.values(T).includes(data.type);
  }

  _receive(event) {
    if (!this._attached) return;
    if (!this._looksLikeBridgeMessage(event.data)) return;
    this._stats.received += 1;

    if (event.origin !== this.expectedOrigin) {
      this._reject(REJECTION_REASONS.ORIGIN_MISMATCH, null, event);
      return;
    }
    if (event.source !== this._contentWindow) {
      this._reject(
        this._isOldSource(event.source)
          ? REJECTION_REASONS.STALE_IFRAME
          : REJECTION_REASONS.SOURCE_MISMATCH,
        null,
        event,
      );
      return;
    }

    let message;
    try {
      message = parseEnvelope(event.data, { direction: 'runtime' });
    } catch (error) {
      const known = Object.values(REJECTION_REASONS).includes(error.code);
      const reason = known
        ? error.code
        : String(error.field ?? '').startsWith('payload')
          ? REJECTION_REASONS.INVALID_PAYLOAD
          : REJECTION_REASONS.MALFORMED_ENVELOPE;
      this._reject(reason, error, event);
      return;
    }

    if (message.experimentId !== this.experimentId) {
      this._reject(REJECTION_REASONS.EXPERIMENT_MISMATCH, null, event, message);
      return;
    }
    if (message.variantId !== this.variantId) {
      this._reject(REJECTION_REASONS.VARIANT_MISMATCH, null, event, message);
      return;
    }

    if (message.type === T.READY && message.payload.bootstrap === true) {
      if (message.sessionId !== '' || message.requestId !== '') {
        this._reject(REJECTION_REASONS.INVALID_PAYLOAD, null, event, message);
        return;
      }
      this._stats.accepted += 1;
      this._emit(message);
      // The runtime may have started after our first HELLO. Re-send the same
      // HELLO; no privileged state transition is caused by bootstrap READY.
      try {
        this._send(T.HELLO, this._helloRequestId, {});
      } catch (error) {
        this._reject(REJECTION_REASONS.SEND_FAILED, error, event, message);
      }
      return;
    }

    if (message.sessionId !== this._sessionId) {
      this._reject(
        this._oldSessions.has(message.sessionId)
          ? REJECTION_REASONS.STALE_SESSION
          : REJECTION_REASONS.SESSION_MISMATCH,
        null,
        event,
        message,
      );
      return;
    }

    if (message.type === T.READY) {
      if (message.payload.bootstrap === true) {
        this._reject(REJECTION_REASONS.INVALID_PAYLOAD, null, event, message);
        return;
      }
      if (message.requestId !== this._helloRequestId) {
        this._reject(REJECTION_REASONS.REQUEST_MISMATCH, null, event, message);
        return;
      }
      if (this._readyDeferred && !this._readyDeferred.promiseSettled) {
        this._readyDeferred.resolve({
          sessionId: this._sessionId,
          revision: message.payload.revision,
          experimentId: this.experimentId,
          variantId: this.variantId,
        });
        this._readyDeferred.promiseSettled = true;
      }
      this._ready = true;
      this._readyRevision = message.payload.revision;
      if (this._readyTimer) this.timers.clearTimeout(this._readyTimer);
      this._stats.accepted += 1;
      this._emit(message);
      return;
    }

    const record = this._pending.get(message.requestId);
    if (!record) {
      this._reject(REJECTION_REASONS.UNKNOWN_REQUEST, null, event, message);
      return;
    }
    if (record.generation !== this._generation || record.sessionId !== this._sessionId) {
      this._reject(REJECTION_REASONS.STALE_SESSION, null, event, message);
      return;
    }

    const expectedKind = methodForType(message.type);
    const validForRecord = (
      expectedKind === record.kind
      || message.type === T.ERROR
      || (record.kind === 'run' && message.type === T.CANCELLED)
      || (record.kind === 'run' && message.type === T.TIMEOUT)
      || (record.kind === 'cancel' && (message.type === T.CANCELLED || message.type === T.TIMEOUT))
    );
    if (!validForRecord) {
      this._reject(REJECTION_REASONS.REQUEST_TYPE_MISMATCH, null, event, message);
      return;
    }

    if (message.type === T.ERROR) {
      const errorPayload = message.payload;
      if (record.runId && errorPayload.runId && errorPayload.runId !== record.runId) {
        this._reject(REJECTION_REASONS.RUN_MISMATCH, null, event, message);
        return;
      }
      if (record.kind === 'run' && record.accepted && errorPayload.runId !== record.runId) {
        this._reject(REJECTION_REASONS.RUN_MISMATCH, null, event, message);
        return;
      }
      const error = new ProtocolError(
        errorPayload.error.code,
        errorPayload.error.message,
        {
          field: errorPayload.error.field,
          details: errorPayload.error.details,
          retryable: errorPayload.error.retryable === true,
          errors: errorPayload.error.errors,
          requestId: message.requestId,
        },
      );
      if (record.kind === 'run') {
        record.terminal = true;
        if (this._activeRun === record) this._activeRun = null;
      }
      this._stats.accepted += 1;
      this._emit(message);
      this._settleFailure(record, error);
      return;
    }

    if (message.type === T.CONFIGURE_ACK) {
      if (message.payload.revision !== record.expectedRevision + 1) {
        this._reject(REJECTION_REASONS.REVISION_MISMATCH, null, event, message);
        return;
      }
      this._readyRevision = message.payload.revision;
      this._stats.accepted += 1;
      this._emit(message);
      this._settleSuccess(record, message.payload);
      return;
    }

    if (message.type === T.ACTION_RESULT) {
      this._readyRevision = message.payload.revision;
      this._stats.accepted += 1;
      this._emit(message);
      this._settleSuccess(record, message.payload);
      return;
    }

    if (message.type === T.RUN_ACCEPTED) {
      if (message.payload.revision !== record.revision) {
        this._reject(REJECTION_REASONS.REVISION_MISMATCH, null, event, message);
        return;
      }
      if (record.accepted) {
        if (record.runId !== message.payload.runId) {
          this._reject(REJECTION_REASONS.RUN_MISMATCH, null, event, message);
        }
        return;
      }
      record.accepted = true;
      record.runId = message.payload.runId;
      record.acceptedAt = Date.now();
      this._runs.set(record.runId, record);
      if (this._activeRun !== record) this._activeRun = record;
      // Once accepted, use the potentially longer execution timeout.
      this._armTimeout(record, this.runTimeoutMs, ERROR_CODES.TIMEOUT);
      this._stats.accepted += 1;
      this._emit(message);
      return;
    }

    if (message.type === T.RESULT) {
      if (!record.accepted || message.payload.runId !== record.runId) {
        this._reject(REJECTION_REASONS.RUN_MISMATCH, null, event, message);
        return;
      }
      if (message.payload.revision !== record.revision) {
        this._reject(REJECTION_REASONS.REVISION_MISMATCH, null, event, message);
        return;
      }
      record.terminal = true;
      record.result = message.payload.result;
      if (this._activeRun === record) this._activeRun = null;
      this._stats.accepted += 1;
      this._emit(message);
      this._settleSuccess(record, message.payload);
      return;
    }

    if (message.type === T.MEASUREMENTS_RESULT) {
      if (message.payload.runId !== record.runId) {
        this._reject(REJECTION_REASONS.RUN_MISMATCH, null, event, message);
        return;
      }
      const knownRun = this._runs.get(record.runId);
      const expectedRevision = record.revision ?? knownRun?.revision;
      if (expectedRevision !== undefined && message.payload.revision !== expectedRevision) {
        this._reject(REJECTION_REASONS.REVISION_MISMATCH, null, event, message);
        return;
      }
      this._stats.accepted += 1;
      this._emit(message);
      this._settleSuccess(record, message.payload);
      return;
    }

    if (message.type === T.CANCEL_ACK) {
      if (message.payload.runId !== record.runId) {
        this._reject(REJECTION_REASONS.RUN_MISMATCH, null, event, message);
        return;
      }
      if (
        ['cancelled', 'already_finished'].includes(message.payload.status)
        && this._activeRun?.runId === record.runId
      ) {
        this._activeRun.terminal = true;
        this._activeRun = null;
      }
      this._stats.accepted += 1;
      this._emit(message);
      this._settleSuccess(record, message.payload);
      return;
    }

    if (message.type === T.CANCELLED || message.type === T.TIMEOUT) {
      if (!record.runId || message.payload.runId !== record.runId) {
        this._reject(REJECTION_REASONS.RUN_MISMATCH, null, event, message);
        return;
      }
      if (message.payload.revision !== record.revision) {
        this._reject(REJECTION_REASONS.REVISION_MISMATCH, null, event, message);
        return;
      }
      const error = new ProtocolError(
        message.type === T.CANCELLED ? ERROR_CODES.CANCELLED : ERROR_CODES.TIMEOUT,
        message.payload.reason || (message.type === T.CANCELLED ? '运行已取消' : '运行超时'),
        { requestId: message.requestId, retryable: false },
      );
      record.terminal = true;
      if (this._activeRun === record) this._activeRun = null;
      this._stats.accepted += 1;
      this._emit(message);
      this._settleFailure(record, error);
      return;
    }

    this._reject(REJECTION_REASONS.UNEXPECTED_MESSAGE, null, event, message);
  }

  _reject(reason, error, event, message = null) {
    this._stats.rejected += 1;
    const key = this._stats.byReason[reason] === undefined ? reason : reason;
    this._stats.byReason[key] = (this._stats.byReason[key] ?? 0) + 1;
    if (typeof this.onReject === 'function') {
      const securityEvent = {
        reason,
        code: error?.code ?? reason,
        message: error?.message ?? null,
        field: error?.field ?? null,
        origin: typeof event?.origin === 'string' ? event.origin : null,
        expectedOrigin: this.expectedOrigin,
        sourceMatches: event?.source === this._contentWindow,
        sessionId: message?.sessionId ?? null,
        requestId: message?.requestId ?? null,
        type: message?.type ?? null,
        currentSessionId: this._sessionId,
        generation: this._generation,
      };
      try {
        this.onReject(securityEvent);
      } catch (observerError) {
        this._stats.byReason[REJECTION_REASONS.OBSERVER_ERROR] =
          (this._stats.byReason[REJECTION_REASONS.OBSERVER_ERROR] ?? 0) + 1;
      }
    }
  }

  _emit(message) {
    if (typeof this.onEvent !== 'function') return;
    try {
      this.onEvent(cloneJson(message));
    } catch {
      this._stats.byReason[REJECTION_REASONS.OBSERVER_ERROR] =
        (this._stats.byReason[REJECTION_REASONS.OBSERVER_ERROR] ?? 0) + 1;
    }
  }

  _send(type, requestId, payload, options = {}) {
    if (!options.control && !this._attached) {
      throw new ProtocolError(ERROR_CODES.DETACHED, 'LabHost 已 detach');
    }
    const message = createEnvelope({
      sessionId: options.sessionId ?? this._sessionId,
      requestId,
      experimentId: this.experimentId,
      variantId: this.variantId,
      type,
      payload,
    }, { direction: 'host' });

    if (!this._contentWindow || typeof this._contentWindow.postMessage !== 'function') {
      throw new ProtocolError(REJECTION_REASONS.STALE_IFRAME, '当前 iframe Window 不可用');
    }
    // Always the exact origin; '*' is rejected by normalizeExactOrigin and is
    // intentionally never used as a fallback here.
    this._contentWindow.postMessage(message, this.expectedOrigin);
    this._stats.sent += 1;
    return message;
  }
}

export { CHANNEL };
