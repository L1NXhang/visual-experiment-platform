// Strict, JSON-only parameter validation shared by all nine variants.
// No numeric coercion, clamping, rounding or implicit unit conversion.

import { CAPABILITIES, MODEL_IDS, getCapabilitySpec } from './capability-specs.js';
import {
  validateBinaryParams, BINARY_ERROR_CODES,
} from '../physics/binaryOrbit.js';

export const MODEL_ERROR_CODES = Object.freeze({
  UNKNOWN_MODEL: 'UNKNOWN_MODEL',
  INVALID_INPUT: 'INVALID_INPUT',
  UNKNOWN_PARAMETER: 'UNKNOWN_PARAMETER',
  MISSING_PARAMETER: 'MISSING_PARAMETER',
  INVALID_TYPE: 'INVALID_TYPE',
  NON_FINITE_NUMBER: 'NON_FINITE_NUMBER',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  STEP_MISMATCH: 'STEP_MISMATCH',
  INVALID_ENUM: 'INVALID_ENUM',
  AMBIGUOUS_ALIAS: 'AMBIGUOUS_ALIAS',
  INVALID_PARAMETER_COMBINATION: 'INVALID_PARAMETER_COMBINATION',
});

const STEP_TOLERANCE = 1e-9;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

export class ModelParameterError extends Error {
  constructor(code, message, { field = null, details = null, errors = null, variantId = null } = {}) {
    super(message);
    this.name = 'ModelParameterError';
    this.code = code;
    this.field = field;
    this.details = details;
    this.variantId = variantId;
    if (errors) this.errors = errors;
  }
}

export function isModelId(value) {
  return typeof value === 'string' && MODEL_IDS.includes(value);
}

export function assertModelId(value) {
  if (!isModelId(value)) {
    throw new ModelParameterError(
      MODEL_ERROR_CODES.UNKNOWN_MODEL,
      `未知太阳系模型 ${JSON.stringify(value)}；只允许 ${MODEL_IDS.join(', ')}。`,
      { field: 'variantId', details: { variantId: value, allowed: [...MODEL_IDS] } },
    );
  }
  return value;
}

export function defaultModelParams(variantId) {
  const capability = getCapabilitySpec(variantId);
  if (!capability) assertModelId(variantId);
  return Object.fromEntries(Object.entries(capability.parameters).map(([name, definition]) => [
    name, definition.default,
  ]));
}

function makeError(code, field, message, details = {}) {
  return { code, field, message, ...details };
}

function normalizeAliases(variantId, raw, errors) {
  let input = raw;
  const capability = CAPABILITIES[variantId];
  for (const [name, definition] of Object.entries(capability.parameters)) {
    const aliases = Array.isArray(definition.aliases) ? definition.aliases : [];
    const presentAliases = aliases.filter((alias) => hasOwn(raw, alias));
    if (!presentAliases.length) continue;
    const fields = [name, ...presentAliases].filter((key) => hasOwn(raw, key));
    if (hasOwn(raw, name)) {
      const conflict = definition.aliasConflict === 'reject_when_multiple'
        || fields.some((key) => raw[key] !== raw[name]);
      if (conflict) {
        const code = name === 'distance'
          ? BINARY_ERROR_CODES.AMBIGUOUS_DISTANCE
          : MODEL_ERROR_CODES.AMBIGUOUS_ALIAS;
        errors.push(makeError(code, name, `字段 ${name} 与别名 ${presentAliases.join(', ')} 不能同时提供。`, {
          fields, expected: `use_only_${name}`,
        }));
        continue;
      }
    }
    if (presentAliases.length > 1) {
      errors.push(makeError(MODEL_ERROR_CODES.AMBIGUOUS_ALIAS, name,
        `参数 ${name} 收到多个别名：${presentAliases.join(', ')}。`, { fields }));
      continue;
    }
    if (!hasOwn(raw, name)) {
      if (input === raw) input = { ...raw };
      input[name] = raw[presentAliases[0]];
    }
  }
  return input;
}

function allowedKeys(variantId) {
  const capability = CAPABILITIES[variantId];
  const allowed = new Set(Object.keys(capability.parameters));
  for (const definition of Object.values(capability.parameters)) {
    for (const alias of definition.aliases || []) allowed.add(alias);
  }
  if (variantId === 'M6') {
    for (const key of [
      'units', 'unit', 'm1Unit', 'm2Unit', 'distanceUnit',
      'distanceKind', 'distanceSemantics', 'distanceRole',
      'r1', 'r2', 'radius1', 'radius2', 'orbitalRadius1', 'orbitalRadius2',
    ]) allowed.add(key);
  }
  return allowed;
}

function validateScalar(name, definition, value) {
  const type = definition.type;
  if (type === 'number' || type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value)
        || (type === 'integer' && !Number.isInteger(value))) {
      return makeError(
        typeof value === 'number' && !Number.isFinite(value)
          ? MODEL_ERROR_CODES.NON_FINITE_NUMBER : MODEL_ERROR_CODES.INVALID_TYPE,
        name,
        `${name} 必须是有限${type === 'integer' ? '整数' : '数值'}；不接受数字字符串、布尔值或 NaN/Infinity。`,
        { received: typeof value === 'number' && Number.isNaN(value) ? 'NaN' : value, expectedType: type },
      );
    }
    if (definition.min !== undefined && value < definition.min
        || definition.max !== undefined && value > definition.max) {
      return makeError(MODEL_ERROR_CODES.OUT_OF_RANGE, name,
        `${name}=${value} 超出 ${definition.min}–${definition.max} ${definition.unit}；未执行 clamp。`,
        { value, min: definition.min, max: definition.max, unit: definition.unit, clamped: false });
    }
    if (definition.step !== undefined && definition.min !== undefined) {
      const quotient = (value - definition.min) / definition.step;
      if (Math.abs(quotient - Math.round(quotient)) > STEP_TOLERANCE) {
        return makeError(MODEL_ERROR_CODES.STEP_MISMATCH, name,
          `${name}=${value} 不符合 ${definition.min} 起、步长 ${definition.step} ${definition.unit} 的网格；未取整。`,
          { value, min: definition.min, step: definition.step, unit: definition.unit, rounded: false });
      }
    }
    if (Array.isArray(definition.enum) && !definition.enum.includes(value)) {
      return makeError(MODEL_ERROR_CODES.INVALID_ENUM, name,
        `${name}=${value} 不在允许枚举中。`, { value, allowed: [...definition.enum] });
    }
    return null;
  }
  if (type === 'string') {
    if (typeof value !== 'string') {
      return makeError(MODEL_ERROR_CODES.INVALID_TYPE, name, `${name} 必须是字符串。`, { expectedType: type });
    }
    if (Array.isArray(definition.enum) && !definition.enum.includes(value)) {
      return makeError(MODEL_ERROR_CODES.INVALID_ENUM, name,
        `${name}=${JSON.stringify(value)} 不在允许枚举中。`, { value, allowed: [...definition.enum] });
    }
    return null;
  }
  if (type === 'boolean') {
    if (typeof value !== 'boolean') {
      return makeError(MODEL_ERROR_CODES.INVALID_TYPE, name, `${name} 必须是布尔值。`, { expectedType: type });
    }
    return null;
  }
  return makeError(MODEL_ERROR_CODES.INVALID_TYPE, name, `不支持的参数类型 ${type}。`);
}

function validateCombinations(variantId, value) {
  if (variantId === 'M4' && value.r2 <= value.r1) {
    return [makeError(MODEL_ERROR_CODES.INVALID_PARAMETER_COMBINATION, 'r2',
      `高轨道半径 r2 必须严格大于低轨道半径 r1；收到 r1=${value.r1}, r2=${value.r2}，未自动交换或抬升 r2。`,
      { r1: value.r1, r2: value.r2, relation: 'r2>r1' })];
  }
  if (variantId === 'M9' && value.config === 'line') {
    const { m1, m2, m3 } = value;
    if (!(m1 === m2 && m2 === m3)) {
      return [makeError(MODEL_ERROR_CODES.INVALID_PARAMETER_COMBINATION, 'm2',
        'line 直线解要求 m1=m2=m3；请使用 tri/chaos 支持不等质量，或显式给出三个相等质量。',
        { m1, m2, m3, relation: 'm1=m2=m3' })];
    }
  }
  return [];
}

/**
 * @returns {{ok:true,value:object,params:object,errors:[]}|
 *           {ok:false,value:null,params:null,errors:object[]}}
 */
export function validateModelParams(variantId, raw, options = {}) {
  assertModelId(variantId);
  const capability = CAPABILITIES[variantId];
  if (!isRecord(raw)) {
    const error = makeError(MODEL_ERROR_CODES.INVALID_INPUT, null, 'params 必须是普通 JSON 对象。', {
      received: raw === null ? 'null' : Array.isArray(raw) ? 'array' : typeof raw,
    });
    return { ok: false, value: null, params: null, errors: [error] };
  }

  const errors = [];
  let input = normalizeAliases(variantId, raw, errors);

  // M6 retains the original binary-core unit/distance diagnostics. Unknown
  // fields are checked separately after that legacy validator has run.
  if (variantId === 'M6') {
    const legacy = validateBinaryParams(input, options);
    if (!legacy.ok) errors.push(...legacy.errors);
    const radiusKey = ['r1', 'r2', 'radius1', 'radius2', 'orbitalRadius1', 'orbitalRadius2']
      .find((key) => hasOwn(raw, key));
    if (radiusKey) {
      errors.push(makeError(BINARY_ERROR_CODES.AMBIGUOUS_DISTANCE, 'distance',
        `收到单星轨道半径字段 ${radiusKey}；distance 必须是两星中心间距，不能与半径输入混用。`,
        { suppliedField: radiusKey, expected: 'center_separation' }));
    }
    const allowed = allowedKeys(variantId);
    for (const key of Object.keys(raw)) {
      if (!allowed.has(key)) {
        errors.push(makeError(MODEL_ERROR_CODES.UNKNOWN_PARAMETER, key,
          `未知参数 ${key}；只接受能力声明中的规范字段、别名和单位/距离语义字段。`,
          { field: key, allowed: Object.keys(capability.parameters) }));
      }
    }
    if (errors.length) return { ok: false, value: null, params: null, errors };
    const params = {};
    for (const name of Object.keys(capability.parameters)) params[name] = legacy.params[name];
    return { ok: true, value: params, params, errors: [] };
  }

  const allowed = allowedKeys(variantId);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      errors.push(makeError(MODEL_ERROR_CODES.UNKNOWN_PARAMETER, key,
        `未知参数 ${key}；不接受能力之外的字段、DOM 选择器或代码。`,
        { field: key, allowed: Object.keys(capability.parameters) }));
    }
  }

  const params = {};
  const applyDefaults = options.applyDefaults !== false;
  for (const [name, definition] of Object.entries(capability.parameters)) {
    const supplied = hasOwn(input, name);
    if (!supplied) {
      if (definition.required === true) {
        errors.push(makeError(MODEL_ERROR_CODES.MISSING_PARAMETER, name,
          `缺少必填参数 ${name}；默认值不能冒充本次实验输入。`, { supplied: false }));
      } else if (applyDefaults !== false) {
        params[name] = definition.default;
      }
      continue;
    }
    const error = validateScalar(name, definition, input[name]);
    if (error) errors.push(error);
    else params[name] = input[name];
  }

  if (!errors.length) errors.push(...validateCombinations(variantId, params));
  if (errors.length) return { ok: false, value: null, params: null, errors };
  return { ok: true, value: params, params: { ...params }, errors: [] };
}

export function assertValidModelParams(variantId, raw, options = {}) {
  const result = validateModelParams(variantId, raw, options);
  if (!result.ok) {
    const first = result.errors[0];
    throw new ModelParameterError(first.code, first.message, {
      field: first.field, details: first, errors: result.errors, variantId,
    });
  }
  return result.value;
}

/** Exact canonical JSON roundtrip check used by tests and adapter diagnostics. */
export function assertRoundtrip(variantId, params) {
  const first = assertValidModelParams(variantId, params);
  const json = JSON.stringify(first);
  const restored = JSON.parse(json);
  const second = assertValidModelParams(variantId, restored);
  if (json !== JSON.stringify(second)) {
    throw new ModelParameterError('ROUNDTRIP_MISMATCH', '规范化参数 JSON roundtrip 后发生变化。', {
      variantId, details: { first, second },
    });
  }
  return second;
}
