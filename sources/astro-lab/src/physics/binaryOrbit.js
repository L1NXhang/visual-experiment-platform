// M6 双星系统：与 DOM、Canvas、THREE 和动画时钟无关的解析数值核心。
// ---------------------------------------------------------------------------
// 两颗星绕共同质心做匀速圆周运动：
//   m1 r1 = m2 r2, d = r1 + r2
//   G (m1 + m2) = ω² d³
// 输入质量单位为太阳质量，距离单位为 au；输出周期为真实物理秒，不是画面周期。
// 数值常量沿用 data/solar-system.js 与原 M6：太阳质量由 SUN.gm / G 导出。

import { CONST, SUN } from '../../data/solar-system.js';

export const BINARY_PROVENANCE = 'client_simulation';

export const BINARY_PHYSICAL_CONSTANTS = Object.freeze({
  G: CONST.G,
  AU: CONST.AU,
  GM_SUN: SUN.gm,
  SOLAR_MASS_KG: SUN.gm / CONST.G,
});

// 与 M6 现有滑块及 SDD §7.1 的契约保持一致（含端点，步长 0.05）。
export const BINARY_PARAM_SPECS = Object.freeze({
  m1: Object.freeze({ unit: 'solar_mass', min: 0.5, max: 3, step: 0.05, default: 1.5 }),
  m2: Object.freeze({ unit: 'solar_mass', min: 0.5, max: 3, step: 0.05, default: 1.0 }),
  distance: Object.freeze({ unit: 'au', min: 0.5, max: 2.5, step: 0.05, default: 1.2 }),
});

export const BINARY_ERROR_CODES = Object.freeze({
  INVALID_INPUT: 'INVALID_INPUT',
  MISSING_PARAMETER: 'MISSING_PARAMETER',
  INVALID_NUMBER: 'INVALID_NUMBER',
  NON_FINITE_NUMBER: 'NON_FINITE_NUMBER',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  STEP_MISMATCH: 'STEP_MISMATCH',
  UNKNOWN_UNIT: 'UNKNOWN_UNIT',
  AMBIGUOUS_UNIT: 'AMBIGUOUS_UNIT',
  AMBIGUOUS_DISTANCE: 'AMBIGUOUS_DISTANCE',
});

const MASS_FIELDS = new Set(['m1', 'm2']);
const RADIUS_KEYS = ['r1', 'r2', 'radius1', 'radius2', 'orbitalRadius1', 'orbitalRadius2'];
const DISTANCE_ROLE_KEYS = ['distanceKind', 'distanceSemantics', 'distanceRole'];
const SEPARATION_ROLES = new Set(['distance', 'separation', 'center_distance', 'centre_distance']);
const STEP_TOLERANCE = 1e-9;

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const displayValue = (value) => {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value);
  try {
    return String(value);
  } catch {
    return '<unprintable>';
  }
};

export class BinaryParameterError extends Error {
  constructor(code, message, { field = null, details = null, errors = null } = {}) {
    super(message);
    this.name = 'BinaryParameterError';
    this.code = code;
    this.field = field;
    this.details = details;
    if (errors) this.errors = errors;
  }
}

function normalizeOptions(input, options) {
  if (!isRecord(options)) return { source: input, throwOnError: false };
  const source = options.units && isRecord(input)
    ? { ...input, units: options.units }
    : input;
  return { source, throwOnError: options.throwOnError === true };
}

function readRawParameter(input, field) {
  const raw = input[field];
  if (isRecord(raw) && ('value' in raw || 'unit' in raw)) {
    return { value: raw.value, unit: raw.unit, object: raw };
  }
  return { value: raw, unit: undefined, object: null };
}

function readUnit(input, field, raw) {
  const declarations = [];
  const push = (unit, source) => {
    if (unit !== undefined) declarations.push({ unit, source });
  };

  if (raw.object) push(raw.object.unit, `${field}.unit`);
  push(input[`${field}Unit`], `${field}Unit`);
  if (isRecord(input.units)) {
    push(input.units[field], `units.${field}`);
    if (MASS_FIELDS.has(field)) push(input.units.mass, 'units.mass');
    else push(input.units.length ?? input.units.separation, 'units.length');
  }
  if (isRecord(input.unit)) {
    push(input.unit[field], `unit.${field}`);
    if (MASS_FIELDS.has(field)) push(input.unit.mass, 'unit.mass');
    else push(input.unit.length ?? input.unit.separation, 'unit.length');
  }

  // 没有声明时使用契约默认单位，不做任何隐式换算。
  return declarations.length
    ? declarations
    : [{ unit: BINARY_PARAM_SPECS[field].unit, source: 'default' }];
}

function distanceRole(input, raw) {
  if (raw.object) {
    for (const key of ['kind', 'quantity', 'semantics', 'role', 'distanceKind']) {
      if (raw.object[key] !== undefined) return raw.object[key];
    }
  }
  for (const key of DISTANCE_ROLE_KEYS) {
    if (input[key] !== undefined) return input[key];
  }
  return null;
}

/**
 * 严格校验 M6 参数。
 *
 * 默认不抛异常，返回：
 *   { ok: true, params: {m1, m2, distance}, errors: [] }
 *   { ok: false, params: null, errors: [{code, field, message, ...details}] }
 *
 * 可通过 options.units 传 {m1, m2, distance}，或使用 units.mass / units.length；
 * 也接受 m1Unit / m2Unit / distanceUnit 和 {value, unit} 形式。
 * options.throwOnError=true 时，校验失败抛 BinaryParameterError。
 * 数值字符串、NaN、Infinity、越界和偏离 0.05 步长均不会被转换或 clamp。
 */
export function validateBinaryParams(input, options = {}) {
  const { source, throwOnError } = normalizeOptions(input, options);
  const errors = [];
  const params = {};

  const addError = (code, field, message, details = {}) => {
    errors.push({ code, field, message, ...details });
  };

  if (!isRecord(source)) {
    addError(
      BINARY_ERROR_CODES.INVALID_INPUT,
      null,
      '双星参数必须是对象，且包含 m1、m2、distance。',
      { received: source === null ? 'null' : typeof source },
    );
  } else {
    // 单一字符串 unit 无法同时描述质量和距离，避免把质量单位误用于距离。
    if (source.unit !== undefined && typeof source.unit !== 'object') {
      const unit = source.unit;
      const known = unit === 'solar_mass' || unit === 'au';
      addError(
        known ? BINARY_ERROR_CODES.AMBIGUOUS_UNIT : BINARY_ERROR_CODES.UNKNOWN_UNIT,
        'unit',
        known
          ? '单一 unit 不能同时指定质量与距离单位；请使用 units: {m1, m2, distance}。'
          : `未知单位 ${displayValue(unit)}；质量仅支持 solar_mass，距离仅支持 au。`,
        { unit, expected: { m1: 'solar_mass', m2: 'solar_mass', distance: 'au' } },
      );
    }
    if (source.units !== undefined && !isRecord(source.units)) {
      addError(
        BINARY_ERROR_CODES.UNKNOWN_UNIT,
        'units',
        'units 必须是对象，例如 {m1: "solar_mass", m2: "solar_mass", distance: "au"}。',
        { received: displayValue(source.units) },
      );
    }

    const suppliedRadiusKey = RADIUS_KEYS.find((key) => source[key] !== undefined);

    for (const field of ['m1', 'm2', 'distance']) {
      const spec = BINARY_PARAM_SPECS[field];
      const raw = readRawParameter(source, field);

      if (raw.value === undefined) {
        if (field === 'distance' && suppliedRadiusKey) {
          addError(
            BINARY_ERROR_CODES.AMBIGUOUS_DISTANCE,
            'distance',
            `收到了单星轨道半径字段 ${suppliedRadiusKey}，但缺少两星中心间距 distance；`
              + '必须澄清题中距离是 d=r1+r2 还是某颗星的轨道半径 r1/r2。',
            { suppliedField: suppliedRadiusKey, expected: 'center_separation' },
          );
        } else {
          addError(
            BINARY_ERROR_CODES.MISSING_PARAMETER,
            field,
            `缺少参数 ${field}（${spec.unit}，范围 ${spec.min}–${spec.max}）。`,
          );
        }
        continue;
      }

      if (typeof raw.value !== 'number') {
        addError(
          BINARY_ERROR_CODES.INVALID_NUMBER,
          field,
          `${field} 必须是有限数值，收到 ${displayValue(raw.value)}；不接受数字字符串或自动换算。`,
          { received: raw.value },
        );
        continue;
      }

      if (!Number.isFinite(raw.value)) {
        addError(
          BINARY_ERROR_CODES.NON_FINITE_NUMBER,
          field,
          `${field} 必须是有限数，收到 ${displayValue(raw.value)}。`,
          { received: raw.value },
        );
        continue;
      }

      const unitDeclarations = readUnit(source, field, raw);
      const distinctUnits = [...new Set(unitDeclarations.map(({ unit }) => unit))];
      if (distinctUnits.length > 1) {
        addError(
          BINARY_ERROR_CODES.AMBIGUOUS_UNIT,
          field,
          `${field} 在多个位置声明了互相冲突的单位：`
            + unitDeclarations.map(({ unit, source }) => `${source}=${displayValue(unit)}`).join('，')
            + '；请只保留一个明确单位。',
          { declarations: unitDeclarations, expected: spec.unit },
        );
      }
      for (const { unit, source: unitSource } of unitDeclarations) {
        if (unit !== spec.unit) {
          addError(
            BINARY_ERROR_CODES.UNKNOWN_UNIT,
            field,
            `${field} 的单位 ${displayValue(unit)}（${unitSource}）不受支持；该字段必须使用 ${spec.unit}，`
              + '请先在模型边界完成明确换算。',
            { unit, unitSource, expected: spec.unit },
          );
        }
      }

      if (raw.value < spec.min || raw.value > spec.max) {
        addError(
          BINARY_ERROR_CODES.OUT_OF_RANGE,
          field,
          `${field}=${raw.value} 超出 ${spec.min}–${spec.max} ${spec.unit} 的允许范围；未执行 clamp。`,
          { value: raw.value, min: spec.min, max: spec.max, unit: spec.unit },
        );
        continue;
      }

      const gridPosition = (raw.value - spec.min) / spec.step;
      if (Math.abs(gridPosition - Math.round(gridPosition)) > STEP_TOLERANCE) {
        addError(
          BINARY_ERROR_CODES.STEP_MISMATCH,
          field,
          `${field}=${raw.value} 不符合 ${spec.min}–${spec.max} 内 ${spec.step} ${spec.unit} 的步长。`,
          { value: raw.value, min: spec.min, max: spec.max, step: spec.step, unit: spec.unit },
        );
        continue;
      }

      if (field === 'distance') {
        const role = distanceRole(source, raw);
        if (role !== null && !SEPARATION_ROLES.has(role)) {
          addError(
            BINARY_ERROR_CODES.AMBIGUOUS_DISTANCE,
            'distance',
            `distance 的语义 ${displayValue(role)} 不是两星中心间距；`
              + '请先澄清它是中心间距 d，还是单星轨道半径 r1/r2。',
            { role, expected: 'center_separation' },
          );
        }
      }

      params[field] = raw.value;
    }
  }

  if (errors.length) {
    const result = { ok: false, params: null, errors };
    if (throwOnError) {
      const first = errors[0];
      throw new BinaryParameterError(first.code, first.message, {
        field: first.field,
        details: first,
        errors,
      });
    }
    return result;
  }

  return { ok: true, params, errors: [] };
}

/** 严格校验并返回归一化数值；失败抛 BinaryParameterError。 */
export function assertValidBinaryParams(input, options = {}) {
  const result = validateBinaryParams(input, { ...options, throwOnError: true });
  return result.params;
}

/**
 * 立即计算双星解析轨道，不读取时钟、不等待动画、不产生 DOM 副作用。
 *
 * @param {{m1:number, m2:number, distance:number}} input 质量 solar_mass，间距 au。
 * @returns {{
 *   radius1:number, radius2:number, radius1M:number, radius2M:number,
 *   period:number, angularVelocity:number, radiusRatio:number,
 *   totalMass:number, totalMassKg:number, provenance:'client_simulation'
 * }} radius1/radius2 的单位为 au；period 为 s；angularVelocity 为 rad/s。
 */
export function computeBinaryOrbit(input, options = {}) {
  const { m1, m2, distance } = assertValidBinaryParams(input, options);
  const { G, AU, SOLAR_MASS_KG } = BINARY_PHYSICAL_CONSTANTS;

  const m1Kg = m1 * SOLAR_MASS_KG;
  const m2Kg = m2 * SOLAR_MASS_KG;
  const totalMass = m1 + m2;
  const totalMassKg = m1Kg + m2Kg;
  const distanceM = distance * AU;

  // 与原 M6 相同的运算顺序：先在 SI 下求半径，再换算回 au。
  const radius1M = (distanceM * m2Kg) / totalMassKg;
  const radius2M = (distanceM * m1Kg) / totalMassKg;
  const angularVelocity = Math.sqrt((G * totalMassKg) / distanceM ** 3);
  const period = (2 * Math.PI) / angularVelocity;

  return {
    m1,
    m2,
    distance,
    distanceM,
    radius1: radius1M / AU,
    radius2: radius2M / AU,
    radius1Au: radius1M / AU,
    radius2Au: radius2M / AU,
    radius1M,
    radius2M,
    period,
    angularVelocity,
    radiusRatio: radius1M / radius2M,
    totalMass,
    totalMassKg,
    provenance: BINARY_PROVENANCE,
    model: 'circular_two_body',
  };
}
