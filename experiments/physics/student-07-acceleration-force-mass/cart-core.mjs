/**
 * 探究加速度与力、质量的关系 —— 纯计算核心。
 *
 * 本文件不依赖 DOM、THREE 或网络。质量单位固定为 kg，角度单位为度。
 * 页面原有的 m / mPrime / theta / mu / fric / n 别名也按上述单位解释；
 * 克与千克的换算必须由调用方完成，模块不会猜测或自动换算质量单位。
 */

export const EXPERIMENT_ID = 'physics.student-07-acceleration-force-mass';
export const DEFAULT_SEED = 20261205;

export const CART_CONSTANTS = Object.freeze({
  G: 9.8,
  F_MAINS: 50,
  T_DOT: 1 / 50,
  T_REL: 0.3,
  STOP_X: 0.7,
  T_RUN_MAX: 2.0,
  V_PUSH: 0.3,
  SIGMA_DOT: 0.00015,
  SIGMA_READ: 0.0002,
  SIGMA_ALIGN: 0.0003,
  DOT_R: 0.0007,
  MAX_DOTS: 220,
  MAX_COUNTING_POINTS: 7,
  MIN_COUNTING_POINT_SPACING: 0.001,
  HIGH_ACCELERATION: 2.5,
  MOTION_THRESHOLD: 0.005,
});

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
};

export const CART_PARAM_SCHEMA = deepFreeze({
  stage: {
    type: 'enum', values: ['balance', 'force', 'mass'], default: 'force',
    description: 'balance=平衡摩擦力；force=探究 a 与 F；mass=探究 a 与 m。',
  },
  cartMass: {
    type: 'number', unit: 'kg', min: 0.15, max: 0.45, step: 0.05, default: 0.2,
    label: '小车质量', aliases: ['m'],
  },
  hangerMass: {
    type: 'number', unit: 'kg', min: 0.01, max: 0.1, step: 0.005, default: 0.05,
    label: '槽码质量', aliases: ['mPrime'],
    balanceDefault: 0, balanceZeroAllowed: true,
  },
  rampAngle: {
    type: 'number', unit: 'degree', min: 0, max: 5, step: 0.1, default: 0,
    label: '木板垫高角', aliases: ['theta'],
  },
  frictionCoefficient: {
    type: 'number', unit: 'dimensionless', min: 0.02, max: 0.15, step: 0.01, default: 0.05,
    label: '动摩擦因数', aliases: ['mu'], fixedByDefault: true, advanced: true, uiEditable: true,
  },
  tapeResistance: {
    type: 'number', unit: 'N', min: 0, max: 0.1, step: 0.01, default: 0.02,
    label: '纸带阻力', aliases: ['fric'], fixedByDefault: true, advanced: true, uiEditable: true,
  },
  countInterval: {
    type: 'integer', unit: 'dots', allowed: [2, 4, 5, 10], default: 5,
    label: '每隔多少个原始点取一个计数点', aliases: ['n', 'countingInterval'],
  },
  seed: {
    type: 'integer', unit: 'uint32', min: 0, max: 4294967295, step: 1, default: DEFAULT_SEED,
    label: '伪随机数种子',
  },
  readMode: {
    type: 'enum', values: ['seg', 'cum'], default: 'seg',
    description: 'seg=逐段测量；cum=累积测量。仅 read 模式生效。', aliases: ['read'],
  },
  measurementMode: {
    type: 'enum', values: ['read', 'ideal'], default: 'read',
    description: 'read=带打点抖动、估读与对齐误差；ideal=理想读数。', aliases: ['mode'],
  },
});

export const CART_DEFAULTS = Object.freeze(Object.fromEntries(
  Object.entries(CART_PARAM_SCHEMA).map(([key, def]) => [key, def.default]),
));

/** 重复试验时，除本阶段研究变量外，以下条件也必须保持不变。 */
export const TRIAL_CONTROLLED_FIELDS = deepFreeze({
  force: ['cartMass', 'rampAngle', 'frictionCoefficient', 'tapeResistance', 'countInterval'],
  mass: ['hangerMass', 'rampAngle', 'frictionCoefficient', 'tapeResistance', 'countInterval'],
  balance: ['cartMass', 'hangerMass', 'frictionCoefficient', 'tapeResistance', 'countInterval'],
});

const STUDY_VARIABLE = Object.freeze({ force: 'hangerMass', mass: 'cartMass', balance: null });
const PARAM_KEYS = Object.keys(CART_PARAM_SCHEMA);
const CANONICAL_KEYS = new Set([...PARAM_KEYS, 'ideal', 'runId']);
const ALIAS_TO_CANONICAL = Object.freeze({
  m: 'cartMass',
  mPrime: 'hangerMass',
  theta: 'rampAngle',
  mu: 'frictionCoefficient',
  fric: 'tapeResistance',
  n: 'countInterval',
  countingInterval: 'countInterval',
  read: 'readMode',
  mode: 'measurementMode',
});
const GRAM_FIELDS = Object.freeze({
  cartMassG: 'cartMass', cartMassGrams: 'cartMass',
  hangerMassG: 'hangerMass', hangerMassGrams: 'hangerMass',
});

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const nearlyEqual = (a, b) => Math.abs(a - b) <= 1e-10;
const STEP_QUOTIENT_EPSILON = 1e-9;
const snakeUpper = (name) => name.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase();

function issue(code, field, message, details = {}) {
  return { code, field, message, details };
}

function validationFailure(errors, runId = null) {
  const error = errors[0] || issue('INVALID_PARAMETERS', null, '参数无效。');
  return {
    ok: false,
    runId,
    params: null,
    error,
    errors,
    accelerationModel: null,
    accelerationByDifference: null,
    accelerationByFit: null,
    accelerationByDifferenceReason: error,
    accelerationByFitReason: error,
    unavailableReasons: {
      accelerationByDifference: error,
      accelerationByFit: error,
    },
    countingPoints: { count: 0, intervals: 0, timeStepSeconds: null, indices: [], note: null },
    stopReason: null,
    notes: [],
    warnings: [],
    source: 'client_simulation',
    sourceLabel: '客户端仿真',
  };
}

export class CartParameterError extends Error {
  constructor(errors) {
    const list = Array.isArray(errors) ? errors : [errors];
    super(list[0]?.message || '小车实验参数无效');
    this.name = 'CartParameterError';
    this.code = list[0]?.code || 'INVALID_PARAMETERS';
    this.field = list[0]?.field || null;
    this.details = list[0]?.details || {};
    this.errors = list;
  }
}

export function gramsToKilograms(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError('gramsToKilograms 需要有限数值，单位为 g。');
  }
  return value / 1000;
}

export function kilogramsToGrams(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError('kilogramsToGrams 需要有限数值，单位为 kg。');
  }
  return value * 1000;
}

function normalizeAliases(input, errors) {
  const raw = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    errors.push(issue('INVALID_INPUT', null, '输入必须是参数对象，质量使用 kg、角度使用度。'));
    return { raw };
  }

  for (const [key, value] of Object.entries(input)) {
    if (Object.hasOwn(GRAM_FIELDS, key)) {
      const field = GRAM_FIELDS[key];
      errors.push(issue(
        'MASS_UNIT_MUST_BE_KG', field,
        `${key} 是以克为单位的质量字段；核心只接受 kg，请先用 gramsToKilograms 换算后传入 ${field}。`,
        { receivedField: key, canonicalField: field, conversion: 'kg = g / 1000' },
      ));
      continue;
    }

    let canonical = key;
    if (Object.hasOwn(ALIAS_TO_CANONICAL, key)) canonical = ALIAS_TO_CANONICAL[key];
    if (!CANONICAL_KEYS.has(key) && !Object.hasOwn(ALIAS_TO_CANONICAL, key)) {
      errors.push(issue('UNKNOWN_PARAMETER', key, `未知参数 ${key}。`, { allowed: [...CANONICAL_KEYS, ...Object.keys(ALIAS_TO_CANONICAL)] }));
      continue;
    }

    if (Object.hasOwn(raw, canonical) && !Object.is(raw[canonical], value)) {
      errors.push(issue(
        'CONFLICTING_PARAMETER_ALIASES', canonical,
        `${key} 与 ${canonical} 的值不一致；请只保留一个，或令二者相同。`,
        { fields: [canonical, key], values: [raw[canonical], value] },
      ));
      continue;
    }
    raw[canonical] = value;
  }

  if (Object.hasOwn(raw, 'ideal')) {
    const ideal = raw.ideal;
    if (typeof ideal !== 'boolean') {
      errors.push(issue('INVALID_MEASUREMENT_MODE', 'ideal', 'ideal 必须是布尔值。', { received: ideal }));
    } else {
      const mode = ideal ? 'ideal' : 'read';
      if (raw.measurementMode !== undefined && raw.measurementMode !== mode) {
        errors.push(issue(
          'CONFLICTING_MEASUREMENT_MODE', 'measurementMode',
          'ideal 与 measurementMode/mode 指定的读数模式冲突。',
          { ideal, measurementMode: raw.measurementMode },
        ));
      }
      raw.measurementMode = mode;
    }
    delete raw.ideal;
  }

  return { raw };
}

function validateNumberField(field, value, def, errors) {
  const base = snakeUpper(field);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    errors.push(issue('INVALID_NUMBER', field, `${def.label || field}必须是有限数值，单位：${def.unit}。`, { received: value, unit: def.unit }));
    return false;
  }

  if (value < def.min || value > def.max) {
    errors.push(issue(
      `${base}_OUT_OF_RANGE`, field,
      `${def.label || field}=${value} 超出允许范围 [${def.min}, ${def.max}] ${def.unit}；不会自动截断或 clamp。`,
      { received: value, unit: def.unit, min: def.min, max: def.max, step: def.step, clamped: false },
    ));
    return false;
  }

  const quotient = (value - def.min) / def.step;
  const nearest = Math.round(quotient);
  if (!Number.isFinite(quotient) || Math.abs(quotient - nearest) > STEP_QUOTIENT_EPSILON) {
    errors.push(issue(
      `${base}_STEP_MISMATCH`, field,
      `${def.label || field}=${value} 不符合步长 ${def.step} ${def.unit}（范围 ${def.min}–${def.max}）。`,
      { received: value, unit: def.unit, min: def.min, max: def.max, step: def.step, nearestValid: def.min + nearest * def.step },
    ));
    return false;
  }
  return true;
}

function validateFieldValue(field, value, errors) {
  const def = CART_PARAM_SCHEMA[field];
  if (field === 'stage') {
    if (!def.values.includes(value)) {
      errors.push(issue('INVALID_STAGE', 'stage', `stage 必须是 ${def.values.join(' | ')}。`, { received: value, allowed: def.values }));
      return false;
    }
    return true;
  }
  if (field === 'countInterval') {
    if (!Number.isInteger(value) || !def.allowed.includes(value)) {
      errors.push(issue('INVALID_COUNT_INTERVAL', field, `countInterval 只能是 ${def.allowed.join(', ')}。`, { received: value, allowed: def.allowed }));
      return false;
    }
    return true;
  }
  if (field === 'seed') {
    if (!Number.isInteger(value) || value < def.min || value > def.max) {
      errors.push(issue('INVALID_SEED', 'seed', `seed 必须是 ${def.min}–${def.max} 之间的整数；不会静默截断。`, { received: value, min: def.min, max: def.max }));
      return false;
    }
    return true;
  }
  if (field === 'readMode' || field === 'measurementMode') {
    if (!def.values.includes(value)) {
      errors.push(issue(
        field === 'readMode' ? 'INVALID_READ_MODE' : 'INVALID_MEASUREMENT_MODE',
        field, `${field} 必须是 ${def.values.join(' | ')}。`, { received: value, allowed: def.values },
      ));
      return false;
    }
    return true;
  }
  return validateNumberField(field, value, def, errors);
}

function normalizeAndValidate(input, options = {}, depth = 0) {
  const errors = [];
  const { raw } = normalizeAliases(input, errors);

  // 运行时 options 是显式覆盖层；不会反向修改调用方传入的对象。
  if (options.mode !== undefined) raw.measurementMode = options.mode;
  if (options.measurementMode !== undefined) raw.measurementMode = options.measurementMode;
  if (options.ideal !== undefined) raw.measurementMode = options.ideal ? 'ideal' : 'read';
  if (options.read !== undefined) raw.readMode = options.read;
  if (options.readMode !== undefined) raw.readMode = options.readMode;

  let baseline = null;
  if (depth === 0 && options.baseline != null) {
    const baselineInput = options.baseline && typeof options.baseline === 'object' && options.baseline.params
      ? options.baseline.params
      : options.baseline;
    const baseResult = normalizeAndValidate(baselineInput, {
      requireExplicitStudyVariables: false,
      allowAdvancedParameters: options.allowAdvancedParameters,
      baseline: null,
    }, depth + 1);
    if (!baseResult.ok) {
      errors.push(issue('INVALID_BASELINE', 'baseline', 'baseline 不是有效的小车参数或计算结果。', {
        errors: baseResult.errors,
      }));
    } else {
      baseline = baseResult.value;
    }
  }

  const rawStage = raw.stage;
  let stage = rawStage;
  if (stage === undefined) stage = baseline?.stage || CART_DEFAULTS.stage;
  const stageValid = validateFieldValue('stage', stage, errors);
  const inherit = baseline && stageValid && (rawStage === undefined || rawStage === baseline.stage);

  if (baseline && rawStage !== undefined && rawStage !== baseline.stage) {
    errors.push(issue(
      'STAGE_MISMATCH', 'stage',
      `重复试验必须沿用 baseline 的阶段 ${baseline.stage}，不能切换到 ${rawStage}。`,
      { expected: baseline.stage, actual: rawStage },
    ));
  }

  const studyField = stageValid ? STUDY_VARIABLE[stage] : null;
  const requireStudy = options.requireExplicitStudyVariables !== false;
  if (requireStudy && studyField && raw[studyField] === undefined) {
    errors.push(issue(
      'MISSING_STUDY_VARIABLE', studyField,
      `stage=${stage} 必须显式提供研究变量 ${studyField}，不能用默认值或 baseline 冒充本次测量。`,
      { stage, variable: studyField, supplied: false },
    ));
  }

  const value = { stage };
  for (const field of PARAM_KEYS) {
    if (field === 'stage') continue;
    const def = CART_PARAM_SCHEMA[field];
    let fieldValue = raw[field];

    if (fieldValue === undefined) {
      if (inherit && baseline[field] !== undefined && field !== studyField) {
        fieldValue = baseline[field];
      } else {
        fieldValue = stage === 'balance' && field === 'hangerMass'
          ? def.balanceDefault
          : def.default;
      }
    }

    // 显式 null 对研究变量而言是“缺少本次研究变量”，而不是悄悄填默认值。
    if (field === studyField && fieldValue == null) {
      if (!errors.some((e) => e.code === 'MISSING_STUDY_VARIABLE' && e.field === field)) {
        errors.push(issue('MISSING_STUDY_VARIABLE', field, `stage=${stage} 缺少研究变量 ${field}。`, {
          stage, variable: field, supplied: fieldValue,
        }));
      }
      continue;
    }

    if (stage === 'balance' && field === 'hangerMass') {
      // 0 表示该阶段实际不挂槽码，是通用 0.010 kg 下限的阶段特例。
      if (fieldValue === 0) {
        value[field] = 0;
        continue;
      }
      if (fieldValue > 0) {
        errors.push(issue(
          'BALANCE_HANGER_MASS_CONFLICT', 'hangerMass',
          '平衡摩擦力阶段不系细绳、不挂槽码；hangerMass 必须为 0（或省略）。页面内部保留的下次实验预设不会作为本阶段参数。',
          { stage, hangerMass: fieldValue, expected: 0 },
        ));
        // 继续执行通用范围/步长校验，使越界值同时得到精确字段错误。
      }
    }

    validateFieldValue(field, fieldValue, errors);
    value[field] = fieldValue;
  }

  if (!options.allowAdvancedParameters) {
    for (const field of ['frictionCoefficient', 'tapeResistance']) {
      if (!nearlyEqual(value[field], CART_DEFAULTS[field])) {
        errors.push(issue(
          'ADVANCED_PARAMETER_LOCKED', field,
          `${field} 是固定实验条件，Agent/外部调用默认必须保持默认值 ${CART_DEFAULTS[field]}；如确需扩展，请显式传 options.allowAdvancedParameters=true。`,
          {
            field, received: value[field], fixedValue: CART_DEFAULTS[field],
            allowedRange: [CART_PARAM_SCHEMA[field].min, CART_PARAM_SCHEMA[field].max],
          },
        ));
      }
    }
  }

  if (baseline && stageValid && baseline.stage === stage) {
    for (const field of TRIAL_CONTROLLED_FIELDS[stage]) {
      if (value[field] === undefined || baseline[field] === undefined) continue;
      const same = typeof value[field] === 'number'
        ? nearlyEqual(value[field], baseline[field])
        : value[field] === baseline[field];
      if (!same) {
        errors.push(issue(
          'CONTROL_VARIABLE_CHANGED', field,
          `stage=${stage} 的重复试验只允许改变研究变量 ${studyField}；${field} 必须与 baseline 保持不变。`,
          { field, expected: baseline[field], actual: value[field], allowedVariable: studyField },
        ));
      }
    }
  }

  if (errors.length) return { ok: false, errors, value: null };
  return { ok: true, errors: [], value };
}

/** 只校验并返回规范化参数；失败时 value=null、errors 为结构化数组。 */
export function validateCartParams(input = {}, options = {}) {
  return normalizeAndValidate(input, options, 0);
}

/** 校验失败时抛出带 code/field/details/errors 的 CartParameterError。 */
export function parseCartParams(input = {}, options = {}) {
  const result = validateCartParams(input, options);
  if (!result.ok) throw new CartParameterError(result.errors);
  return result.value;
}

/** 返回一份所有字段均显式给出的默认输入，便于调用方按需修改。 */
export function createDefaultCartInput(stage = 'force') {
  if (!CART_PARAM_SCHEMA.stage.values.includes(stage)) {
    throw new CartParameterError([issue('INVALID_STAGE', 'stage', '未知实验阶段。', { allowed: CART_PARAM_SCHEMA.stage.values })]);
  }
  return {
    ...CART_DEFAULTS,
    stage,
    hangerMass: stage === 'balance' ? 0 : CART_DEFAULTS.hangerMass,
  };
}

export function balanceAngle(params) {
  const cartMass = params.cartMass;
  const mu = params.frictionCoefficient;
  const fric = params.tapeResistance;
  if (!(cartMass > 0)) throw new TypeError('balanceAngle 需要正数 cartMass（kg）。');
  const R = Math.hypot(1, mu);
  const phi = Math.atan(mu);
  const ratio = fric / (cartMass * CART_CONSTANTS.G * R);
  const clamped = Math.min(1, Math.max(-1, ratio));
  return (phi + Math.asin(clamped)) * RAD_TO_DEG;
}

export const xAtRun = (r, t) => {
  const tau = t - CART_CONSTANTS.T_REL;
  if (tau <= 0) return 0;
  return Math.min(CART_CONSTANTS.STOP_X, r.v0 * tau + 0.5 * r.a * tau * tau);
};

export const vAtRun = (r, t) => {
  const tau = t - CART_CONSTANTS.T_REL;
  return tau <= 0 ? 0 : Math.max(0, r.v0 + r.a * tau);
};

/** mulberry32；页面程序化木纹与实验点迹共用同一确定性随机实现。 */
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rng) {
  const u = Math.max(1e-12, rng());
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function computeMotion(p, notes, warnings) {
  const { G, T_REL, STOP_X, T_RUN_MAX, V_PUSH } = CART_CONSTANTS;
  const theta = p.rampAngle * DEG_TO_RAD;
  const down = p.cartMass * G * Math.sin(theta);
  const resist = p.frictionCoefficient * p.cartMass * G * Math.cos(theta) + p.tapeResistance;

  let a = 0;
  let v0 = 0;
  let tRun = 1;
  let tHit = Infinity;
  let tStop = Infinity;
  let rawAcceleration = 0;
  let stopReason;

  if (p.stage === 'balance') {
    v0 = V_PUSH;
    a = (down - resist) / p.cartMass;
    rawAcceleration = a;

    if (Math.abs(a) < 1e-4) {
      tRun = STOP_X / v0;
      tHit = tRun;
      stopReason = 'block';
    } else {
      const A = 0.5 * a;
      const B = v0;
      const C = -STOP_X;
      const disc = B * B - 4 * A * C;
      tHit = disc >= 0 ? (-B + Math.sqrt(disc)) / (2 * A) : Infinity;
      tStop = a < 0 ? -v0 / a : Infinity;
      tRun = Math.min(tHit, tStop, T_RUN_MAX);

      if (tStop < tHit) {
        const text = '阻力大于下滑力，小车减速停下：增大垫高角 θ。';
        notes.push(text);
        warnings.push({ code: 'BALANCE_DECELERATES', message: text });
      }
      if (tHit <= tStop && tHit <= T_RUN_MAX) stopReason = 'block';
      else if (tStop <= tHit && tStop <= T_RUN_MAX) stopReason = 'stopped';
      else stopReason = 'max_duration';
    }
  } else {
    rawAcceleration = (p.hangerMass * G + down - resist) / (p.cartMass + p.hangerMass);
    a = rawAcceleration;
    if (a <= CART_CONSTANTS.MOTION_THRESHOLD) {
      a = 0;
      tRun = 1.0;
      stopReason = 'insufficient_motion';
      const text = '拉力不足以克服阻力，小车不会运动：增大槽码质量或减小摩擦、纸带阻力。';
      notes.push(text);
      warnings.push({
        code: 'INSUFFICIENT_MOTION', message: text,
        details: { rawModelAcceleration: rawAcceleration, threshold: CART_CONSTANTS.MOTION_THRESHOLD },
      });
    } else {
      tHit = Math.sqrt(2 * STOP_X / a);
      tRun = Math.min(tHit, T_RUN_MAX);
      if (tHit > T_RUN_MAX) {
        stopReason = 'max_duration';
        const text = `加速度很小，${T_RUN_MAX.toFixed(0)} s 内小车还没到挡块，纸带只记录前 ${T_RUN_MAX.toFixed(0)} s。`;
        notes.push(text);
        warnings.push({ code: 'MAX_DURATION', message: text, details: { maxDurationSeconds: T_RUN_MAX } });
      } else {
        stopReason = 'block';
      }
    }

    if (p.hangerMass > p.cartMass / 5) {
      const text = '槽码质量 m′ 不再远小于小车质量 m：把 m′g 当拉力会偏大，a-F 图线末端会向下弯曲。';
      notes.push(text);
      warnings.push({
        code: 'HANGER_MASS_APPROXIMATION_LIMIT', message: text,
        details: { hangerToCartMassRatio: p.hangerMass / p.cartMass, threshold: 0.2 },
      });
    }
  }

  if (a > CART_CONSTANTS.HIGH_ACCELERATION) {
    const text = '加速度偏大，纸带上的点会很稀疏，来不及取足 7 个计数点。';
    notes.push(text);
    warnings.push({ code: 'HIGH_ACCELERATION_SPARSE_DOTS', message: text });
  }

  return {
    a, v0, tRun,
    T: T_REL + tRun,
    rawAcceleration,
    stopReason,
    stopDetails: {
      reason: stopReason,
      timeToBlockSeconds: Number.isFinite(tHit) ? tHit : null,
      timeToRestSeconds: Number.isFinite(tStop) ? tStop : null,
      maxDurationSeconds: T_RUN_MAX,
      motionDurationSeconds: tRun,
      totalRecordDurationSeconds: T_REL + tRun,
      stopPositionMeters: stopReason === 'block' ? STOP_X : null,
    },
  };
}

function buildDots(r, ideal) {
  const rng = makeRng(r.seed);
  // 第二个 RNG 只管墨点外观；保持独立，避免改变位置/测量随机序列。
  const rng2 = makeRng(r.seed ^ 0x51ed270b);
  const N = Math.floor(r.T / CART_CONSTANTS.T_DOT + 1e-9);
  const dots = [];
  for (let k = 0; k <= N; k++) {
    const tk = k * CART_CONSTANTS.T_DOT + (ideal ? 0 : CART_CONSTANTS.SIGMA_DOT * gauss(rng));
    dots.push({
      k,
      t: tk,
      s: xAtRun(r, tk),
      z: (rng2() - 0.5) * 0.003,
      r: 0.8 + rng2() * 0.5,
    });
  }
  return dots;
}

/** 从原始点迹选择最多 7 个计数点，返回原始点下标。 */
export function selectCountingPointIndices(dots, countInterval) {
  const d = Array.isArray(dots) ? dots : [];
  const n = countInterval;
  if (!d.length) return [];
  let kStart = d.length - 1;
  for (let k = 1; k < d.length; k++) {
    if (d[k].s - d[k - 1].s >= CART_CONSTANTS.MIN_COUNTING_POINT_SPACING) {
      kStart = k;
      break;
    }
  }
  const k0 = Math.min(kStart + 2, d.length - 1);
  const cps = [];
  for (let j = 0; j < CART_CONSTANTS.MAX_COUNTING_POINTS; j++) {
    const k = k0 + j * n;
    if (k > d.length - 1) break;
    cps.push(k);
  }
  return cps;
}

function measureDots(r, cps, readMode, ideal) {
  const rng = makeRng(r.seed ^ 0x9e3779b9);
  const P = cps.map((k) => r.dots[k].s);
  const xs = [];
  let cum = null;

  if (ideal) {
    for (let i = 1; i < P.length; i++) xs.push(P[i] - P[i - 1]);
    cum = P.slice();
  } else if (readMode === 'cum') {
    const rd = P.map((p) => Math.round((p + CART_CONSTANTS.SIGMA_READ * gauss(rng)) * 1e4) / 1e4);
    for (let i = 1; i < rd.length; i++) xs.push(rd[i] - rd[i - 1]);
    cum = rd;
  } else {
    for (let i = 1; i < P.length; i++) {
      xs.push(Math.round((
        P[i] - P[i - 1]
        + CART_CONSTANTS.SIGMA_ALIGN * gauss(rng)
        + CART_CONSTANTS.SIGMA_READ * gauss(rng)
      ) * 1e4) / 1e4);
    }
    cum = null;
  }
  return { xs, cum };
}

/**
 * 对已经测得的相邻计数点位移做逐差法和 v-t 最小二乘拟合。
 *
 * @param {number[]} xs 相邻计数点间位移（m），长度 = 计数点数 - 1。
 * @param {number} timeStepSeconds 相邻计数点时间 T（s）。
 * @param {number|null} modelAcceleration 模型加速度，仅用于相对偏差；不参与实测值计算。
 * @param {object} [options]
 * @param {number|null} [options.countingPointCount] 实际计数点数；省略时按 xs.length+1 推断。
 * @returns {{res: object, unavailableReasons: object}}
 */
export function analyzeSegments(xs, timeStepSeconds, modelAcceleration = 0, options = {}) {
  const segments = Array.isArray(xs) ? xs : [];
  const T = timeStepSeconds;
  const m = segments.length;
  const countingPointCount = Number.isInteger(options.countingPointCount)
    ? options.countingPointCount
    : m + 1;
  const res = {
    T, m, vs: [], dxs: [], aDiff: null, aFit: null,
    vFit0: null, r2: null, k: 0, s1: 0, s2: 0, aTrue: modelAcceleration,
  };
  const unavailableReasons = { accelerationByDifference: null, accelerationByFit: null };

  if (typeof T !== 'number' || !Number.isFinite(T) || T <= 0) {
    const reason = {
      code: 'INVALID_TIME_STEP',
      field: 'timeStepSeconds',
      message: '相邻计数点时间 T 必须是有限正数；时间步无效时不计算加速度。',
      details: { received: timeStepSeconds },
    };
    unavailableReasons.accelerationByDifference = reason;
    unavailableReasons.accelerationByFit = reason;
    return { res, unavailableReasons };
  }

  if (m < 2) {
    const reason = {
      code: 'INSUFFICIENT_COUNTING_POINTS',
      field: 'countingPoints',
      message: `只有 ${countingPointCount} 个计数点、${m} 段位移；逐差法至少需要 3 个计数点（2 段位移），不会伪造加速度。`,
      details: {
        actualCountingPoints: countingPointCount,
        actualSegments: m,
        requiredCountingPointsForDifference: 3,
        requiredSegmentsForDifference: 2,
        requiredCountingPointsForFit: 4,
        requiredSegmentsForFit: 3,
      },
    };
    unavailableReasons.accelerationByDifference = reason;
    unavailableReasons.accelerationByFit = reason;
    return { res, unavailableReasons };
  }

  for (let j = 1; j < m; j++) {
    res.vs.push({ j, t: j * T, v: (segments[j - 1] + segments[j]) / (2 * T) });
  }
  for (let j = 0; j < m - 1; j++) res.dxs.push(segments[j + 1] - segments[j]);

  const k = Math.floor(m / 2);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < k; i++) {
    s1 += segments[i];
    s2 += segments[m - k + i];
  }
  res.k = k;
  res.s1 = s1;
  res.s2 = s2;
  res.aDiff = (s2 - s1) / (k * (m - k) * T * T);

  const n = res.vs.length;
  if (n < 2) {
    unavailableReasons.accelerationByFit = {
      code: 'INSUFFICIENT_VELOCITY_SAMPLES',
      field: 'countingPoints',
      message: `v-t 拟合至少需要 2 个瞬时速度；当前只有 ${n} 个。至少需要 4 个计数点（3 段位移）。`,
      details: {
        actualCountingPoints: countingPointCount,
        actualSegments: m,
        velocitySamples: n,
        requiredVelocitySamples: 2,
        requiredCountingPointsForFit: 4,
      },
    };
  } else {
    let st = 0;
    let sv = 0;
    let stt = 0;
    let stv = 0;
    for (const p of res.vs) {
      st += p.t;
      sv += p.v;
      stt += p.t * p.t;
      stv += p.t * p.v;
    }
    const den = n * stt - st * st;
    if (den <= 1e-12) {
      unavailableReasons.accelerationByFit = {
        code: 'DEGENERATE_V_T_FIT',
        field: 'countInterval',
        message: 'v-t 拟合的时间设计退化，无法唯一确定斜率；不会把它伪报为 0。',
        details: { denominator: den },
      };
    } else {
      res.aFit = (n * stv - st * sv) / den;
      res.vFit0 = (sv - res.aFit * st) / n;
      let ssr = 0;
      let sst = 0;
      const vm = sv / n;
      for (const p of res.vs) {
        const e = p.v - (res.vFit0 + res.aFit * p.t);
        ssr += e * e;
        sst += (p.v - vm) * (p.v - vm);
      }
      res.r2 = sst > 1e-12 ? 1 - ssr / sst : 1;
    }
  }

  res.errA = Math.abs(modelAcceleration) > 0.05 && res.aDiff != null
    ? (res.aDiff - modelAcceleration) / modelAcceleration * 100
    : null;
  return { res, unavailableReasons };
}

function normalizeRunId(runId) {
  if (runId === undefined || runId === null) return { ok: true, value: null };
  if (typeof runId === 'string' || (typeof runId === 'number' && Number.isFinite(runId))) {
    return { ok: true, value: runId };
  }
  return {
    ok: false,
    error: issue('INVALID_RUN_ID', 'runId', 'runId 必须是字符串、有限数值、null 或省略。', { received: runId }),
  };
}

/**
 * 计算一次实验。参数错误以 { ok:false, error, errors } 返回，不做 clamp。
 *
 * @param {object} input 规范化字段或模块中声明的旧字段别名；质量 kg、角度度。
 * @param {object} [options]
 * @param {'read'|'ideal'} [options.mode] 覆盖读数模式。
 * @param {'seg'|'cum'} [options.readMode] 覆盖长度测量方式。
 * @param {boolean} [options.ideal] options.mode 的布尔形式。
 * @param {string|number} [options.runId] 外部运行 ID，优先于 input.runId。
 * @param {object} [options.baseline] 上一次参数或完整成功结果；提供后校验控制变量。
 * @param {boolean} [options.requireExplicitStudyVariables=true] force 必须显式给 hangerMass，mass 必须显式给 cartMass。
 * @param {boolean} [options.allowAdvancedParameters=false] 是否允许修改默认固定的 μ 与纸带阻力；原页面适配器传 true。
 * @returns {object} 成功结果或结构化失败结果。
 */
export function computeCartRun(input = {}, options = {}) {
  const runIdInput = options.runId !== undefined ? options.runId : input?.runId;
  const runIdCheck = normalizeRunId(runIdInput);
  const validation = validateCartParams(input, options);

  if (!validation.ok || !runIdCheck.ok) {
    const errors = [...validation.errors];
    if (!runIdCheck.ok) errors.push(runIdCheck.error);
    const failedRunId = runIdCheck.ok ? runIdCheck.value : runIdInput;
    return validationFailure(errors, failedRunId);
  }

  const p = validation.value;
  const notes = [];
  const warnings = [];
  const motion = computeMotion(p, notes, warnings);
  const r = {
    stage: p.stage,
    m: p.cartMass,
    mPrime: p.hangerMass,
    theta: p.rampAngle,
    mu: p.frictionCoefficient,
    fric: p.tapeResistance,
    n: p.countInterval,
    seed: p.seed,
    notes,
    ...motion,
  };

  const ideal = p.measurementMode === 'ideal';
  r.dots = buildDots(r, ideal);
  r.cps = selectCountingPointIndices(r.dots, p.countInterval);
  r.cpNote = r.cps.length < CART_CONSTANTS.MAX_COUNTING_POINTS
    ? `纸带长度不足，只取到 ${r.cps.length} 个计数点（${Math.max(0, r.cps.length - 1)} 段位移）。`
    : '';
  if (r.cpNote) {
    warnings.push({
      code: 'INSUFFICIENT_COUNTING_POINTS',
      message: r.cpNote,
      details: {
        count: r.cps.length,
        intervals: Math.max(0, r.cps.length - 1),
        expectedMaxCount: CART_CONSTANTS.MAX_COUNTING_POINTS,
      },
    });
  }

  const measured = measureDots(r, r.cps, p.readMode, ideal);
  r.xs = measured.xs;
  r.cum = measured.cum;
  const analysisResult = analyzeSegments(
    r.xs,
    p.countInterval * CART_CONSTANTS.T_DOT,
    r.a,
    { countingPointCount: r.cps.length },
  );
  r.res = analysisResult.res;

  const hangerApproximation = p.stage === 'balance'
    ? {
      used: false,
      message: '平衡摩擦力阶段不系细绳、不挂槽码。',
      hangerToCartMassRatio: 0,
      exceededOneFifth: false,
    }
    : {
      used: true,
      assumedTension: 'hanger_weight',
      condition: 'hangerMass << cartMass',
      message: '细绳拉力以槽码重力 m′g 近似；只有 m′ 远小于 m 时该近似才成立，否则图线末端会向下弯曲。',
      hangerToCartMassRatio: p.hangerMass / p.cartMass,
      exceededOneFifth: p.hangerMass > p.cartMass / 5,
      trueTensionFormula: 'T = hangerMass * (G - accelerationModel)',
    };

  const result = {
    ok: true,
    runId: runIdCheck.value,
    experimentId: EXPERIMENT_ID,
    source: 'client_simulation',
    sourceLabel: '客户端仿真',
    provenance: {
      kind: 'client_simulation',
      label: '客户端仿真',
      experimentId: EXPERIMENT_ID,
      simulatedPaperTape: true,
      observationUsesAnimationClock: false,
      seed: p.seed,
      measurementMode: p.measurementMode,
    },
    params: p,
    accelerationModel: r.a,
    accelerationByDifference: r.res.aDiff,
    accelerationByFit: r.res.aFit,
    accelerationByDifferenceReason: analysisResult.unavailableReasons.accelerationByDifference,
    accelerationByFitReason: analysisResult.unavailableReasons.accelerationByFit,
    unavailableReasons: analysisResult.unavailableReasons,
    countingPoints: {
      count: r.cps.length,
      intervals: Math.max(0, r.cps.length - 1),
      timeStepSeconds: p.countInterval * CART_CONSTANTS.T_DOT,
      indices: r.cps.slice(),
      maxCount: CART_CONSTANTS.MAX_COUNTING_POINTS,
      note: r.cpNote || null,
    },
    stopReason: motion.stopReason,
    stop: motion.stopDetails,
    motion: {
      initialVelocityMetersPerSecond: r.v0,
      motionDurationSeconds: r.tRun,
      totalRecordDurationSeconds: r.T,
      rawModelAcceleration: motion.rawAcceleration,
    },
    notes: notes.slice(),
    warnings,
    hangerGravityApproximation: hangerApproximation,
    measurements: {
      segmentsMeters: r.xs.slice(),
      cumulativePositionsMeters: r.cum == null ? null : r.cum.slice(),
      velocities: r.res.vs.slice(),
      displacementDifferences: r.res.dxs.slice(),
    },
    analysis: {
      ...analysisResult.res,
      unavailableReasons: analysisResult.unavailableReasons,
    },
    /** 供原页面直接 Object.assign 的旧运行对象字段；不含 done，避免覆盖播放完成状态。 */
    legacy: {
      stage: r.stage,
      m: r.m,
      mPrime: r.mPrime,
      theta: r.theta,
      mu: r.mu,
      fric: r.fric,
      n: r.n,
      seed: r.seed,
      a: r.a,
      v0: r.v0,
      tRun: r.tRun,
      T: r.T,
      notes: r.notes,
      dots: r.dots,
      cps: r.cps,
      cum: r.cum,
      xs: r.xs,
      res: r.res,
      cpNote: r.cpNote,
    },
    error: null,
    errors: [],
  };
  return result;
}

export const cartCore = Object.freeze({
  experimentId: EXPERIMENT_ID,
  constants: CART_CONSTANTS,
  schema: CART_PARAM_SCHEMA,
  defaults: CART_DEFAULTS,
  studyVariables: STUDY_VARIABLE,
  controlledFields: TRIAL_CONTROLLED_FIELDS,
});
