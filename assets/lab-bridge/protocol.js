/**
 * VEP experiment bridge protocol v1.
 *
 * This module deliberately contains no DOM access, networking, code evaluation,
 * URL handling or selector API. It only validates and clones JSON messages.
 */

export const CHANNEL = 'vep.lab';
export const PROTOCOL_VERSION = 1;
export const PROTOCOL = Object.freeze({ channel: CHANNEL, version: PROTOCOL_VERSION });

export const MESSAGE_TYPES = Object.freeze({
  HELLO: 'HELLO',
  READY: 'READY',
  CONFIGURE_REQUEST: 'CONFIGURE_REQUEST',
  CONFIGURE_ACK: 'CONFIGURE_ACK',
  ACTION_REQUEST: 'ACTION_REQUEST',
  ACTION_RESULT: 'ACTION_RESULT',
  RUN_REQUEST: 'RUN_REQUEST',
  RUN_ACCEPTED: 'RUN_ACCEPTED',
  RESULT: 'RESULT',
  MEASUREMENTS_REQUEST: 'MEASUREMENTS_REQUEST',
  MEASUREMENTS_RESULT: 'MEASUREMENTS_RESULT',
  CANCEL: 'CANCEL',
  CANCEL_ACK: 'CANCEL_ACK',
  CANCELLED: 'CANCELLED',
  TIMEOUT: 'TIMEOUT',
  ERROR: 'ERROR',
});

export const HOST_MESSAGE_TYPES = Object.freeze(new Set([
  MESSAGE_TYPES.HELLO,
  MESSAGE_TYPES.CONFIGURE_REQUEST,
  MESSAGE_TYPES.ACTION_REQUEST,
  MESSAGE_TYPES.RUN_REQUEST,
  MESSAGE_TYPES.MEASUREMENTS_REQUEST,
  MESSAGE_TYPES.CANCEL,
]));

export const RUNTIME_MESSAGE_TYPES = Object.freeze(new Set([
  MESSAGE_TYPES.READY,
  MESSAGE_TYPES.CONFIGURE_ACK,
  MESSAGE_TYPES.ACTION_RESULT,
  MESSAGE_TYPES.RUN_ACCEPTED,
  MESSAGE_TYPES.RESULT,
  MESSAGE_TYPES.MEASUREMENTS_RESULT,
  MESSAGE_TYPES.CANCEL_ACK,
  MESSAGE_TYPES.CANCELLED,
  MESSAGE_TYPES.TIMEOUT,
  MESSAGE_TYPES.ERROR,
]));

export const ERROR_CODES = Object.freeze({
  INVALID_REQUEST: 'INVALID_REQUEST',
  INVALID_PARAMS: 'INVALID_PARAMS',
  INVALID_ACTION: 'INVALID_ACTION',
  ACTION_NOT_ALLOWED: 'ACTION_NOT_ALLOWED',
  INVALID_RESULT: 'INVALID_RESULT',
  INVALID_MEASUREMENTS: 'INVALID_MEASUREMENTS',
  STALE_STATE: 'STALE_STATE',
  SESSION_MISMATCH: 'SESSION_MISMATCH',
  SESSION_BUSY: 'SESSION_BUSY',
  REQUEST_ID_CONFLICT: 'REQUEST_ID_CONFLICT',
  RUN_ACTIVE: 'RUN_ACTIVE',
  RUN_NOT_FOUND: 'RUN_NOT_FOUND',
  RUN_NOT_READY: 'RUN_NOT_READY',
  RUN_UNAVAILABLE: 'RUN_UNAVAILABLE',
  RUN_FAILED: 'RUN_FAILED',
  NOT_READY: 'NOT_READY',
  TIMEOUT: 'TIMEOUT',
  CANCELLED: 'CANCELLED',
  DETACHED: 'DETACHED',
  PROTOCOL_ERROR: 'PROTOCOL_ERROR',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
});

export const REJECTION_REASONS = Object.freeze({
  MALFORMED_ENVELOPE: 'MALFORMED_ENVELOPE',
  INVALID_CHANNEL: 'INVALID_CHANNEL',
  UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',
  UNKNOWN_MESSAGE_TYPE: 'UNKNOWN_MESSAGE_TYPE',
  UNEXPECTED_MESSAGE: 'UNEXPECTED_MESSAGE',
  INVALID_PAYLOAD: 'INVALID_PAYLOAD',
  ORIGIN_MISMATCH: 'ORIGIN_MISMATCH',
  SOURCE_MISMATCH: 'SOURCE_MISMATCH',
  STALE_IFRAME: 'STALE_IFRAME',
  SESSION_MISMATCH: 'SESSION_MISMATCH',
  STALE_SESSION: 'STALE_SESSION',
  EXPERIMENT_MISMATCH: 'EXPERIMENT_MISMATCH',
  VARIANT_MISMATCH: 'VARIANT_MISMATCH',
  REQUEST_MISMATCH: 'REQUEST_MISMATCH',
  UNKNOWN_REQUEST: 'UNKNOWN_REQUEST',
  LATE_RESPONSE: 'LATE_RESPONSE',
  REQUEST_TYPE_MISMATCH: 'REQUEST_TYPE_MISMATCH',
  RUN_MISMATCH: 'RUN_MISMATCH',
  REVISION_MISMATCH: 'REVISION_MISMATCH',
  SEND_FAILED: 'SEND_FAILED',
  OBSERVER_ERROR: 'OBSERVER_ERROR',
});

const ENVELOPE_KEYS = Object.freeze([
  'channel',
  'protocolVersion',
  'sessionId',
  'requestId',
  'experimentId',
  'variantId',
  'type',
  'payload',
]);

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ERROR_CODE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const MAX_JSON_DEPTH = 12;
const MAX_OBJECT_KEYS = 1000;
const MAX_ARRAY_LENGTH = 5000;
const MAX_WARNINGS = 100;
const MAX_MESSAGE_CHARACTERS = 524288;

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

export class ProtocolError extends Error {
  constructor(code, message, options = {}) {
    super(typeof message === 'string' && message ? message : code);
    this.name = 'LabBridgeError';
    this.code = code;
    this.field = options.field ?? null;
    this.details = options.details ?? null;
    this.retryable = options.retryable ?? false;
    this.errors = options.errors ?? null;
    this.requestId = options.requestId ?? null;
  }

  toErrorPayload() {
    const error = {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
    };
    if (this.field !== null) error.field = this.field;
    if (this.details !== null) error.details = this.details;
    if (this.errors !== null) error.errors = this.errors;
    return error;
  }
}

function protocolFailure(code, message, options = {}) {
  return new ProtocolError(code, message, options);
}

export function isJsonObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype === null) return true;
  // Accept plain objects from both the parent and iframe JavaScript realms.
  return Object.getPrototypeOf(prototype) === null;
}

export function assertIdentifier(value, field = 'id', options = {}) {
  if (options.allowEmpty === true && value === '') return value;
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, `${field} 不是合法标识符`, { field });
  }
  return value;
}

export function assertRevision(value, field = 'revision') {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, `${field} 必须是非负安全整数`, { field });
  }
  return value;
}

export function assertTimeout(value, field = 'timeoutMs', fallback = 10000) {
  const timeout = value === undefined ? fallback : value;
  if (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout <= 0) {
    throw new TypeError(`${field} must be a positive finite number`);
  }
  return timeout;
}

export function assertJsonValue(value, path = '$', depth = 0, ancestors = new Set()) {
  if (depth > MAX_JSON_DEPTH) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'JSON 嵌套过深', { field: path });
  }
  if (value === null) return;

  const type = typeof value;
  if (type === 'string' || type === 'boolean') return;
  if (type === 'number') {
    if (!Number.isFinite(value)) {
      throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '数值必须有限', { field: path });
    }
    return;
  }
  if (type !== 'object') {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '消息只能包含 JSON 数据', { field: path });
  }
  if (ancestors.has(value)) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '消息不能包含循环引用', { field: path });
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      if (value.length > MAX_ARRAY_LENGTH) {
        throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '数组长度超过协议上限', { field: path });
      }
      for (let index = 0; index < value.length; index += 1) {
        if (!hasOwn(value, index)) {
          throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '数组不能有空洞', {
            field: `${path}[${index}]`,
          });
        }
        assertJsonValue(value[index], `${path}[${index}]`, depth + 1, ancestors);
      }
      return;
    }

    if (!isJsonObject(value)) {
      throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '只能使用普通 JSON 对象', { field: path });
    }
    const keys = Object.keys(value);
    if (keys.length > MAX_OBJECT_KEYS) {
      throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '对象字段数量超过协议上限', { field: path });
    }
    for (const key of keys) {
      assertJsonValue(value[key], `${path}.${key}`, depth + 1, ancestors);
    }
  } finally {
    ancestors.delete(value);
  }
}

/** Safe clone that also preserves own "__proto__" data keys without setter calls. */
export function cloneJson(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => cloneJson(item));
  }
  return Object.fromEntries(Object.keys(value).map((key) => [key, cloneJson(value[key])]));
}

export function deepFreezeJson(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreezeJson(value[key]);
    Object.freeze(value);
  }
  return value;
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => (
    `${JSON.stringify(key)}:${stableStringify(value[key])}`
  )).join(',')}}`;
}

export function normalizeExactOrigin(value, fallback) {
  const candidate = value === undefined ? fallback : value;
  if (typeof candidate !== 'string' || candidate.trim() === '' || candidate === '*') {
    throw new ProtocolError(ERROR_CODES.INVALID_REQUEST, '必须提供确切的 targetOrigin', {
      field: 'expectedOrigin',
    });
  }

  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new ProtocolError(ERROR_CODES.INVALID_REQUEST, 'expectedOrigin 不是合法 origin', {
      field: 'expectedOrigin',
    });
  }
  if (
    url.origin === 'null'
    || url.protocol !== 'https:' && url.protocol !== 'http:'
    || url.username
    || url.password
    || url.search
    || url.hash
    || url.pathname !== '/'
  ) {
    throw new ProtocolError(ERROR_CODES.INVALID_REQUEST, '只允许确切的 HTTP(S) origin', {
      field: 'expectedOrigin',
    });
  }
  return url.origin;
}

export function assertSameOrigin(expectedOrigin, selfOrigin) {
  const expected = normalizeExactOrigin(expectedOrigin);
  const self = normalizeExactOrigin(selfOrigin);
  if (expected !== self) {
    throw new ProtocolError(ERROR_CODES.INVALID_REQUEST, '首版实验桥只允许同源 iframe', {
      field: 'expectedOrigin',
      details: { expected, self },
    });
  }
  return expected;
}

export function randomIdentifier(prefix) {
  const bytes = new Uint8Array(12);
  const cryptoObject = globalThis.crypto;
  if (cryptoObject && typeof cryptoObject.getRandomValues === 'function') {
    cryptoObject.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export const createSessionId = () => randomIdentifier('ses');
export const createRequestId = () => randomIdentifier('req');
export const createRunId = () => randomIdentifier('run');

function assertExactKeys(value, required, optional, type) {
  if (!isJsonObject(value)) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, `${type} payload 必须是普通对象`, {
      field: 'payload',
    });
  }
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw protocolFailure(ERROR_CODES.INVALID_REQUEST, `${type} payload 含未知字段 ${key}`, {
        field: `payload.${key}`,
      });
    }
  }
  for (const key of required) {
    if (!hasOwn(value, key)) {
      throw protocolFailure(ERROR_CODES.INVALID_REQUEST, `${type} 缺少 payload.${key}`, {
        field: `payload.${key}`,
      });
    }
  }
}

function assertString(value, field, maxLength = 500) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, `${field} 必须是非空字符串`, { field });
  }
  return value;
}

function assertWarnings(value, field = 'payload.warnings') {
  if (!Array.isArray(value) || value.length > MAX_WARNINGS) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'warnings 必须是长度不超过 100 的数组', {
      field,
    });
  }
}

function assertErrorObject(value) {
  if (!isJsonObject(value)) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'ERROR.error 必须是对象', {
      field: 'payload.error',
    });
  }
  assertExactKeys(
    value,
    ['code', 'message'],
    ['field', 'details', 'retryable', 'errors'],
    'ERROR.error',
  );
  if (typeof value.code !== 'string' || !ERROR_CODE.test(value.code)) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'ERROR.error.code 非法', {
      field: 'payload.error.code',
    });
  }
  assertString(value.message, 'payload.error.message');
  if (value.field !== undefined && value.field !== null) {
    assertString(value.field, 'payload.error.field', 200);
  }
  if (value.retryable !== undefined && typeof value.retryable !== 'boolean') {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'retryable 必须是布尔值', {
      field: 'payload.error.retryable',
    });
  }
  if (value.errors !== undefined && !Array.isArray(value.errors)) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'errors 必须是数组', {
      field: 'payload.error.errors',
    });
  }
}

function assertMeasurement(value, key) {
  const field = `payload.values.${key}`;
  if (!isJsonObject(value)) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '单个测量必须是对象', { field });
  }
  assertExactKeys(
    value,
    ['value', 'unit', 'status', 'method', 'precision'],
    ['reason', 'details'],
    field,
  );
  assertString(value.unit, `${field}.unit`, 64);
  assertString(value.status, `${field}.status`, 64);
  assertString(value.method, `${field}.method`, 128);
  if (value.precision === undefined) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '缺少 precision', {
      field: `${field}.precision`,
    });
  }
  if (value.value === null) {
    assertString(value.reason, `${field}.reason`, 128);
  } else {
    // Measurement schemas may declare strings, booleans and bounded structured
    // values (for example counting-point objects or displacement arrays).  The
    // complete message still passes assertJsonValue below/above, so non-finite
    // numbers, cycles, excessive depth and non-JSON values remain rejected.
    assertJsonValue(value.value, `${field}.value`);
  }
  if (typeof value.precision !== 'number' || !Number.isFinite(value.precision) || value.precision < 0) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'precision 必须是非负有限数值', {
      field: `${field}.precision`,
    });
  }
}

export function validatePayload(type, payload) {
  switch (type) {
    case MESSAGE_TYPES.HELLO:
      assertExactKeys(payload, [], [], type);
      break;

    case MESSAGE_TYPES.READY:
      assertExactKeys(payload, ['revision'], ['bootstrap'], type);
      assertRevision(payload.revision, 'payload.revision');
      if (payload.bootstrap !== undefined && typeof payload.bootstrap !== 'boolean') {
        throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'bootstrap 必须是布尔值', {
          field: 'payload.bootstrap',
        });
      }
      break;

    case MESSAGE_TYPES.CONFIGURE_REQUEST:
      assertExactKeys(payload, ['expectedRevision', 'params'], [], type);
      assertRevision(payload.expectedRevision, 'payload.expectedRevision');
      if (!isJsonObject(payload.params)) {
        throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'params 必须是普通对象', {
          field: 'payload.params',
        });
      }
      break;

    case MESSAGE_TYPES.CONFIGURE_ACK:
      assertExactKeys(payload, ['revision', 'params'], [], type);
      assertRevision(payload.revision, 'payload.revision');
      if (!isJsonObject(payload.params)) {
        throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'params 必须是普通对象', {
          field: 'payload.params',
        });
      }
      break;

    case MESSAGE_TYPES.ACTION_REQUEST:
      assertExactKeys(payload, ['name', 'args'], ['revision'], type);
      if (typeof payload.name !== 'string' || !/^[a-z][A-Za-z0-9_.-]{0,63}$/.test(payload.name)) {
        throw protocolFailure(ERROR_CODES.INVALID_ACTION, 'action name 无效', { field: 'payload.name' });
      }
      if (!isJsonObject(payload.args)) {
        throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'action args 必须是普通对象', { field: 'payload.args' });
      }
      if (payload.revision !== undefined) assertRevision(payload.revision, 'payload.revision');
      break;

    case MESSAGE_TYPES.ACTION_RESULT:
      assertExactKeys(payload, ['name', 'revision', 'state'], [], type);
      if (typeof payload.name !== 'string' || !payload.name) {
        throw protocolFailure(ERROR_CODES.INVALID_ACTION, 'action result name 无效', { field: 'payload.name' });
      }
      assertRevision(payload.revision, 'payload.revision');
      if (!isJsonObject(payload.state)) {
        throw protocolFailure(ERROR_CODES.INVALID_RESULT, 'action state 必须是普通对象', { field: 'payload.state' });
      }
      break;

    case MESSAGE_TYPES.RUN_REQUEST:
      assertExactKeys(payload, ['revision'], [], type);
      assertRevision(payload.revision, 'payload.revision');
      break;

    case MESSAGE_TYPES.RUN_ACCEPTED:
      assertExactKeys(payload, ['runId', 'revision'], [], type);
      assertIdentifier(payload.runId, 'payload.runId');
      assertRevision(payload.revision, 'payload.revision');
      break;

    case MESSAGE_TYPES.RESULT:
      assertExactKeys(payload, ['runId', 'revision', 'result'], ['warnings'], type);
      assertIdentifier(payload.runId, 'payload.runId');
      assertRevision(payload.revision, 'payload.revision');
      if (payload.warnings !== undefined) assertWarnings(payload.warnings);
      break;

    case MESSAGE_TYPES.MEASUREMENTS_REQUEST:
      assertExactKeys(payload, ['runId'], [], type);
      assertIdentifier(payload.runId, 'payload.runId');
      break;

    case MESSAGE_TYPES.MEASUREMENTS_RESULT:
      assertExactKeys(
        payload,
        ['values', 'provenance', 'runId', 'revision', 'warnings'],
        [],
        type,
      );
      if (!isJsonObject(payload.values)) {
        throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'values 必须是对象', {
          field: 'payload.values',
        });
      }
      if (Object.keys(payload.values).length > MAX_OBJECT_KEYS) {
        throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '测量项过多', {
          field: 'payload.values',
        });
      }
      for (const [key, measurement] of Object.entries(payload.values)) {
        assertMeasurement(measurement, key);
      }
      if (payload.provenance !== 'client_simulation') {
        throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'provenance 必须为 client_simulation', {
          field: 'payload.provenance',
        });
      }
      assertIdentifier(payload.runId, 'payload.runId');
      assertRevision(payload.revision, 'payload.revision');
      assertWarnings(payload.warnings);
      break;

    case MESSAGE_TYPES.CANCEL:
      assertExactKeys(payload, ['runId'], [], type);
      assertIdentifier(payload.runId, 'payload.runId');
      break;

    case MESSAGE_TYPES.CANCEL_ACK:
      assertExactKeys(payload, ['runId', 'status'], [], type);
      assertIdentifier(payload.runId, 'payload.runId');
      if (!['cancelled', 'already_finished', 'not_found'].includes(payload.status)) {
        throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '未知 CANCEL_ACK.status', {
          field: 'payload.status',
        });
      }
      break;

    case MESSAGE_TYPES.CANCELLED:
    case MESSAGE_TYPES.TIMEOUT:
      assertExactKeys(payload, ['runId', 'revision'], ['reason'], type);
      assertIdentifier(payload.runId, 'payload.runId');
      assertRevision(payload.revision, 'payload.revision');
      if (payload.reason !== undefined) assertString(payload.reason, 'payload.reason', 128);
      break;

    case MESSAGE_TYPES.ERROR:
      assertExactKeys(payload, ['error'], ['runId', 'revision'], type);
      assertErrorObject(payload.error);
      if (payload.runId !== undefined) assertIdentifier(payload.runId, 'payload.runId');
      if (payload.revision !== undefined) assertRevision(payload.revision, 'payload.revision');
      break;

    default:
      throw protocolFailure(ERROR_CODES.PROTOCOL_ERROR, `未知消息类型 ${type}`, {
        field: 'type',
      });
  }
}

function validateBootstrapReady(envelope) {
  if (envelope.type !== MESSAGE_TYPES.READY) return;
  const bootstrap = envelope.payload.bootstrap === true;
  if (bootstrap) {
    if (envelope.sessionId !== '' || envelope.requestId !== '') {
      throw protocolFailure(
        ERROR_CODES.INVALID_REQUEST,
        'bootstrap READY 只能使用空 sessionId/requestId',
        { field: 'sessionId' },
      );
    }
  } else if (envelope.sessionId === '' || envelope.requestId === '') {
    throw protocolFailure(
      ERROR_CODES.SESSION_MISMATCH,
      '非 bootstrap READY 必须携带 sessionId/requestId',
      { field: 'sessionId' },
    );
  }
}

/**
 * Validate an untrusted message and return a detached JSON copy.
 * `direction: 'host'` accepts parent -> iframe messages; `'runtime'` the reverse.
 */
export function parseEnvelope(input, options = {}) {
  if (!isJsonObject(input)) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '消息 envelope 必须是普通对象');
  }
  assertJsonValue(input);

  let serializedLength;
  try {
    serializedLength = JSON.stringify(input).length;
  } catch {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '消息无法序列化');
  }
  if (serializedLength > MAX_MESSAGE_CHARACTERS) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, '消息超过大小上限');
  }

  for (const key of ENVELOPE_KEYS) {
    if (!hasOwn(input, key)) {
      throw protocolFailure(ERROR_CODES.INVALID_REQUEST, `消息缺少 ${key}`, { field: key });
    }
  }
  for (const key of Object.keys(input)) {
    if (!ENVELOPE_KEYS.includes(key)) {
      throw protocolFailure(ERROR_CODES.INVALID_REQUEST, `消息含未知字段 ${key}`, {
        field: key,
      });
    }
  }

  if (input.channel !== CHANNEL) {
    throw protocolFailure(REJECTION_REASONS.INVALID_CHANNEL, `channel 必须为 ${CHANNEL}`, {
      field: 'channel',
    });
  }
  if (input.protocolVersion !== PROTOCOL_VERSION) {
    throw protocolFailure(
      REJECTION_REASONS.UNSUPPORTED_VERSION,
      `仅支持 protocolVersion=${PROTOCOL_VERSION}`,
      { field: 'protocolVersion', details: { supported: PROTOCOL_VERSION } },
    );
  }

  const isReady = input.type === MESSAGE_TYPES.READY;
  assertIdentifier(input.sessionId, 'sessionId', { allowEmpty: isReady });
  assertIdentifier(input.requestId, 'requestId', { allowEmpty: isReady });
  assertIdentifier(input.experimentId, 'experimentId');
  assertIdentifier(input.variantId, 'variantId', { allowEmpty: true });

  if (typeof input.type !== 'string' || !Object.values(MESSAGE_TYPES).includes(input.type)) {
    throw protocolFailure(REJECTION_REASONS.UNKNOWN_MESSAGE_TYPE, '未知消息类型', {
      field: 'type',
    });
  }
  if (options.direction === 'host' && !HOST_MESSAGE_TYPES.has(input.type)) {
    throw protocolFailure(REJECTION_REASONS.UNEXPECTED_MESSAGE, '父页面不能发送该消息类型', {
      field: 'type',
    });
  }
  if (options.direction === 'runtime' && !RUNTIME_MESSAGE_TYPES.has(input.type)) {
    throw protocolFailure(REJECTION_REASONS.UNEXPECTED_MESSAGE, 'iframe 不能发送该消息类型', {
      field: 'type',
    });
  }
  if (!isJsonObject(input.payload)) {
    throw protocolFailure(ERROR_CODES.INVALID_REQUEST, 'payload 必须是普通对象', {
      field: 'payload',
    });
  }
  if (options.validatePayload !== false) {
    validatePayload(input.type, input.payload);
    validateBootstrapReady(input);
  }

  return cloneJson(input);
}

export function createEnvelope(fields, options = {}) {
  const message = {
    channel: CHANNEL,
    protocolVersion: PROTOCOL_VERSION,
    sessionId: fields.sessionId,
    requestId: fields.requestId,
    experimentId: fields.experimentId,
    variantId: fields.variantId,
    type: fields.type,
    payload: fields.payload,
  };
  return parseEnvelope(message, options);
}

export function safeErrorPayload(error, fallbackCode = ERROR_CODES.INTERNAL_ERROR) {
  const normalized = normalizeError(error, fallbackCode);
  const payload = normalized.toErrorPayload();
  try {
    assertJsonValue(payload, 'error');
    return payload;
  } catch {
    return {
      code: normalized.code,
      message: normalized.message,
      retryable: normalized.retryable === true,
    };
  }
}

export function normalizeError(error, fallbackCode = ERROR_CODES.INTERNAL_ERROR) {
  if (error instanceof ProtocolError) return error;
  if (error && typeof error === 'object') {
    const code = typeof error.code === 'string' && ERROR_CODE.test(error.code)
      ? error.code
      : fallbackCode;
    const message = typeof error.message === 'string' && error.message.length > 0
      ? error.message.slice(0, 500)
      : code;
    return new ProtocolError(code, message, {
      field: typeof error.field === 'string' ? error.field : null,
      details: error.details ?? null,
      retryable: error.retryable === true,
      errors: Array.isArray(error.errors) ? error.errors : null,
    });
  }
  return new ProtocolError(fallbackCode, '实验适配器执行失败');
}
