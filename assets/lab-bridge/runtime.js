/**
 * Iframe-side runtime for the VEP experiment bridge v1.
 *
 * Experiment adapters provide controlled parameter validation, one atomic
 * apply hook and a run hook. There is intentionally no eval/Function, URL
 * loader, DOM selector hook or generic command dispatcher in this class.
 */

import {
  ERROR_CODES,
  MESSAGE_TYPES as T,
  REJECTION_REASONS,
  ProtocolError,
  assertIdentifier,
  assertJsonValue,
  assertRevision,
  assertSameOrigin,
  cloneJson,
  createEnvelope,
  createRunId,
  deepFreezeJson,
  normalizeError,
  normalizeExactOrigin,
  parseEnvelope,
  safeErrorPayload,
  stableStringify,
} from './protocol.js';

const MAX_RUN_HISTORY = 100;

function emptyRejections() {
  return Object.fromEntries(Object.values(REJECTION_REASONS).map((reason) => [reason, 0]));
}

function validateDefaultMeasurement(measurement) {
  if (!measurement || typeof measurement !== 'object' || Array.isArray(measurement)) {
    throw new ProtocolError(ERROR_CODES.INVALID_MEASUREMENTS, 'measurement must be an object');
  }
  const required = ['value', 'unit', 'status', 'method', 'precision'];
  for (const key of required) {
    if (!Object.hasOwn(measurement, key)) {
      throw new ProtocolError(ERROR_CODES.INVALID_MEASUREMENTS, `measurement.${key} is required`);
    }
  }
  if (measurement.value !== null) {
    // Numeric finiteness and JSON depth/size/cycle checks are enforced by
    // assertJsonValue on the complete measurement message.  Structured values
    // are valid only for capabilities that declare object/array schemas.
    assertJsonValue(measurement.value, 'measurement.value');
  }
}

export class LabRuntime {
  /**
   * @param {object} options
   * @param {Window} options.window The iframe's own window.
   * @param {Window} [options.parentWindow] Exact parent WindowProxy; defaults to window.parent.
   * @param {string} options.experimentId
   * @param {string} options.variantId
   * @param {string} [options.expectedOrigin] Exact parent origin; defaults to document.referrer origin when same-origin.
   * @param {(params: object, context: object) => (object|{ok:true,value:object})} options.validateParams
   *        Must validate the complete params object, never clamp, and return normalized params.
   * @param {(params: object, context: object) => void} [options.applyParams]
   *        Called exactly once after full validation. If omitted, normalized params are stored by the runtime.
   * @param {(context: object) => (object|Promise<object>)} options.run
   *        Receives frozen {runId, revision, params, signal, requestId, cancelled}.
   * @param {(context: object) => object|Promise<object>} [options.getMeasurements]
   *        Receives the completed frozen run record and revision. Default returns record.measurements.
   * @param {(context: object) => void} [options.onCancel]
   * @param {Object<string,(args:object,context:object)=>object|Promise<object>>} [options.actions]
   *        Explicit semantic action handlers. Names must be allowlisted by the adapter.
   * @param {() => AbortSignal} [options.createAbortController] Test/DI hook.
   * @param {object} [options.timers]
   * @param {(event: object) => void} [options.onEvent]
   * @param {(event: object) => void} [options.onReject]
   * @param {(event: object) => void} [options.onSecurityEvent]
   * @param {() => string} [options.createRunId]
   * @param {number} [options.maxRunHistory=100]
   */
  constructor(options) {
    if (!options || !options.window) throw new TypeError('LabRuntime requires options.window');
    if (typeof options.validateParams !== 'function') {
      throw new TypeError('LabRuntime requires validateParams');
    }
    if (typeof options.run !== 'function') throw new TypeError('LabRuntime requires run');

    this.window = options.window;
    this.parentWindow = options.parentWindow ?? this.window.parent;
    if (!this.parentWindow || typeof this.parentWindow.postMessage !== 'function') {
      throw new TypeError('LabRuntime requires an exact parentWindow.postMessage target');
    }
    this.experimentId = assertIdentifier(options.experimentId, 'experimentId');
    this.variantId = assertIdentifier(options.variantId ?? '', 'variantId', { allowEmpty: true });

    const documentRef = this.window.document;
    const referrer = documentRef?.referrer;
    let referrerOrigin;
    if (referrer) {
      try {
        referrerOrigin = new URL(referrer).origin;
      } catch {
        referrerOrigin = undefined;
      }
    }
    const inferredSelfOrigin = this.window.location?.origin;
    // Same-origin is mandatory. If Referrer-Policy hides the parent URL, using
    // the document's own origin is safe here: a same-origin parent has exactly
    // that origin and a cross-origin parent will fail event.origin checks.
    const fallbackOrigin = options.parentOrigin ?? referrerOrigin ?? inferredSelfOrigin;
    this.expectedOrigin = assertSameOrigin(
      normalizeExactOrigin(options.expectedOrigin, fallbackOrigin),
      normalizeExactOrigin(options.selfOrigin, inferredSelfOrigin),
    );

    this.validateParams = options.validateParams;
    this.applyParams = options.applyParams;
    this.runHandler = options.run;
    this.measurementsHandler = options.getMeasurements;
    this.cancelHandler = options.onCancel;
    this.actionHandlers = options.actions && typeof options.actions === 'object'
      ? Object.freeze({ ...options.actions }) : Object.freeze({});
    this.timers = options.timers ?? globalThis;
    this.onEvent = options.onEvent;
    this.onReject = options.onReject ?? options.onSecurityEvent;
    this._createRunId = options.createRunId ?? createRunId;
    this.maxRunHistory = options.maxRunHistory ?? MAX_RUN_HISTORY;

    this._attached = false;
    this._destroyed = false;
    this._sessionId = '';
    this._helloRequestId = null;
    this._parentBound = false;
    this._revision = 0;
    this._params = deepFreezeJson({});
    this._requestHistory = new Map();
    this._runs = new Map();
    this._activeRun = null;
    this._lastCompletedRun = null;
    this._configureInFlight = false;

    this._stats = {
      received: 0,
      accepted: 0,
      rejected: 0,
      sent: 0,
      byReason: emptyRejections(),
    };

    this._onMessage = (event) => this._receive(event);
    this._onPageHide = () => this.destroy({ notify: false });
  }

  get sessionId() {
    return this._sessionId;
  }

  get revision() {
    return this._revision;
  }

  get params() {
    return this._params;
  }

  get activeRunId() {
    return this._activeRun?.runId ?? null;
  }

  getStats() {
    return {
      ...this._stats,
      byReason: { ...this._stats.byReason },
      attached: this._attached,
      paired: Boolean(this._sessionId),
      sessionId: this._sessionId,
      revision: this._revision,
      activeRunId: this.activeRunId,
    };
  }

  getRejectionCount(reason) {
    return this._stats.byReason[reason] ?? 0;
  }

  attach() {
    if (this._attached) return this;
    this._attached = true;
    this.window.addEventListener('message', this._onMessage);
    this.window.addEventListener('pagehide', this._onPageHide);
    this._sendBootstrapReady();
    return this;
  }

  destroy(options = {}) {
    if (this._destroyed) return;
    this._destroyed = true;
    this._attached = false;
    if (this._activeRun) this._cancelRun(this._activeRun, 'runtime_destroyed');
    this.window.removeEventListener('message', this._onMessage);
    this.window.removeEventListener('pagehide', this._onPageHide);
    this._sessionId = '';
    if (options.notify === true) {
      // No session/control message is sent after destroy. Callers can navigate
      // the iframe or remove it; this avoids resurrecting a dead runtime.
    }
  }

  detach(options = {}) {
    this.destroy(options);
  }

  // ---------------------------------------------------------------------
  // Sending
  // ---------------------------------------------------------------------

  _send(type, requestId, payload, options = {}) {
    const message = createEnvelope({
      sessionId: options.sessionId ?? this._sessionId,
      requestId,
      experimentId: this.experimentId,
      variantId: this.variantId,
      type,
      payload,
    }, { direction: 'runtime' });
    if (!this._attached && !options.allowDestroyed) {
      throw new ProtocolError(ERROR_CODES.DETACHED, 'LabRuntime 已 destroy');
    }
    this.parentWindow.postMessage(message, this.expectedOrigin);
    this._stats.sent += 1;
    return message;
  }

  _sendBootstrapReady() {
    try {
      this._send(T.READY, '', { revision: this._revision, bootstrap: true }, {
        sessionId: '',
      });
    } catch (error) {
      this._reject(REJECTION_REASONS.SEND_FAILED, error);
    }
  }

  _sendError(requestId, error, extra = {}) {
    if (!this._sessionId || !requestId) return;
    const normalized = normalizeError(error);
    try {
      this._send(T.ERROR, requestId, {
        error: safeErrorPayload(normalized),
        ...(extra.runId ? { runId: extra.runId } : {}),
        ...(extra.revision !== undefined ? { revision: extra.revision } : {}),
      });
    } catch (sendError) {
      this._reject(REJECTION_REASONS.SEND_FAILED, sendError);
    }
  }

  // ---------------------------------------------------------------------
  // Validation / atomic configuration
  // ---------------------------------------------------------------------

  async _normalizeParams(rawParams, context) {
    const result = await this.validateParams(rawParams, context);
    if (result && typeof result === 'object' && !Array.isArray(result) && Object.hasOwn(result, 'ok')) {
      if (result.ok !== true) {
        const first = Array.isArray(result.errors) ? result.errors[0] : null;
        throw new ProtocolError(
          typeof first?.code === 'string' ? first.code : ERROR_CODES.INVALID_PARAMS,
          first?.message || result.error?.message || '实验参数校验失败',
          {
            field: first?.field ?? result.error?.field ?? null,
            details: first?.details ?? result.error?.details ?? null,
            errors: Array.isArray(result.errors) ? result.errors : null,
          },
        );
      }
      const normalized = Object.hasOwn(result, 'value') ? result.value : result.params;
      if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) {
        throw new ProtocolError(
          ERROR_CODES.INVALID_PARAMS,
          '校验器成功结果缺少 value/params 参数对象',
        );
      }
      return cloneJson(normalized);
    }
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new ProtocolError(ERROR_CODES.INVALID_PARAMS, '校验器必须返回规范化参数对象');
    }
    return cloneJson(result);
  }

  async _handleConfigure(message) {
    const { requestId, payload } = message;
    const fingerprint = stableStringify(payload);
    const duplicate = this._replayRequest(message, fingerprint);
    if (duplicate) return;

    const record = this._rememberRequest(message, fingerprint, 'configure');
    try {
      if (payload.expectedRevision !== this._revision) {
        throw new ProtocolError(
          ERROR_CODES.STALE_STATE,
          `expectedRevision=${payload.expectedRevision}，当前 revision=${this._revision}`,
          {
            field: 'expectedRevision',
            retryable: true,
            details: { expected: payload.expectedRevision, current: this._revision },
          },
        );
      }
      if (this._configureInFlight) {
        throw new ProtocolError(ERROR_CODES.SESSION_BUSY, '另一项配置仍在校验/应用中', {
          retryable: true,
        });
      }
      this._configureInFlight = true;

      const normalized = await this._normalizeParams(payload.params, {
        experimentId: this.experimentId,
        variantId: this.variantId,
        revision: this._revision,
        requestId,
      });
      // Re-check after async validation. A HELLO/revision change or another
      // successful configure must invalidate this validation.
      if (!this._isCurrentMessage(message)) {
        throw new ProtocolError(ERROR_CODES.SESSION_MISMATCH, '配置期间实验会话已切换');
      }
      if (payload.expectedRevision !== this._revision) {
        throw new ProtocolError(ERROR_CODES.STALE_STATE, '配置校验期间 revision 已变化', {
          field: 'expectedRevision',
          retryable: true,
          details: { expected: payload.expectedRevision, current: this._revision },
        });
      }
      assertJsonValue(normalized, 'normalizedParams');

      // Atomic application: the apply hook is called once only after every
      // field and the expected revision have passed validation.
      if (this.applyParams) {
        await this.applyParams(cloneJson(normalized), {
          experimentId: this.experimentId,
          variantId: this.variantId,
          expectedRevision: payload.expectedRevision,
          requestId,
        });
      }
      if (!this._isCurrentMessage(message)) {
        throw new ProtocolError(ERROR_CODES.SESSION_MISMATCH, '应用配置期间会话已切换');
      }
      this._params = deepFreezeJson(cloneJson(normalized));
      this._revision += 1;
      const responsePayload = {
        revision: this._revision,
        params: cloneJson(this._params),
      };
      this._send(T.CONFIGURE_ACK, requestId, responsePayload);
      record.response = { type: T.CONFIGURE_ACK, payload: responsePayload };
    } catch (error) {
      if (!this._isCurrentMessage(message)) return;
      this._sendError(requestId, error, { revision: this._revision });
      record.error = safeErrorPayload(error);
    } finally {
      this._configureInFlight = false;
    }
  }

  async _handleAction(message) {
    const { requestId, payload } = message;
    const fingerprint = stableStringify(payload);
    const duplicate = this._replayRequest(message, fingerprint);
    if (duplicate) return;
    const record = this._rememberRequest(message, fingerprint, 'action');
    try {
      if (payload.revision !== undefined && payload.revision !== this._revision) {
        throw new ProtocolError(ERROR_CODES.STALE_STATE, '实验状态已变化，请刷新方案', {
          details: { expected: payload.revision, current: this._revision },
        });
      }
      const name = payload.name;
      const handler = this.actionHandlers[name];
      if (typeof handler !== 'function') {
        throw new ProtocolError(ERROR_CODES.ACTION_NOT_ALLOWED, `实验不支持动作：${name}`);
      }
      if (this._activeRun) {
        throw new ProtocolError(ERROR_CODES.RUN_ACTIVE, '实验运行中不能执行该动作');
      }
      const args = payload.args && typeof payload.args === 'object' && !Array.isArray(payload.args)
        ? payload.args : {};
      const value = await handler(cloneJson(args), Object.freeze({
        experimentId: this.experimentId, variantId: this.variantId,
        revision: this._revision, requestId,
      }));
      if (!this._isCurrentMessage(message)) throw new ProtocolError(ERROR_CODES.SESSION_MISMATCH, '会话已切换');
      const result = value && typeof value === 'object' ? value : {};
      assertJsonValue(result, 'action result');
      const responsePayload = { name, revision: this._revision, state: result };
      this._send(T.ACTION_RESULT, requestId, responsePayload);
      record.response = { type: T.ACTION_RESULT, payload: responsePayload };
    } catch (error) {
      if (!this._isCurrentMessage(message)) return;
      this._sendError(requestId, error, { revision: this._revision });
      record.error = safeErrorPayload(error);
    }
  }

  // ---------------------------------------------------------------------
  // Runs
  // ---------------------------------------------------------------------

  async _handleRun(message) {
    const { requestId, payload } = message;
    const fingerprint = stableStringify(payload);
    const duplicate = this._replayRequest(message, fingerprint);
    if (duplicate) return;

    const record = this._rememberRequest(message, fingerprint, 'run');
    try {
      if (payload.revision !== this._revision) {
        throw new ProtocolError(ERROR_CODES.STALE_STATE, '运行 revision 与当前配置不一致', {
          field: 'revision',
          retryable: true,
          details: { expected: payload.revision, current: this._revision },
        });
      }
      if (this._configureInFlight) {
        throw new ProtocolError(ERROR_CODES.SESSION_BUSY, '配置尚未完成，不能启动运行', {
          retryable: true,
        });
      }
      if (this._activeRun && !this._activeRun.finished) {
        throw new ProtocolError(ERROR_CODES.RUN_ACTIVE, '同一 runtime 同时只允许一个活动 run', {
          retryable: false,
          details: { runId: this._activeRun.runId },
        });
      }

      const runId = assertIdentifier(this._createRunId(), 'runId');
      const controller = this._createAbortController();
      const run = {
        runId,
        requestId,
        revision: payload.revision,
        params: deepFreezeJson(cloneJson(this._params)),
        controller,
        signal: controller.signal,
        status: 'accepted',
        finished: false,
        result: null,
        measurements: null,
        warnings: [],
        createdAt: Date.now(),
        settledAt: null,
        response: null,
        sessionId: this._sessionId,
        experimentId: this.experimentId,
        variantId: this.variantId,
      };
      this._runs.set(runId, run);
      this._pruneRunHistory();
      this._activeRun = run;
      record.runId = runId;

      const acceptedPayload = { runId, revision: run.revision };
      this._send(T.RUN_ACCEPTED, requestId, acceptedPayload);
      record.accepted = { type: T.RUN_ACCEPTED, payload: acceptedPayload };

      // Execute in a fresh async turn so RUN_ACCEPTED is always observable
      // before a synchronous pure-computation result.
      await Promise.resolve();
      if (!this._isCurrentMessage(message) || run.signal.aborted) {
        if (!run.finished) this._finishCancelled(run, 'session_invalidated');
        return;
      }

      const output = await this.runHandler({
        runId,
        requestId,
        revision: run.revision,
        params: run.params,
        signal: run.signal,
        cancelled: () => run.signal.aborted,
        experimentId: this.experimentId,
        variantId: this.variantId,
      });
      if (!this._isCurrentMessage(message) || this._destroyed) return;
      if (run.signal.aborted) {
        this._finishCancelled(run, 'cancelled');
        return;
      }

      const normalizedOutput = this._normalizeRunOutput(output);
      run.result = deepFreezeJson(cloneJson(normalizedOutput.result));
      run.measurements = normalizedOutput.measurements === undefined
        ? null
        : deepFreezeJson(cloneJson(normalizedOutput.measurements));
      run.warnings = cloneJson(normalizedOutput.warnings ?? []);
      run.status = 'succeeded';
      run.finished = true;
      run.settledAt = Date.now();
      if (this._activeRun === run) this._activeRun = null;
      this._lastCompletedRun = run;

      const resultPayload = {
        runId,
        revision: run.revision,
        result: cloneJson(run.result),
        warnings: cloneJson(run.warnings),
      };
      this._send(T.RESULT, requestId, resultPayload);
      record.final = { type: T.RESULT, payload: resultPayload };
    } catch (error) {
      if (!this._isCurrentMessage(message)) return;
      const run = record.runId ? this._runs.get(record.runId) : null;
      if (run?.signal.aborted) {
        this._finishCancelled(run, 'cancelled');
        return;
      }
      if (run) {
        run.status = 'failed';
        run.finished = true;
        run.settledAt = Date.now();
        if (this._activeRun === run) this._activeRun = null;
      }
      const normalized = normalizeError(error, ERROR_CODES.RUN_FAILED);
      this._sendError(requestId, normalized, {
        runId: record.runId,
        revision: payload.revision,
      });
      record.final = {
        type: T.ERROR,
        payload: {
          error: safeErrorPayload(normalized),
          ...(record.runId ? { runId: record.runId } : {}),
          revision: payload.revision,
        },
      };
    }
  }

  _createAbortController() {
    if (typeof AbortController === 'function') return new AbortController();
    // Minimal fallback for non-browser test runtimes.
    let aborted = false;
    const listeners = new Set();
    const signal = {
      get aborted() { return aborted; },
      addEventListener(type, listener) {
        if (type !== 'aborted' || typeof listener !== 'function') return;
        if (aborted) listener({ type: 'abort' });
        else listeners.add(listener);
      },
      removeEventListener(type, listener) { listeners.delete(listener); },
    };
    return {
      signal,
      abort() {
        if (aborted) return;
        aborted = true;
        const event = { type: 'abort' };
        for (const listener of [...listeners]) listener(event);
        listeners.clear();
      },
    };
  }

  _normalizeRunOutput(output) {
    if (output === undefined) return { result: { ok: true }, warnings: [] };
    if (!output || typeof output !== 'object' || Array.isArray(output)) {
      throw new ProtocolError(ERROR_CODES.INVALID_RESULT, 'run() 必须返回对象或 undefined');
    }
    if (Object.hasOwn(output, 'ok') && output.ok === false) {
      const first = Array.isArray(output.errors) ? output.errors[0] : null;
      throw new ProtocolError(
        typeof first?.code === 'string' ? first.code : ERROR_CODES.RUN_FAILED,
        first?.message || output.error?.message || '实验运行失败',
        {
          field: first?.field ?? output.error?.field ?? null,
          details: first?.details ?? output.error?.details ?? null,
          errors: Array.isArray(output.errors) ? output.errors : null,
        },
      );
    }
    const result = Object.hasOwn(output, 'result') ? output.result : output;
    assertJsonValue(result, 'run.result');
    if (output.measurements !== undefined) {
      if (!output.measurements || typeof output.measurements !== 'object' || Array.isArray(output.measurements)) {
        throw new ProtocolError(ERROR_CODES.INVALID_MEASUREMENTS, 'measurements 必须是 values 对象');
      }
      this._validateMeasurementValues(output.measurements);
      assertJsonValue(output.measurements, 'run.measurements');
    }
    if (output.warnings !== undefined) assertJsonValue(output.warnings, 'run.warnings');
    return { result, measurements: output.measurements, warnings: output.warnings ?? [] };
  }

  _finishCancelled(run, reason) {
    if (!run || run.finished) return;
    run.status = 'cancelled';
    run.finished = true;
    run.cancelReason = reason;
    run.settledAt = Date.now();
    if (this._activeRun === run) this._activeRun = null;
    try {
      run.controller.abort();
    } catch {
      // Cancellation notification is best effort.
    }
    if (typeof this.cancelHandler === 'function') {
      try {
        this.cancelHandler({ runId: run.runId, reason, revision: run.revision });
      } catch {
        // Observer errors must not prevent the protocol terminal message.
      }
    }
    const request = this._requestsForRun(run.runId);
    if (!request) return;
    const payload = { runId: run.runId, revision: run.revision, reason };
    try {
      this._send(T.CANCELLED, request.requestId, payload);
      request.final = { type: T.CANCELLED, payload };
    } catch {
      // Session may already be invalidated; no message may resurrect it.
    }
  }

  _cancelRun(run, reason) {
    if (!run || run.finished) return false;
    if (!run.signal.aborted) run.controller.abort();
    this._finishCancelled(run, reason);
    return true;
  }

  _requestsForRun(runId) {
    for (const request of this._requestHistory.values()) {
      if (request.kind === 'run' && request.runId === runId) return request;
    }
    return null;
  }

  // ---------------------------------------------------------------------
  // Measurements and cancellation requests
  // ---------------------------------------------------------------------

  async _handleMeasurements(message) {
    const { requestId, payload } = message;
    const fingerprint = stableStringify(payload);
    if (this._replayRequest(message, fingerprint)) return;
    const record = this._rememberRequest(message, fingerprint, 'measurements');

    try {
      const run = this._runs.get(payload.runId);
      if (!run || run.sessionId !== this._sessionId) {
        throw new ProtocolError(ERROR_CODES.RUN_NOT_FOUND, '当前 session 中不存在该 runId', {
          field: 'runId',
        });
      }
      if (run.status !== 'succeeded' || run.finished !== true) {
        throw new ProtocolError(ERROR_CODES.RUN_NOT_READY, 'run 尚未成功完成，暂无测量数据', {
          retryable: true,
          details: { status: run.status },
        });
      }

      let values = run.measurements;
      let warnings = Array.isArray(run.warnings) ? cloneJson(run.warnings) : [];
      if (this.measurementsHandler) {
        const output = await this.measurementsHandler({
          runId: run.runId,
          revision: run.revision,
          params: run.params,
          result: run.result,
          warnings,
        });
        if (!this._isCurrentMessage(message)) return;
        if (output && typeof output === 'object' && !Array.isArray(output) && Object.hasOwn(output, 'values')) {
          values = output.values;
          warnings = output.warnings ?? warnings;
        } else {
          values = output;
        }
      }
      if (!values || typeof values !== 'object' || Array.isArray(values)) {
        throw new ProtocolError(ERROR_CODES.INVALID_MEASUREMENTS, '测量 values 必须是对象');
      }
      this._validateMeasurementValues(values);
      if (!Array.isArray(warnings)) {
        throw new ProtocolError(ERROR_CODES.INVALID_MEASUREMENTS, 'warnings 必须是数组');
      }
      assertJsonValue({ values, warnings }, 'measurements');

      const responsePayload = {
        values: cloneJson(values),
        provenance: 'client_simulation',
        runId: run.runId,
        revision: run.revision,
        warnings: cloneJson(warnings),
      };
      this._send(T.MEASUREMENTS_RESULT, requestId, responsePayload);
      record.response = { type: T.MEASUREMENTS_RESULT, payload: responsePayload };
    } catch (error) {
      if (!this._isCurrentMessage(message)) return;
      this._sendError(requestId, error, { runId: payload.runId, revision: this._runs.get(payload.runId)?.revision });
      record.error = safeErrorPayload(error);
    }
  }

  _validateMeasurementValues(values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      throw new ProtocolError(ERROR_CODES.INVALID_MEASUREMENTS, 'values 必须是对象');
    }
    for (const [key, measurement] of Object.entries(values)) {
      try {
        validateDefaultMeasurement(measurement);
      } catch (error) {
        throw new ProtocolError(error.code, `${key}: ${error.message}`, { field: `values.${key}` });
      }
      if (measurement.value === null && (
        typeof measurement.reason !== 'string' || measurement.reason.length === 0
      )) {
        throw new ProtocolError(ERROR_CODES.INVALID_MEASUREMENTS, `${key}: null value requires reason`, {
          field: `values.${key}.reason`,
        });
      }
    }
  }

  _handleCancel(message) {
    const { requestId, payload } = message;
    const fingerprint = stableStringify(payload);
    if (this._replayRequest(message, fingerprint)) return;
    const record = this._rememberRequest(message, fingerprint, 'cancel');

    const run = this._runs.get(payload.runId);
    let status = 'not_found';
    if (run && run.sessionId === this._sessionId) {
      if (!run.finished) {
        this._cancelRun(run, 'cancelled_by_host');
        status = 'cancelled';
      } else {
        status = 'already_finished';
      }
    }
    const responsePayload = { runId: payload.runId, status };
    try {
      this._send(T.CANCEL_ACK, requestId, responsePayload);
      record.response = { type: T.CANCEL_ACK, payload: responsePayload };
    } catch (error) {
      this._sendError(requestId, error);
    }
  }

  // ---------------------------------------------------------------------
  // Idempotency / receive path
  // ---------------------------------------------------------------------

  _rememberRequest(message, fingerprint, kind) {
    const record = {
      requestId: message.requestId,
      sessionId: message.sessionId,
      fingerprint,
      kind,
      response: null,
      accepted: null,
      final: null,
      error: null,
      runId: null,
    };
    this._requestHistory.set(message.requestId, record);
    this._pruneRequestHistory();
    return record;
  }

  _replayRequest(message, fingerprint) {
    const previous = this._requestHistory.get(message.requestId);
    if (!previous) return false;
    if (previous.sessionId !== message.sessionId) {
      // Request IDs are idempotency keys only inside one experiment session.
      this._requestHistory.delete(message.requestId);
      return false;
    }
    if (previous.fingerprint !== fingerprint) {
      this._sendError(message.requestId, new ProtocolError(
        ERROR_CODES.REQUEST_ID_CONFLICT,
        '同一 requestId 不能重放不同 payload',
        { field: 'requestId' },
      ));
      return true;
    }

    const replay = (response) => {
      if (!response) return;
      try {
        this._send(response.type, message.requestId, cloneJson(response.payload));
      } catch (error) {
        this._reject(REJECTION_REASONS.SEND_FAILED, error);
      }
    };

    if (previous.kind === 'run') {
      replay(previous.accepted);
      // Re-send the final response too. Duplicate RUN_ACCEPTED is idempotent;
      // a settled host record no longer has a pending entry and will ignore a
      // late duplicate, while an unresolved retry can finish from this replay.
      replay(previous.final);
    } else {
      replay(previous.response);
      if (previous.error) {
        const run = previous.runId ? this._runs.get(previous.runId) : null;
        this._sendError(message.requestId, previous.error, {
          runId: previous.runId,
          revision: run?.revision,
        });
      }
    }
    return true;
  }

  _pruneRequestHistory() {
    if (this._requestHistory.size <= this.maxRunHistory) return;
    for (const [requestId, record] of this._requestHistory) {
      if (record.final || record.response || record.error) {
        this._requestHistory.delete(requestId);
        if (this._requestHistory.size <= this.maxRunHistory) return;
      }
    }
  }

  _pruneRunHistory() {
    if (this._runs.size <= this.maxRunHistory) return;
    for (const [runId, run] of this._runs) {
      if (run.finished && run !== this._activeRun) {
        this._runs.delete(runId);
        if (this._runs.size <= this.maxRunHistory) return;
      }
    }
  }

  _isCurrentMessage(message) {
    return !this._destroyed
      && this._attached
      && this._sessionId === message.sessionId
      && this._experimentIdMatches(message)
      && this._helloRequestId !== null;
  }

  _experimentIdMatches(message) {
    return message.experimentId === this.experimentId && message.variantId === this.variantId;
  }

  _receive(event) {
    if (!this._attached || this._destroyed) return;
    if (!this._looksLikeBridgeMessage(event.data)) return;
    this._stats.received += 1;

    if (event.origin !== this.expectedOrigin) {
      this._reject(REJECTION_REASONS.ORIGIN_MISMATCH, null, event);
      return;
    }
    if (event.source !== this.parentWindow) {
      this._reject(REJECTION_REASONS.SOURCE_MISMATCH, null, event);
      return;
    }

    let message;
    try {
      message = parseEnvelope(event.data, { direction: 'host' });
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

    if (message.type === T.HELLO) {
      if (message.sessionId === '' || message.requestId === '') {
        this._reject(REJECTION_REASONS.MALFORMED_ENVELOPE, null, event, message);
        return;
      }
      const sessionChanged = this._sessionId !== message.sessionId;
      if (sessionChanged && this._activeRun && !this._activeRun.finished) {
        this._cancelRun(this._activeRun, 'session_invalidated');
      }
      this._sessionId = message.sessionId;
      this._helloRequestId = message.requestId;
      this._parentBound = true;
      this._stats.accepted += 1;
      this._emit(message);
      try {
        this._send(T.READY, message.requestId, {
          revision: this._revision,
          bootstrap: false,
        });
      } catch (error) {
        this._reject(REJECTION_REASONS.SEND_FAILED, error, event, message);
      }
      return;
    }

    if (!this._sessionId) {
      this._reject(REJECTION_REASONS.SESSION_MISMATCH, null, event, message);
      return;
    }
    if (message.sessionId !== this._sessionId) {
      this._reject(REJECTION_REASONS.STALE_SESSION, null, event, message);
      return;
    }

    if (message.type === T.CONFIGURE_REQUEST) {
      this._stats.accepted += 1;
      this._emit(message);
      void this._handleConfigure(message);
      return;
    }
    if (message.type === T.ACTION_REQUEST) {
      this._stats.accepted += 1;
      this._emit(message);
      void this._handleAction(message);
      return;
    }
    if (message.type === T.RUN_REQUEST) {
      this._stats.accepted += 1;
      this._emit(message);
      void this._handleRun(message);
      return;
    }
    if (message.type === T.MEASUREMENTS_REQUEST) {
      this._stats.accepted += 1;
      this._emit(message);
      void this._handleMeasurements(message);
      return;
    }
    if (message.type === T.CANCEL) {
      this._stats.accepted += 1;
      this._emit(message);
      this._handleCancel(message);
      return;
    }

    this._reject(REJECTION_REASONS.UNEXPECTED_MESSAGE, null, event, message);
  }

  _looksLikeBridgeMessage(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
    if (Object.prototype.hasOwnProperty.call(data, 'channel')) return true;
    if (Object.prototype.hasOwnProperty.call(data, 'protocolVersion')) return true;
    return Object.values(T).includes(data.type);
  }

  _reject(reason, error, event = null, message = null) {
    this._stats.rejected += 1;
    this._stats.byReason[reason] = (this._stats.byReason[reason] ?? 0) + 1;
    if (typeof this.onReject !== 'function') return;
    const securityEvent = {
      reason,
      code: error?.code ?? reason,
      message: error?.message ?? null,
      field: error?.field ?? null,
      origin: typeof event?.origin === 'string' ? event.origin : null,
      expectedOrigin: this.expectedOrigin,
      sourceMatches: event?.source === this.parentWindow,
      sessionId: message?.sessionId ?? null,
      requestId: message?.requestId ?? null,
      type: message?.type ?? null,
      currentSessionId: this._sessionId,
    };
    try {
      this.onReject(securityEvent);
    } catch {
      this._stats.byReason[REJECTION_REASONS.OBSERVER_ERROR] =
        (this._stats.byReason[REJECTION_REASONS.OBSERVER_ERROR] ?? 0) + 1;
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
}
