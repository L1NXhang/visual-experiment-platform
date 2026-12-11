/**
 * Fixed allowlist adapter for chemistry macro batch C:
 * chem-31..39 and the four independent legacy experiment pages.
 *
 * No message can supply a method name, selector, URL, expression or duration.
 * Parameter ranges mirror each page's own AF.SPEC/model defaults. Animation
 * waits are internal constants; model operations use their existing methods.
 */
import { LabRuntime } from './runtime.js';
import { validateSchemaParams } from './schema-params.js';
import { ProtocolError, ERROR_CODES } from './protocol.js';

const ADAPTER_VERSION = 1;
const configs = {};

function fail(code, message, details = null) {
  throw new ProtocolError(code, message, details ? { details } : {});
}

function ownerApi() {
  const value = window.__af;
  if (!value) fail(ERROR_CODES.NOT_READY, '化学实验模型尚未就绪');
  return value;
}

function sim() {
  const owner = ownerApi();
  const value = typeof owner.sim === 'function' ? owner.sim() : owner.sim;
  if (!value) fail(ERROR_CODES.NOT_READY, '化学实验仿真状态尚未就绪');
  return value;
}

function round(value, digits = 6) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Number(value.toFixed(digits))
    : null;
}

function paramDef(label, unit, min, max, step, defaultValue, description) {
  return {
    type: 'number', unit, min, max, step, default: defaultValue, label,
    ...(description ? { description } : {}),
  };
}

function enumDef(label, values, defaultValue, labels, description) {
  return {
    type: 'string', unit: 'dimensionless', enum: values, default: defaultValue,
    label, enumLabels: labels,
    ...(description ? { description } : {}),
  };
}

function locked(keys, predicate, message) {
  return Object.fromEntries(keys.map((key) => [key, {
    when: predicate,
    code: 'PARAMETER_LOCKED_AFTER_START',
    message,
  }]));
}

function readParam(s, internal) {
  if (internal === '@constant') return 'ammonia_phenolphthalein';
  return s.P?.[internal] ?? s.params?.[internal];
}

function mappingOf(parameterDefs, mapping) {
  return mapping || Object.fromEntries(Object.keys(parameterDefs).map((name) => [name, name]));
}

function applyOne(s, internal, value) {
  if (internal === '@constant') {
    if (value !== 'ammonia_phenolphthalein') fail('PARAMETER_UNSUPPORTED', '该页只有固定的氨+酚酞演示配方');
    return;
  }
  if (typeof s.setParam === 'function') s.setParam(internal, value);
  else if (s.P && internal in s.P) s.P[internal] = value;
  else fail('PARAMETER_UNSUPPORTED', `模型不支持参数 ${internal}`);
  const actual = readParam(s, internal);
  if (actual !== value) {
    fail('PARAM_APPLY_FAILED', `${internal} 应用后回读不一致`, { expected: value, actual });
  }
}

function syncParams() {
  if (window.AF?.Params && typeof window.AF.Params.sync === 'function') {
    window.AF.Params.sync();
  }
}

function procedureStep() {
  const modes = window.AF?.Modes;
  return modes && typeof modes.stepIndex === 'function' ? modes.stepIndex() : null;
}

function advance(seconds) {
  const api = ownerApi();
  if (typeof api.advance !== 'function') fail('ACTION_UNAVAILABLE', '页面未开放固定步进');
  api.advance(seconds);
  syncParams();
}

function waitFor(predicate, seconds = 8, step = 0.25) {
  const deadline = Math.max(0.25, seconds);
  for (let elapsed = 0; elapsed <= deadline + 1e-9; elapsed += step) {
    if (predicate()) return;
    if (elapsed < deadline) advance(Math.min(step, deadline - elapsed));
  }
  fail('ACTION_TIMEOUT', '固定动画等待结束后，目标状态仍未出现');
}

function pageAct(name, value) {
  const api = ownerApi();
  const fn = api.act || api.AF?.app?.act;
  if (typeof fn !== 'function') fail('ACTION_UNAVAILABLE', '页面未开放该实验动作');
  const modes = window.AF?.Modes;
  const oldSilent = modes?.silent;
  if (modes) modes.silent = true;
  try {
    return fn(name, value);
  } finally {
    if (modes) modes.silent = oldSilent;
  }
}

function requireState(condition, message) {
  if (!condition) fail('ACTION_PRECONDITION_FAILED', message);
}

function runModelLoop(step, done, message, maxIterations = 5000) {
  for (let i = 0; i < maxIterations && !done(); i += 1) step(i);
  if (!done()) fail('ACTION_REJECTED', message);
}

function m(unit, read, options = {}) {
  return {
    unit, read,
    precision: options.precision ?? 0.01,
    method: options.method || 'direct_client_model_state',
    nullable: options.nullable ?? false,
    ...(options.nullReasonCodes ? { nullReasonCodes: options.nullReasonCodes } : {}),
    ...(options.valueType ? { valueType: options.valueType } : {}),
    ...(options.label ? { label: options.label } : {}),
    ...(options.description ? { description: options.description } : {}),
  };
}

function unavailable(reason) {
  return { __vepUnavailable: reason };
}

function makeMeasurements(s, defs) {
  return Object.fromEntries(Object.entries(defs).map(([name, def]) => {
    const raw = def.read(s);
    const unavailableReason = raw && typeof raw === 'object' && raw.__vepUnavailable;
    const finite = !unavailableReason && typeof raw === 'number' && Number.isFinite(raw);
    const reason = unavailableReason || (raw === null ? 'VALUE_UNAVAILABLE' : null);
    return [name, {
      value: finite ? raw : null,
      unit: def.unit,
      status: finite ? 'computed' : 'unavailable',
      method: def.method,
      precision: def.precision,
      ...(!finite && reason ? { reason } : {}),
    }];
  }));
}

function measurementManifest(defs) {
  return Object.fromEntries(Object.entries(defs).map(([name, def]) => [name, {
    unit: def.unit,
    nullable: def.nullable,
    valueType: def.valueType || 'number',
    ...(def.nullReasonCodes ? { nullReasonCodes: def.nullReasonCodes } : {}),
    ...(def.label ? { label: def.label } : {}),
    ...(def.description ? { description: def.description } : {}),
    method: def.method,
  }]));
}

function baseState(s, mapping) {
  return {
    t: round(s.t ?? s.time, 3),
    phase: s.phase || null,
    procedureStep: procedureStep(),
    params: Object.fromEntries(Object.entries(mapping).map(([name, internal]) => [
      name, readParam(s, internal),
    ])),
  };
}

function register(id, config) {
  config.id = id;
  config.mapping = mappingOf(config.parameters, config.mapping);
  configs[id] = config;
}

const commonBoundary = (summary, notSupported) => ({
  summary,
  assumptions: ['数值均来自该页既有客户端模型与固定配方，不是真实实验仪器读数。'],
  notSupported: [
    '任意浓度、体积、试剂、容器连接或实验路线，除非已在参数和动作清单中列出',
    '任意 DOM/JavaScript、选择器、坐标脚本、自定义动画时长或真实设备控制',
    ...notSupported,
  ],
});

// ---------------------------------------------------------------------------
// 31 · esterification
// ---------------------------------------------------------------------------
register('chemistry.macro.31-esterification', {
  title: '乙酸的酯化反应',
  advanceSeconds: 2,
  parameters: {
    temperature: paramDef('加热温度', 'degC', 60, 160, 1, 95),
    sulfuricAcidVolume: paramDef('浓硫酸用量', 'mL', 0.5, 5, 0.1, 2),
    ethanolVolume: paramDef('乙醇用量', 'mL', 1, 8, 0.5, 3),
  },
  mapping: { temperature: 'temp', sulfuricAcidVolume: 'h2so4', ethanolVolume: 'etoh' },
  actionLabels: {
    addEthanol: '加入设定体积乙醇', addSulfuricAcid: '加入设定体积浓硫酸',
    addAceticAcid: '加入乙酸', addBoilingChips: '加入碎瓷片',
    stopperTube: '塞紧单孔塞', unstopperTube: '打开单孔塞',
    startHeating: '点燃酒精灯加热', stopHeating: '停止加热',
    placeDeliveryTubeAboveLiquid: '导管置于液面上方', placeDeliveryTubeBelowLiquid: '导管插入液面下',
    transferToSeparatingFunnel: '接收液转入分液漏斗', drainLowerLayer: '放出下层液体',
    pourUpperEsterLayer: '从上口倒出酯层',
  },
  actions: {
    addEthanol(s) { requireState(s.pourEtOH(), '乙醇已经加入'); },
    addSulfuricAcid(s) { requireState(s.pourH2SO4(), '浓硫酸已经加入'); },
    addAceticAcid(s) { requireState(s.pourHAc(), '乙酸已经加入'); },
    addBoilingChips(s) { requireState(s.addChips(), '碎瓷片已经加入'); },
    stopperTube(s) { requireState(!s.stopperOn, '单孔塞已经塞紧'); s.setStopper(true); },
    unstopperTube(s) { requireState(s.stopperOn, '单孔塞尚未塞紧'); s.setStopper(false); },
    startHeating(s) { requireState(!s.heating, '已经在加热'); s.setHeating(true); },
    stopHeating(s) { requireState(s.heating, '当前没有加热'); s.setHeating(false); },
    placeDeliveryTubeAboveLiquid(s) { s.setTubeAt('above'); },
    placeDeliveryTubeBelowLiquid(s) { s.setTubeAt('in'); },
    transferToSeparatingFunnel(s) { requireState(s.sepCharge(), '接收液不足或已转入分液漏斗'); },
    drainLowerLayer(s, { waitFor: wait }) {
      requireState(s.sepCharged && s.sepLower > 0.01, '需要先把接收液转入分液漏斗');
      pageAct('drain');
      wait(() => s.drained > 0 || s.beakerVol > 0, 8);
    },
    pourUpperEsterLayer(s, { waitFor: wait }) {
      requireState(s.sepSettled && s.sepEster > 0.01, '需要先完成分层且存在酯层');
      pageAct('esterOut');
      wait(() => s.esterOut > 0 || s.esterVol > 0, 8);
    },
  },
  measurements: {
    elapsedSeconds: m('s', (s) => s.t),
    mixtureTemperatureC: m('degC', (s) => s.vMix() > 0.01 ? s.T : unavailable('NO_REACTION_MIXTURE'), {
      nullable: true, nullReasonCodes: ['NO_REACTION_MIXTURE'],
    }),
    ethanolAddedML: m('mL', (s) => s.vEtOH),
    sulfuricAcidAddedML: m('mL', (s) => s.vH2SO4),
    aceticAcidAddedML: m('mL', (s) => s.vHAc),
    esterFormedMol: m('mol', (s) => s.formed),
    collectedEsterML: m('mL', (s) => s.recvEster),
    esterificationNetRateMolPerS: m('mol/s', (s) => s.rate),
    vaporFlowMolPerS: m('mol/s', (s) => s.flow),
    currentYieldPercent: m('%', (s) => s.yieldPct()),
    aceticAcidLostMol: m('mol', (s) => s.acidLost),
    ethyleneByproductMol: m('mol', (s) => s.ethylene),
    sodiumCarbonateRemainingMol: m('mol', (s) => s.na2co3),
    separationLowerLayerML: m('mL', (s) => s.sepLower),
    separationEsterLayerML: m('mL', (s) => s.sepEster),
    drainedLowerLayerML: m('mL', (s) => s.drained),
    pouredEsterML: m('mL', (s) => s.esterOut),
    procedureStep: m('step', () => procedureStep(), { nullable: true, nullReasonCodes: ['PROCEDURE_STEP_UNAVAILABLE'], valueType: 'integer' }),
  },
  stateExtra(s) {
    return {
      stopperOn: s.stopperOn, tubeAt: s.tubeAt, heating: s.heating,
      chips: s.chips, bumped: s.bumped, suckBack: s.suckBack,
      sepCharged: s.sepCharged, sepSettled: s.sepSettled,
    };
  },
  warnings(s) {
    return ['酯产量、挥发、暴沸、倒吸、碳酸钠中和与分液均为该页简化模型；导管插入液面下等误操作会产生模型后果。'];
  },
  boundary: commonBoundary(
    '乙醇/乙酸酯化、浓硫酸吸水与催化、蒸馏接收、碳酸钠中和及分液的宏观近似。',
    ['不模拟完整可逆反应动力学、活度、副反应网络和真实气液平衡。'],
  ),
});

// ---------------------------------------------------------------------------
// 32 · glucose / Cu(OH)2 and silver-mirror route
// ---------------------------------------------------------------------------
register('chemistry.macro.32-glucose-test', {
  title: '葡萄糖的检验',
  advanceSeconds: 1,
  parameters: {
    glucoseConcentration: paramDef('葡萄糖溶液浓度', '%', 2, 20, 0.5, 10),
    copperSulfateConcentration: paramDef('硫酸铜溶液浓度', '%', 1, 10, 0.5, 5),
    bathTemperature: paramDef('水浴温度', 'degC', 20, 90, 1, 60),
    copperHydroxideCondition: enumDef('Cu(OH)₂ 悬浊液', ['fresh', 'stale'], 'fresh', { fresh: '新制', stale: '久置' }),
    tubeBCleanliness: enumDef('试管 B 内壁', ['clean', 'dirty'], 'clean', { clean: '洁净', dirty: '未洗净' }),
    agitation: enumDef('水浴时操作', ['still', 'shake'], 'still', { still: '静置', shake: '振荡' }),
    tollensFreshness: enumDef('银氨溶液', ['fresh', 'stale'], 'fresh', { fresh: '现用现配', stale: '久置' }),
  },
  mapping: {
    glucoseConcentration: 'cGlu', copperSulfateConcentration: 'cCu', bathTemperature: 'bathT',
    copperHydroxideCondition: 'cuoh2', tubeBCleanliness: 'clean', agitation: 'agitation',
    tollensFreshness: 'fresh',
  },
  locks: {
    ...locked(['glucoseConcentration'], (s) => s.gluAVol > 0.05 || s.gluBVol > 0.05, '葡萄糖加入后浓度锁定，请重置后修改。'),
    ...locked(['copperSulfateConcentration'], (s) => s.cuso4Drops > 0, '硫酸铜开始滴加后浓度锁定，请重置后修改。'),
  },
  actionLabels: {
    addNaohToTubeA: '向试管 A 加入 2 mL NaOH', addCuso4DropToTubeA: '向试管 A 滴加 1 滴 CuSO₄',
    addGlucoseToTubeA: '向试管 A 加入葡萄糖溶液', addAgno3ToTubeB: '向试管 B 加入 1 mL AgNO₃',
    addNh3DropToTubeB: '向试管 B 滴加 1 滴氨水', addGlucoseToTubeB: '向试管 B 加入葡萄糖溶液',
    lightLamp: '点燃酒精灯', extinguishLamp: '熄灭酒精灯',
    placeTubeAInFlame: '将试管 A 放入火焰', removeTubeAFromFlame: '将试管 A 移出火焰',
    placeTubeBInBath: '将试管 B 放入水浴', removeTubeBFromBath: '将试管 B 从水浴取出',
  },
  actions: {
    addNaohToTubeA(s) { s.addNaOH(1); requireState(s.naohVol > 1.9, 'NaOH 加入失败或已经加入'); },
    addCuso4DropToTubeA(s) { const before = s.cuso4Drops; s.addCuSO4Drop(); requireState(s.cuso4Drops === before + 1, 'CuSO₄ 滴加失败'); },
    addGlucoseToTubeA(s) { s.addGluA(1); requireState(s.gluAVol > 1.9, '葡萄糖加入失败或已经加入'); },
    addAgno3ToTubeB(s) { s.addAg(1); requireState(s.agVol > 0.9, 'AgNO₃ 加入失败或已经加入'); },
    addNh3DropToTubeB(s) { const before = s.nh3Drops; s.addNH3Drop(); requireState(s.nh3Drops === before + 1, '氨水滴加失败'); },
    addGlucoseToTubeB(s) { s.addGluB(1); requireState(s.gluBVol > 0.9, '葡萄糖加入失败或已经加入'); },
    lightLamp(s) { requireState(!s.lampOn, '酒精灯已经点燃'); s.light(); },
    extinguishLamp(s) { requireState(s.lampOn, '酒精灯未点燃'); s.extinguish(); },
    placeTubeAInFlame(s) { requireState(!s.tubeAInFlame, '试管 A 已在火焰上'); s.putInFlame(); },
    removeTubeAFromFlame(s) { requireState(s.tubeAInFlame, '试管 A 不在火焰上'); s.takeOutFlame(); },
    placeTubeBInBath(s) { requireState(!s.tubeInBath, '试管 B 已在水浴中'); s.putInBath(); },
    removeTubeBFromBath(s) { requireState(s.tubeInBath, '试管 B 不在水浴中'); s.takeOut(); },
  },
  measurements: {
    elapsedSeconds: m('s', (s) => s.t),
    naohVolumeML: m('mL', (s) => s.naohVol),
    cuso4Drops: m('drop', (s) => s.cuso4Drops, { valueType: 'integer', precision: 1 }),
    glucoseAVolumeML: m('mL', (s) => s.gluAVol),
    agno3VolumeML: m('mL', (s) => s.agVol),
    ammoniaDrops: m('drop', (s) => s.nh3Drops, { valueType: 'integer', precision: 1 }),
    glucoseBVolumeML: m('mL', (s) => s.gluBVol),
    tubeATemperatureC: m('degC', (s) => s.liqVolA > 0.01 ? s.tubeAT : unavailable('TUBE_A_EMPTY'), { nullable: true, nullReasonCodes: ['TUBE_A_EMPTY'] }),
    tubeBTemperatureC: m('degC', (s) => s.liqVolB > 0.01 ? s.tubeT : unavailable('TUBE_B_EMPTY'), { nullable: true, nullReasonCodes: ['TUBE_B_EMPTY'] }),
    cuOh2Coverage: m('dimensionless', (s) => s.cuPrecip),
    cu2oCoverage: m('dimensionless', (s) => s.cu2o),
    cuoCoverage: m('dimensionless', (s) => s.cuo),
    tollensFraction: m('dimensionless', (s) => s.tollens),
    silverOxidePrecipitate: m('dimensionless', (s) => s.precip),
    silverMirrorCoverage: m('dimensionless', (s) => s.mirror),
    silverMirrorQuality: m('dimensionless', (s) => s.mirrorQ),
    silverPowderCoverage: m('dimensionless', (s) => s.powder),
    procedureStep: m('step', () => procedureStep(), { nullable: true, nullReasonCodes: ['PROCEDURE_STEP_UNAVAILABLE'], valueType: 'integer' }),
  },
  stateExtra(s) { return { stage: s.stage, tubeAInFlame: s.tubeAInFlame, tubeInBath: s.tubeInBath, lampOn: s.lampOn }; },
  warnings() { return ['本页同时包含新制 Cu(OH)₂ 与银氨两条检验路线；银镜覆盖度和质量是模型归一化量，不是真实膜厚。']; },
  boundary: commonBoundary('葡萄糖还原新制氢氧化铜与银氨溶液的简化化学动力学、沉淀/银膜生成和水浴模型。', ['不模拟真实配合平衡、银镜微观形貌、爆炸风险操作或任意检验路线。']),
});

// ---------------------------------------------------------------------------
// 33 · neutralization enthalpy
// ---------------------------------------------------------------------------
register('chemistry.macro.33-neutralization-enthalpy', {
  title: '中和反应反应热的测定',
  advanceSeconds: 2,
  parameters: {
    hclConcentration: paramDef('盐酸浓度', 'mol/L', 0.3, 1, 0.05, 0.5),
    naohConcentration: paramDef('NaOH 浓度', 'mol/L', 0.3, 1, 0.05, 0.55),
    acidBaseKind: enumDef('酸碱种类', ['strong', 'weakAcid', 'weakBase'], 'strong', { strong: '强酸强碱', weakAcid: '弱酸（醋酸）', weakBase: '弱碱（氨水）' }),
    insulation: enumDef('量热计保温', ['good', 'fair', 'poor'], 'good', { good: '良好', fair: '一般', poor: '不良' }),
    residualWaterML: paramDef('内筒残留水', 'mL', 0, 5, 0.5, 0),
    earlyReadingSeconds: paramDef('读数提前量', 's', 0, 10, 1, 0),
    hclConcentrationErrorPercent: paramDef('盐酸浓度标定误差', '%', -20, 20, 5, 0),
    ambientTemperature: paramDef('室温', 'degC', 15, 35, 1, 25),
  },
  mapping: {
    hclConcentration: 'hclC', naohConcentration: 'naohC', acidBaseKind: 'acidKind',
    insulation: 'insul', residualWaterML: 'resid', earlyReadingSeconds: 'readEarly',
    hclConcentrationErrorPercent: 'concErr', ambientTemperature: 'ambient',
  },
  actionLabels: {
    pourHcl: '一次加入 50 mL 盐酸', insertThermometerInCup: '将温度计插入量热计',
    insertThermometerInNaoh: '将温度计插入 NaOH 量筒', removeThermometer: '取出温度计',
    pourNaoh: '一次加入 50 mL NaOH', toggleLid: '盖上或打开量热计盖',
    stirForMeasurement: '搅拌 4 秒',
  },
  actions: {
    pourHcl(s) {
      runModelLoop(() => s.pourHcl(0.05), () => s.hclV >= 49.99, '盐酸加入失败');
      advance(0);
    },
    insertThermometerInCup(s) { requireState(s.hclV > 1, '内筒中尚无足够盐酸'); s.thermoAt = 'cup'; s.settle = 0; },
    insertThermometerInNaoh(s) { requireState(s.naohV < 49.99, 'NaOH 已全部加入'); s.thermoAt = 'naoh'; s.settle = 0; },
    removeThermometer(s) { requireState(s.thermoAt, '温度计尚未插入'); s.thermoAt = null; s.settle = 0; },
    pourNaoh(s) {
      requireState(s.hclV >= 49.9, '请先加入盐酸');
      if (s.thermoAt === 'naoh') fail('ACTION_PRECONDITION_FAILED', '请先从 NaOH 量筒取出温度计');
      runModelLoop(() => s.pourNaoh(0.05), () => s.naohV >= 49.99, 'NaOH 加入失败');
      advance(0);
    },
    toggleLid(s) { s.lidOn = !s.lidOn; },
    async stirForMeasurement(s) {
      requireState(s.naohV > 1, '混合后才能搅拌反应液');
      s.stirring = true;
      // The model records t3 only at stirT>=8. Exact 4 s steps accumulate as
      // 7.999999999999977 after two calls, so include one tick of margin.
      try { advance(4.05); } finally { s.stirring = false; }
      advance(0);
    },
  },
  measurements: {
    elapsedSeconds: m('s', (s) => s.t),
    hclVolumeML: m('mL', (s) => s.hclV),
    naohVolumeML: m('mL', (s) => s.naohV),
    solutionVolumeML: m('mL', (s) => s.V()),
    solutionTemperatureC: m('degC', (s) => s.V() > 0.05 ? s.T : unavailable('NO_SOLUTION_IN_CUP'), {
      nullable: true, nullReasonCodes: ['NO_SOLUTION_IN_CUP'],
    }),
    thermometerTemperatureC: m('degC', (s) => s.thermoAt === 'cup' && s.immerse > 0.05 ? s.thermoT : unavailable('THERMOMETER_NOT_IMMERSED'), {
      nullable: true, nullReasonCodes: ['THERMOMETER_NOT_IMMERSED'],
    }),
    immersionFraction: m('dimensionless', (s) => s.thermoAt === 'cup' ? s.immerse : 0),
    initialHclTemperatureC: m('degC', (s) => s.t1 ?? unavailable('INITIAL_HCL_TEMPERATURE_NOT_RECORDED'), {
      nullable: true, nullReasonCodes: ['INITIAL_HCL_TEMPERATURE_NOT_RECORDED'],
    }),
    initialNaohTemperatureC: m('degC', (s) => s.t2 ?? unavailable('INITIAL_NAOH_TEMPERATURE_NOT_RECORDED'), {
      nullable: true, nullReasonCodes: ['INITIAL_NAOH_TEMPERATURE_NOT_RECORDED'],
    }),
    recordedMaximumTemperatureC: m('degC', (s) => s.t3 ?? unavailable('MAXIMUM_TEMPERATURE_NOT_RECORDED'), {
      nullable: true, nullReasonCodes: ['MAXIMUM_TEMPERATURE_NOT_RECORDED'],
    }),
    temperatureRiseK: m('K', (s) => s.dT() ?? unavailable('TEMPERATURE_RISE_NOT_RECORDED'), {
      nullable: true, nullReasonCodes: ['TEMPERATURE_RISE_NOT_RECORDED'],
    }),
    heatQJ: m('J', (s) => s.Q() ?? unavailable('HEAT_NOT_CALCULABLE_UNTIL_T3'), {
      nullable: true, nullReasonCodes: ['HEAT_NOT_CALCULABLE_UNTIL_T3'],
    }),
    neutralizationEnthalpyKJPerMol: m('kJ/mol', (s) => s.dHcalc() ?? unavailable('ENTHALPY_NOT_CALCULABLE_UNTIL_T3'), {
      nullable: true, nullReasonCodes: ['ENTHALPY_NOT_CALCULABLE_UNTIL_T3'],
    }),
    reactedHclMMol: m('mmol', (s) => s.nReact()),
    reactionHeatJ: m('J', (s) => s.nReact() * s.dHmol()),
    procedureStep: m('step', () => procedureStep(), { nullable: true, nullReasonCodes: ['PROCEDURE_STEP_UNAVAILABLE'], valueType: 'integer' }),
  },
  stateExtra(s) { return { recorded: s.recorded, overflow: s.overflow, lidOn: s.lidOn, stirring: s.stirring, thermoAt: s.thermoAt }; },
  warnings() { return ['反应热按模型实际反应量、酸碱种类、比热和牛顿冷却计算；学生 ΔH 还受记录的 t1/t2/t3、残留水和浓度误差影响。']; },
  boundary: commonBoundary('50 mL 盐酸与 50 mL NaOH 的简易量热、温度计滞后、搅拌、散热、记录提前和浓度标定误差模型。', ['不模拟完整活度、弱酸弱碱多级电离、真实量热计结构与任意体积；残留水会改变温升但不进入教材质量计算。']),
});

// ---------------------------------------------------------------------------
// 34 · reaction rates
// ---------------------------------------------------------------------------
const rateTubeNames = ['thio1', 'thio2', 'thio3', 'thio4', 'thio5', 'h2o26', 'h2o27'];
const rateTubeLabels = ['① Na₂S₂O₃', '② Na₂S₂O₃', '③ Na₂S₂O₃', '④ 冷水浴', '⑤ 热水浴', '⑥ H₂O₂ 对照', '⑦ H₂O₂ + MnO₂'];

register('chemistry.macro.34-reaction-rate', {
  title: '反应速率影响因素定量探究',
  advanceSeconds: 1,
  parameters: {
    lowThiosulfateConcentration: paramDef('① 号 Na₂S₂O₃ 浓度', 'mol/L', 0.02, 0.1, 0.01, 0.05),
    highThiosulfateConcentration: paramDef('③ 号 Na₂S₂O₃ 浓度', 'mol/L', 0.1, 0.4, 0.01, 0.2),
    acidVolumePerTube: paramDef('每管稀硫酸体积', 'mL', 0.5, 3, 0.5, 2),
    roomTemperature: paramDef('室温', 'degC', 15, 35, 1, 25),
    coldBathTemperature: paramDef('冷水浴温度', 'degC', 5, 25, 1, 15),
    hotBathTemperature: paramDef('热水浴温度', 'degC', 35, 80, 1, 45),
    hydrogenPeroxideConcentration: paramDef('H₂O₂ 浓度', 'mol/L', 0.2, 2, 0.05, 0.5),
    catalystMass: paramDef('MnO₂ 用量', 'g', 0.05, 1, 0.05, 0.2),
    thiosulfateAgeHours: paramDef('Na₂S₂O₃ 放置时间', 'h', 0, 72, 6, 0),
    temperatureMode: enumDef('温度组水浴方案', ['pair', 'bothCold', 'bothHot'], 'pair', { pair: '冷热对照', bothCold: '都用冷水', bothHot: '都用热水' }),
    volumeMode: enumDef('浓度组体积方案', ['same', 'low3'], 'same', { same: '均为 5 mL', low3: '① 号 3 mL' }),
    agitationMode: enumDef('加酸后振荡方案', ['all', 'none', 'only2'], 'all', { all: '三支均振荡', none: '均不振荡', only2: '仅 ② 号振荡' }),
  },
  mapping: {
    lowThiosulfateConcentration: 'cLow', highThiosulfateConcentration: 'cHigh',
    acidVolumePerTube: 'vAcid', roomTemperature: 'tRoom', coldBathTemperature: 'tCold',
    hotBathTemperature: 'tHot', hydrogenPeroxideConcentration: 'cH2O2', catalystMass: 'mCat',
    thiosulfateAgeHours: 'age', temperatureMode: 'tempMode', volumeMode: 'volMode', agitationMode: 'stir',
  },
  locks: locked([
    'lowThiosulfateConcentration', 'highThiosulfateConcentration', 'acidVolumePerTube',
    'roomTemperature', 'coldBathTemperature', 'hotBathTemperature', 'hydrogenPeroxideConcentration',
    'catalystMass', 'thiosulfateAgeHours', 'temperatureMode', 'volumeMode', 'agitationMode',
  ], (s) => s.locked(), '开始加试剂后方案参数锁定；请重置后修改。'),
  actionLabels: {
    addAcidToTube1: '向 ① 号管加稀硫酸', addAcidToTube2: '向 ② 号管加稀硫酸',
    addAcidToTube3: '向 ③ 号管加稀硫酸', addAcidToTube4: '向 ④ 号管加稀硫酸',
    addAcidToTube5: '向 ⑤ 号管加稀硫酸',
    addHydrogenPeroxideToTube6: '向 ⑥ 号管加 H₂O₂', addHydrogenPeroxideToTube7: '向 ⑦ 号管加 H₂O₂',
    addCatalystToTube6: '向 ⑥ 号管加 MnO₂',
    addCatalystToTube7: '向 ⑦ 号管加 MnO₂（破坏对照）',
  },
  actions: Object.fromEntries([
    ...[0, 1, 2, 3, 4].map((i) => [`addAcidToTube${i + 1}`, (s) => {
      const before = s.doses[`h2so4@${i}`] || 0;
      requireState(before < s.maxDose(i, 'h2so4'), '该管稀硫酸已达设定体积');
      requireState(s.addReagent(i, 'h2so4') > 0, '稀硫酸加入失败');
    }]),
    ...[5, 6].map((i) => [`addHydrogenPeroxideToTube${i + 1}`, (s) => {
      const before = s.doses[`h2o2@${i}`] || 0;
      requireState(before < s.maxDose(i, 'h2o2'), '该管 H₂O₂ 已达设定体积');
      requireState(s.addReagent(i, 'h2o2') > 0, 'H₂O₂ 加入失败');
    }]),
    ...[5, 6].map((i) => [`addCatalystToTube${i + 1}`, (s) => {
      requireState(!(s.doses[`cat@${i}`] > 0), `${i + 1} 号管已加 MnO₂`);
      requireState(s.addReagent(i, 'cat') > 0, 'MnO₂ 加入失败');
    }]),
  ]),
  measurements: {
    elapsedSeconds: m('s', (s) => s.t),
    ...Object.fromEntries(rateTubeNames.flatMap((name, i) => [
      ...(i < 5 ? [[`${name}ReactionTimeS`, m('s', (s) => s.tubes[i].tDone ?? unavailable('CROSS_ENDPOINT_NOT_REACHED'), {
        nullable: true, nullReasonCodes: ['CROSS_ENDPOINT_NOT_REACHED'],
      })]] : []),
      [`${name}TemperatureC`, m('degC', (s) => s.tubes[i].T)],
      [`${name}VolumeML`, m('mL', (s) => s.tubes[i].vol)],
      [`${name}ReactionRateMmolPerS`, m('mmol/s', (s) => s.tubes[i].rate)],
      ...(i >= 5 ? [
        [`${name}O2VolumeML`, m('mL', (s) => s.tubes[i].o2)],
        [`${name}CollectedGasML`, m('mL', (s) => s.tubes[i].cyl)],
        [`${name}O2TenMLTimeS`, m('s', (s) => s.tubes[i].t10 ?? unavailable('TEN_ML_GAS_NOT_COLLECTED'), {
          nullable: true, nullReasonCodes: ['TEN_ML_GAS_NOT_COLLECTED'],
        })],
      ] : []),
    ])),
    procedureStep: m('step', () => procedureStep(), { nullable: true, nullReasonCodes: ['PROCEDURE_STEP_UNAVAILABLE'], valueType: 'integer' }),
  },
  stateExtra(s) {
    return {
      doses: s.doses,
      tubes: s.tubes.map((t, i) => ({ tube: i + 1, kind: t.kind, volumeML: t.vol, temperatureC: t.T, doneS: t.tDone, o2ML: t.o2 })),
    };
  },
  warnings() { return ['浑浊十字终点、硫生成、H₂O₂ 分解与气体传输均为加速的简化动力学；tDone/t10 未发生时返回空值，而不是 0。']; },
  boundary: commonBoundary('Na₂S₂O₃ 与稀硫酸的浓度/温度/放置时间对照，以及 H₂O₂ 在 MnO₂ 催化下的分解和排水集气模型。', ['不模拟真实浑浊度光学测量、实际实验耗时、气体溶解的全部细节和任意试管编号/试剂组合。']),
});

// ---------------------------------------------------------------------------
// 35 · equilibrium shift
// ---------------------------------------------------------------------------
register('chemistry.macro.35-equilibrium-shift', {
  title: '化学平衡移动探究',
  advanceSeconds: 1,
  parameters: {
    initialFeConcentration: paramDef('平衡液初始 Fe³⁺ 总浓度', 'mol/L', 0.004, 0.02, 0.001, 0.01),
    initialSCNConcentration: paramDef('平衡液初始 SCN⁻ 总浓度', 'mol/L', 0.004, 0.03, 0.001, 0.01),
    doseVolumeML: paramDef('每次滴加体积', 'mL', 0.2, 1, 0.1, 0.5),
    hotBathTemperature: paramDef('热水浴温度', 'degC', 35, 80, 5, 60),
    iceBathTemperature: paramDef('冰水浴温度', 'degC', 0, 20, 5, 0),
    no2TotalConcentration: paramDef('NO₂/N₂O₄ 按 NO₂ 计总浓度', 'mol/L', 0.05, 0.5, 0.05, 0.2),
    naohConcentrationRoute: enumDef('NaOH 溶液浓度', ['c005', 'c01', 'c10'], 'c01', { c005: '0.05 mol/L', c01: '0.10 mol/L', c10: '1.0 mol/L' }),
    ironPowderAmount: enumDef('铁粉用量', ['little', 'much'], 'little', { little: '少量', much: '过量' }),
  },
  mapping: {
    initialFeConcentration: 'cFe', initialSCNConcentration: 'cSCN', doseVolumeML: 'vAdd',
    hotBathTemperature: 'tHot', iceBathTemperature: 'tIce', no2TotalConcentration: 'cNO2',
    naohConcentrationRoute: 'naoh', ironPowderAmount: 'fe',
  },
  actionLabels: {
    addFecl3ToTube2: '向 2 号管加 FeCl₃', addKscnToTube3: '向 3 号管加 KSCN',
    addNaohToTube4: '向 4 号管加 NaOH', addIronToTube5: '向 5 号管加铁粉',
    placeNo2BulbHot: '1 号平衡球放入热水浴', placeNo2BulbIce: '2 号平衡球放入冰水浴',
    returnNo2BulbRoom: '平衡球放回室温',
  },
  actions: {
    addFecl3ToTube2(s) { requireState(s.dose('fecl3', 1).ok, '滴加次数或试管体积超限'); },
    addKscnToTube3(s) { requireState(s.dose('kscn', 2).ok, '滴加次数或试管体积超限'); },
    addNaohToTube4(s) { requireState(s.dose('naoh', 3).ok, '滴加次数或试管体积超限'); },
    addIronToTube5(s) { requireState(s.addPowder('fe', 4).ok, '铁粉加入次数超限'); },
    placeNo2BulbHot(s) { s.placeBulb(0, 'hot'); },
    placeNo2BulbIce(s) { s.placeBulb(1, 'ice'); },
    returnNo2BulbRoom(s) { s.placeBulb(0, null); s.placeBulb(1, null); },
  },
  measurements: {
    elapsedSeconds: m('s', (s) => s.time),
    ...Object.fromEntries([0, 1, 2, 3, 4].flatMap((i) => [
      [`tube${i + 1}VolumeML`, m('mL', (s) => s.vol(i))],
      [`tube${i + 1}FeSCNConcentrationMmolPerL`, m('mmol/L', (s) => s.conc(i, 'x') * 1000)],
      [`tube${i + 1}FreeFeConcentrationMmolPerL`, m('mmol/L', (s) => s.conc(i, 'fe3') * 1000)],
      [`tube${i + 1}SCNConcentrationMmolPerL`, m('mmol/L', (s) => s.conc(i, 'scn') * 1000)],
      [`tube${i + 1}FeOh3PrecipitateMmol`, m('mmol', (s) => s.precip(i))],
      [`tube${i + 1}IronPowderRemainingMmol`, m('mmol', (s) => s.solid(i))],
      [`tube${i + 1}ForwardRateMmolPerLS`, m('mmol/(L·s)', (s) => s.rates(i).fwd)],
      [`tube${i + 1}ReverseRateMmolPerLS`, m('mmol/(L·s)', (s) => s.rates(i).rev)],
    ])),
    no2ReferenceConcentrationMolPerL: m('mol/L', (s) => s.bulbRef()),
    hotBulbNo2ConcentrationMolPerL: m('mol/L', (s) => s.bulbConc(0).no2),
    hotBulbN2o4ConcentrationMolPerL: m('mol/L', (s) => s.bulbConc(0).n2o4),
    hotBulbTemperatureC: m('degC', (s) => s.bulbConc(0).T),
    hotBulbEquilibriumConstantLPerMol: m('L/mol', (s) => s.bulbK(0)),
    iceBulbNo2ConcentrationMolPerL: m('mol/L', (s) => s.bulbConc(1).no2),
    iceBulbN2o4ConcentrationMolPerL: m('mol/L', (s) => s.bulbConc(1).n2o4),
    iceBulbTemperatureC: m('degC', (s) => s.bulbConc(1).T),
    iceBulbEquilibriumConstantLPerMol: m('L/mol', (s) => s.bulbK(1)),
    procedureStep: m('step', () => procedureStep(), { nullable: true, nullReasonCodes: ['PROCEDURE_STEP_UNAVAILABLE'], valueType: 'integer' }),
  },
  stateExtra(s) { return { observations: s.observe?.() || s.tubes.map((_, i) => s.describe(i)), bulbs: s.bulbs.map((b) => s.bulbConc(s.bulbs.indexOf(b))) }; },
  warnings() { return ['Fe³⁺/SCN⁻ 采用 1:1 配位近似，NO₂/N₂O₄ 平衡常数按 van ’t Hoff 关系估算；颜色为模型输出而非光谱测量。']; },
  boundary: commonBoundary('配位平衡、OH⁻ 沉淀、铁粉还原及 NO₂/N₂O₄ 温度平衡的简化定量模型。', ['不模拟离子强度、多级配合、真实分光光度、任意初始组成或任意容器连接。']),
});

// ---------------------------------------------------------------------------
// 36 · CuCl2 electrolysis
// ---------------------------------------------------------------------------
register('chemistry.macro.36-cucl2-electrolysis', {
  title: '电解 CuCl₂ 溶液',
  advanceSeconds: 1,
  parameters: {
    copperChlorideConcentration: paramDef('CuCl₂ 初始浓度', 'mol/L', 0.1, 2, 0.1, 1),
    electrodeGapCM: paramDef('两极间距', 'cm', 0.6, 5, 0.2, 2),
    voltageV: paramDef('电源电压', 'V', 1.5, 9, 0.5, 6),
    temperatureC: paramDef('溶液温度', 'degC', 15, 50, 1, 25),
    electrolyteRoute: enumDef('烧杯中的溶液', ['cucl2', 'sucrose'], 'cucl2', { cucl2: 'CuCl₂ 溶液', sucrose: '蔗糖溶液' }),
    currentRange: enumDef('电流表量程', ['0.6', '3'], '0.6', { '0.6': '0.6 A', '3': '3 A' }),
  },
  mapping: {
    copperChlorideConcentration: 'cCu', electrodeGapCM: 'gap', voltageV: 'volt',
    temperatureC: 'temp', electrolyteRoute: 'electrolyte', currentRange: 'range',
  },
  actionLabels: {
    addElectrolyte: '向烧杯加入选定溶液', insertRodA: '插入碳棒 A', insertRodB: '插入碳棒 B',
    connectCircuit: '按正确极性连接导线', switchPowerOn: '打开电源', testAnodeGas: '用淀粉-KI 试纸检验阳极气体',
  },
  actions: {
    addElectrolyte(s) {
      requireState(!s.solAdded, '溶液已经加入');
      pageAct('sol');
      waitFor(() => s.solVol >= Math.min(0.249, s.P && 0.249), 8);
    },
    insertRodA(s) {
      requireState(s.solVol > 0.03, '请先加入溶液');
      requireState(s.rodAIn !== 'beaker', '碳棒 A 已插入');
      pageAct('rodA');
      waitFor(() => s.rodAIn === 'beaker', 6);
    },
    insertRodB(s) {
      requireState(s.solVol > 0.03, '请先加入溶液');
      requireState(s.rodBIn !== 'beaker', '碳棒 B 已插入');
      pageAct('rodB');
      waitFor(() => s.rodBIn === 'beaker', 6);
    },
    connectCircuit(s) {
      requireState(s.rodAIn === 'beaker' && s.rodBIn === 'beaker', '请先插入两根碳棒');
      pageAct('wire');
      waitFor(() => Boolean(s.loop), 8);
    },
    switchPowerOn(s) {
      requireState(s.loop, '请先完成正确接线');
      requireState(!s.powerOn, '电源已经打开');
      pageAct('switch');
      waitFor(() => s.powerOn, 3);
    },
    testAnodeGas(s) {
      requireState(s.cellOn && s.anodeMode === 'cl2', '需要在阳极生成 Cl₂ 且电解正在进行');
      pageAct('paper');
      waitFor(() => s.paperTested || s.paperBlue > 0.5, 8);
    },
  },
  measurements: {
    elapsedSeconds: m('s', (s) => s.t),
    solutionVolumeML: m('mL', (s) => s.solVol * 1000),
    currentA: m('A', (s) => s.I),
    meterCurrentA: m('A', (s) => s.Imeter),
    meterDeflectionFraction: m('dimensionless', (s) => s.deflect),
    resistanceOhm: m('ohm', (s) => s.Rel),
    copperConcentrationMolPerL: m('mol/L', (s) => s.cCu),
    chlorideConcentrationMolPerL: m('mol/L', (s) => s.cCl),
    depositedCopperMg: m('mg', (s) => s.mCu),
    chlorineVolumeML: m('mL', (s) => s.vCl2),
    oxygenVolumeML: m('mL', (s) => s.vO2),
    hydrogenVolumeML: m('mL', (s) => s.vH2),
    starchKiBlueFraction: m('dimensionless', (s) => s.paperBlue),
    contrastChanges: m('count', (s) => s.contrast, { valueType: 'integer', precision: 1 }),
    procedureStep: m('step', () => procedureStep(), { nullable: true, nullReasonCodes: ['PROCEDURE_STEP_UNAVAILABLE'], valueType: 'integer' }),
  },
  stateExtra(s) {
    return {
      rodAIn: s.rodAIn, rodBIn: s.rodBIn, clipA: s.clipA, clipB: s.clipB,
      plugA: s.plugA, plugB: s.plugB, loop: s.loop, powerOn: s.powerOn,
      anodeMode: s.anodeMode, cathodeMode: s.cathodeMode, short: s.short, tripped: s.tripped,
    };
  },
  warnings(s) {
    return [
      '法拉第产物量按电路模型计算；溶液褪色采用观察加速因子，不能把褪色时间当作真实实验时长。',
      ...(s.P.electrolyte === 'sucrose' ? ['蔗糖为非电解质，模型中几乎不导电，也没有电解产物。'] : []),
    ];
  },
  boundary: commonBoundary('CuCl₂/蔗糖溶液导电、电极反应、法拉第产物、电流表量程、短路保护与淀粉-KI 试纸模型。', ['不模拟完整活度、电极动力学、气体溶解与收集装置、真实电路安全或任意接线方式。']),
});

// ---------------------------------------------------------------------------
// 37 · coordination / precipitation
// ---------------------------------------------------------------------------
const coordTubeLabels = ['CuSO₄ ①', 'FeCl₃ ②', 'AgNO₃ ③', 'CuSO₄ ④ 对照'];
register('chemistry.macro.37-coordination', {
  title: '配合物的形成',
  advanceSeconds: 1,
  parameters: {
    copperSulfateConcentration: paramDef('①④ CuSO₄ 浓度', 'mol/L', 0.05, 1, 0.01, 0.3),
    naohConcentration: paramDef('NaOH 浓度', 'mol/L', 0.2, 3, 0.1, 2),
    ammoniaConcentration: paramDef('浓氨水浓度', 'mol/L', 1, 14, 0.5, 12),
    ironTestRoute: enumDef('② 号 Fe³⁺ 检验试剂', ['kscn', 'naoh'], 'kscn', { kscn: 'KSCN', naoh: 'NaOH' }),
    silverRoute: enumDef('③ 号加料顺序', ['naclFirst', 'nh3First'], 'naclFirst', { naclFirst: '先 NaCl 后氨水', nh3First: '先氨水后 NaCl' }),
  },
  mapping: {
    copperSulfateConcentration: 'conc', naohConcentration: 'cNaOH', ammoniaConcentration: 'cNH3',
    ironTestRoute: 'feReag', silverRoute: 'agOrder',
  },
  locks: locked([
    'copperSulfateConcentration', 'naohConcentration', 'ammoniaConcentration',
    'ironTestRoute', 'silverRoute',
  ], (s) => s.locked(), '开始加试剂后方案参数锁定；请重置后修改。'),
  actionLabels: {
    addNaohToTube1: '向 ① 号管加 NaOH', addNh3ToTube1: '向 ① 号管加浓氨水',
    addKscnToTube2: '向 ② 号管加 KSCN', addNaohToTube2: '向 ② 号管加 NaOH',
    addNaclToTube3: '向 ③ 号管加 NaCl', addNh3ToTube3: '向 ③ 号管加浓氨水',
    addAgno3ToTube3: '补充 AgNO₃ 到 ③ 号管', addNaohToTube4: '向 ④ 号管加 NaOH',
  },
  actions: {
    addNaohToTube1(s) { requireState(s.addReagent(0, 'naoh') > 0, '该试剂加入次数超限'); },
    addNh3ToTube1(s) { requireState(s.addReagent(0, 'nh3') > 0, '该试剂加入次数超限'); },
    addKscnToTube2(s) { requireState(s.P.feReag === 'kscn', '当前方案为 NaOH 检验，请使用 addNaohToTube2'); requireState(s.addReagent(1, 'kscn') > 0, 'KSCN 加入失败'); },
    addNaohToTube2(s) { requireState(s.addReagent(1, 'naoh') > 0, 'NaOH 加入失败'); },
    addNaclToTube3(s) { requireState(s.addReagent(2, 'nacl') > 0, 'NaCl 加入失败'); },
    addNh3ToTube3(s) { requireState(s.addReagent(2, 'nh3') > 0, '氨水加入失败'); },
    addAgno3ToTube3(s) { requireState(s.addReagent(2, 'ag') > 0, 'AgNO₃ 加入失败'); },
    addNaohToTube4(s) { requireState(s.addReagent(3, 'naoh') > 0, 'NaOH 加入失败'); },
  },
  measurements: {
    elapsedSeconds: m('s', (s) => s.t),
    ...Object.fromEntries([0, 1, 2, 3].flatMap((i) => [
      [`tube${i + 1}VolumeML`, m('mL', (s) => s.tubes[i].vol)],
      [`tube${i + 1}Cu2PlusMmol`, m('mmol', (s) => s.tubes[i].cu)],
      [`tube${i + 1}CuAmmoniaComplexMmol`, m('mmol', (s) => s.tubes[i].cunam)],
      [`tube${i + 1}FeScnComplexMmol`, m('mmol', (s) => s.tubes[i].fescn)],
      [`tube${i + 1}AgAmmoniaComplexMmol`, m('mmol', (s) => s.tubes[i].agnam)],
      [`tube${i + 1}CuOh2SolidMmol`, m('mmol', (s) => s.tubes[i].cuoh2)],
      [`tube${i + 1}FeOh3SolidMmol`, m('mmol', (s) => s.tubes[i].feoh3)],
      [`tube${i + 1}AgclSolidMmol`, m('mmol', (s) => s.tubes[i].agcl)],
      [`tube${i + 1}Ag2oSolidMmol`, m('mmol', (s) => s.tubes[i].ag2o)],
      [`tube${i + 1}DissolutionRateMmolPerS`, m('mmol/s', (s) => s.dissolving(i))],
      [`tube${i + 1}Turbidity`, m('dimensionless', (s) => s.turbid(i))],
    ])),
    procedureStep: m('step', () => procedureStep(), { nullable: true, nullReasonCodes: ['PROCEDURE_STEP_UNAVAILABLE'], valueType: 'integer' }),
  },
  stateExtra(s) { return { observations: s.observe(), doses: s.doses }; },
  warnings() { return [`四支试管的固定用途：${coordTubeLabels.join('、')}；离子与沉淀量为模型 mmol，不是直接仪器读数。`]; },
  boundary: commonBoundary('Cu²⁺/Fe³⁺/Ag⁺ 与 OH⁻、SCN⁻、NH₃、Cl⁻ 的沉淀和配合反应，以及沉淀被氨水溶解的简化模型。', ['不模拟完整稳定常数、离子强度、所有副产物、任意试管用途或自由试剂序列；加料顺序错误会保留为模型后果。']),
});

// ---------------------------------------------------------------------------
// 38 · silver mirror (chem-38, NOT the independent silver-mirror page)
// ---------------------------------------------------------------------------
register('chemistry.macro.38-silver-mirror', {
  title: '乙醛的银镜反应（chem-38）',
  advanceSeconds: 1,
  parameters: {
    silverNitratePercent: paramDef('硝酸银浓度', '%', 0.5, 4, 0.1, 2),
    acetaldehydePercent: paramDef('乙醛溶液浓度', '%', 5, 60, 1, 40),
    bathTemperature: paramDef('水浴温度', 'degC', 20, 90, 1, 60),
    tubeCleanliness: enumDef('试管内壁', ['clean', 'dirty'], 'clean', { clean: '洁净', dirty: '未洗净' }),
    heatingRoute: enumDef('加热方式', ['bath', 'flame'], 'bath', { bath: '水浴', flame: '直接火焰' }),
    agitation: enumDef('水浴时操作', ['still', 'shake'], 'still', { still: '静置', shake: '振荡' }),
    tollensFreshness: enumDef('银氨溶液', ['fresh', 'stale'], 'fresh', { fresh: '现用现配', stale: '久置' }),
  },
  mapping: {
    silverNitratePercent: 'cAg', acetaldehydePercent: 'cAld', bathTemperature: 'bathT',
    tubeCleanliness: 'clean', heatingRoute: 'heat', agitation: 'agitation', tollensFreshness: 'fresh',
  },
  locks: locked(['silverNitratePercent', 'acetaldehydePercent'], (s) => s.agAdded || s.aldDrops > 0, '药品加入后浓度锁定；请重置后修改。'),
  actionLabels: {
    addAgno3: '加入 1 mL AgNO₃', addNh3Drop: '滴加 1 滴 2% 氨水',
    addAcetaldehydeDrop: '滴加 1 滴乙醛溶液', lightLamp: '点燃酒精灯', extinguishLamp: '熄灭酒精灯',
    placeTubeInBath: '将试管放入水浴', takeTubeFromBath: '从水浴取出试管',
    addDiluteNitricAcid: '加入稀硝酸洗涤液',
  },
  actions: {
    addAgno3(s) { requireState(!s.agAdded, 'AgNO₃ 已经加入'); requireState(s.addAg(), 'AgNO₃ 加入失败'); },
    addNh3Drop(s) { const before = s.nh3Drops; requireState(s.addNH3Drop() && s.nh3Drops === before + 1, '氨水滴加失败'); },
    addAcetaldehydeDrop(s) { const before = s.aldDrops; requireState(s.addAldDrop() && s.aldDrops === before + 1, '乙醛滴加失败'); },
    lightLamp(s) { requireState(!s.lampOn, '酒精灯已点燃'); s.light(); },
    extinguishLamp(s) { requireState(s.lampOn, '酒精灯未点燃'); s.extinguish(); },
    placeTubeInBath(s) { requireState(!s.tubeInBath, '试管已在水浴'); s.putInBath(); },
    takeTubeFromBath(s) { requireState(s.tubeInBath, '试管不在水浴'); s.takeOut(); },
    addDiluteNitricAcid(s) { requireState(s.hno3Vol <= 0.2, '稀硝酸洗涤已经开始'); s.setHno3(1); requireState(s.hno3Vol > 0.2, '稀硝酸加入失败'); },
  },
  measurements: {
    elapsedSeconds: m('s', (s) => s.t),
    agno3Added: m('boolean', (s) => s.agAdded ? 1 : 0, { valueType: 'integer', precision: 1, method: 'boolean_as_0_1' }),
    ammoniaDrops: m('drop', (s) => s.nh3Drops, { valueType: 'integer', precision: 1 }),
    acetaldehydeDrops: m('drop', (s) => s.aldDrops, { valueType: 'integer', precision: 1 }),
    liquidVolumeML: m('mL', (s) => s.liqVol),
    bathTemperatureC: m('degC', (s) => s.bathT),
    tubeTemperatureC: m('degC', (s) => s.liqVol > 0.01 || s.tubeInBath ? s.tubeT : unavailable('TUBE_EMPTY_OR_NOT_IN_BATH'), {
      nullable: true, nullReasonCodes: ['TUBE_EMPTY_OR_NOT_IN_BATH'],
    }),
    tollensFraction: m('dimensionless', (s) => s.tollens),
    silverOxidePrecipitate: m('dimensionless', (s) => s.precip),
    excessAmmoniaFraction: m('dimensionless', (s) => s.excessNH3),
    silverMirrorCoverage: m('dimensionless', (s) => s.mirror),
    silverMirrorQuality: m('dimensionless', (s) => s.mirrorQ),
    silverPowderCoverage: m('dimensionless', (s) => s.powder),
    nitricAcidVolumeML: m('mL', (s) => s.hno3Vol),
    procedureStep: m('step', () => procedureStep(), { nullable: true, nullReasonCodes: ['PROCEDURE_STEP_UNAVAILABLE'], valueType: 'integer' }),
  },
  stateExtra(s) { return { stage: s.stage, lampOn: s.lampOn, tubeInBath: s.tubeInBath, mirrorFormed: s.mirrorFormed, mirrorGood: s.mirrorGood, washed: s.washed }; },
  warnings() { return ['chem-38 使用归一化银镜/银粉量与固定 2% 氨水；它不是独立 silver-mirror 页的摩尔守恒和洁净度等级模型。']; },
  boundary: commonBoundary('chem-38 特有的 AgNO₃→银氨溶液→乙醛水浴→稀硝酸洗涤流程，以及沉淀、银镜质量和误操作后果。', ['不提供独立 silver-mirror 页的碱洗/水洗/倾倒/盐酸路径；不模拟真实 Ag₃N 风险、膜厚、银的摩尔质量或任意试剂用量。']),
});

// ---------------------------------------------------------------------------
// 39 · functional-group tests
// ---------------------------------------------------------------------------
register('chemistry.macro.39-functional-groups', {
  title: '官能团检验汇总',
  advanceSeconds: 1,
  parameters: {
    sampleRoute: enumDef('未知样品 X', ['mix', 'ethanol', 'acetaldehyde', 'acetic', 'phenol', 'cyclohexene', 'acrylic'], 'mix', {
      mix: '丙烯酸+乙醛', ethanol: '乙醇', acetaldehyde: '乙醛', acetic: '乙酸',
      phenol: '苯酚', cyclohexene: '环己烯', acrylic: '丙烯酸',
    }),
    sampleVolumeML: paramDef('每管取样量', 'mL', 0.2, 2.5, 0.05, 1),
    bromineConcentration: paramDef('溴水浓度', 'mol/L', 0.02, 0.5, 0.01, 0.1),
    bathTemperature: paramDef('银镜水浴温度', 'degC', 40, 100, 1, 60),
    heatingRoute: enumDef('⑤ 号加热方式', ['bath', 'direct'], 'bath', { bath: '水浴', direct: '直接加热' }),
    tubeCleanliness: enumDef('⑤ 号试管内壁', ['clean', 'dirty'], 'clean', { clean: '洁净', dirty: '不洁净' }),
    tollensFreshness: enumDef('银氨溶液', ['fresh', 'stale'], 'fresh', { fresh: '现用现配', stale: '久置' }),
    agitation: enumDef('银镜加热时操作', ['still', 'shake'], 'still', { still: '静置', shake: '振荡' }),
  },
  mapping: {
    sampleRoute: 'sample', sampleVolumeML: 'dose', bromineConcentration: 'cBr2', bathTemperature: 'bathT',
    heatingRoute: 'heat', tubeCleanliness: 'clean', tollensFreshness: 'fresh', agitation: 'agitation',
  },
  locks: locked([
    'sampleRoute', 'sampleVolumeML', 'bromineConcentration', 'bathTemperature',
    'heatingRoute', 'tubeCleanliness', 'tollensFreshness', 'agitation',
  ], (s) => s.locked(), '开始检验后方案参数锁定；请重置后修改。'),
  actionLabels: {
    addBromineToTube1: '向 ① 号管加溴水', addFecl3ToTube2: '向 ② 号管加 FeCl₃',
    addLitmusToTube3: '向 ③ 号管加紫色石蕊', addBicarbonateToTube3: '向 ③ 号管加 NaHCO₃',
    addSodiumToTube4: '向 ④ 号管加金属钠', addTollensToTube5: '向 ⑤ 号管加银氨溶液',
    lightLamp: '点燃酒精灯', extinguishLamp: '熄灭酒精灯',
  },
  actions: {
    addBromineToTube1(s) { requireState(s.addReagent(0, 'br2') > 0, '溴水加入次数超限'); },
    addFecl3ToTube2(s) { requireState(s.addReagent(1, 'fecl3') > 0, 'FeCl₃ 加入次数超限'); },
    addLitmusToTube3(s) { requireState(s.addReagent(2, 'litmus') > 0, '石蕊加入次数超限'); },
    addBicarbonateToTube3(s) { requireState(s.addReagent(2, 'nahco3') > 0, 'NaHCO₃ 加入次数超限'); },
    addSodiumToTube4(s) { requireState(!s.naUsed && s.tubes[3].vol > 0.01, '钠已使用或 ④ 号管为空'); requireState(s.addNa(3) > 0, '钠加入失败'); },
    addTollensToTube5(s) { requireState(s.addReagent(4, 'tollens') > 0, '银氨溶液加入次数超限'); },
    lightLamp(s) { requireState(!s.lampOn, '酒精灯已点燃'); s.light(); },
    extinguishLamp(s) { requireState(s.lampOn, '酒精灯未点燃'); s.extinguish(); },
  },
  measurements: {
    elapsedSeconds: m('s', (s) => s.t),
    ...Object.fromEntries([0, 1, 2, 3, 4].flatMap((i) => [
      [`tube${i + 1}VolumeML`, m('mL', (s) => s.tubes[i].vol)],
      [`tube${i + 1}ProgressPercent`, m('%', (s) => s.progress(i))],
      [`tube${i + 1}GasAmountMmol`, m('mmol', (s) => s.tubes[i].gas)],
      [`tube${i + 1}EscapedGasMmol`, m('mmol', (s) => s.tubes[i].escaped)],
    ])),
    bromineResidualMmol: m('mmol', (s) => s.tubes[0].br2),
    phenolComplexMmol: m('mmol', (s) => s.tubes[1].complex),
    litmusColor: m('dimensionless', (s) => ({ red: 1, purple: 0, blue: -1 })[s.tubes[2].litmusColor] ?? unavailable('LITMUS_NOT_ADDED'), {
      nullable: true, nullReasonCodes: ['LITMUS_NOT_ADDED'], valueType: 'integer', precision: 1,
      description: '1=红，0=紫，-1=蓝；未加石蕊为空。',
    }),
    carbonDioxideAmountMmol: m('mmol', (s) => s.tubes[2].co2),
    hydrogenAmountMmol: m('mmol', (s) => s.tubes[3].h2),
    silverMirrorCoverage: m('dimensionless', (s) => s.tubes[4].mirror),
    silverMirrorQuality: m('dimensionless', (s) => s.tubes[4].mirrorQ),
    silverPowderCoverage: m('dimensionless', (s) => s.tubes[4].powder),
    procedureStep: m('step', () => procedureStep(), { nullable: true, nullReasonCodes: ['PROCEDURE_STEP_UNAVAILABLE'], valueType: 'integer' }),
  },
  stateExtra(s) { return { observations: s.observe(), inference: s.deduce(), evaluation: s.evaluate(), doses: s.doses, sodiumUsed: s.naUsed, lampOn: s.lampOn, tubeInBath: s.tubeInBath }; },
  warnings() { return ['溴水、FeCl₃、石蕊/NaHCO₃、钠和银镜共享同一份样品组成模型；醛基会干扰溴水对 C=C 的判断，结论中的 undetected 必须保留。']; },
  boundary: commonBoundary('固定五管官能团检验流程及七类样品的简化反应、气体、颜色、沉淀和银镜模型。', ['⑤ 号管初始即在水浴，页面未提供取出/再放入操作，因此不声明 placeTube5InBath；不支持自由合成新样品、任意试剂组合、酸性 KMnO₄ 等未建模检验，也不把钠反应等同于醇羟基的唯一证据。']),
});

// ---------------------------------------------------------------------------
// ammonia-fountain (independent, fixed recipe)
// ---------------------------------------------------------------------------
register('chemistry.macro.ammonia-fountain', {
  title: '氨气的喷泉实验（固定配方）',
  advanceSeconds: 1,
  parameters: {
    fixedReagentRecipe: enumDef('固定演示配方', ['ammonia_phenolphthalein'], 'ammonia_phenolphthalein', {
      ammonia_phenolphthalein: '0.530 L NH₃ + 酚酞水溶液',
    }, '该页没有可调反应条件；此项仅声明固定试剂与配方，不表示可切换路线。'),
  },
  mapping: { fixedReagentRecipe: '@constant' },
  actionLabels: {
    injectDropperWater: '挤压胶头滴管，注入少量水',
    openClamp: '打开止水夹形成喷泉', closeClamp: '关闭止水夹',
  },
  actions: {
    injectDropperWater(s) { requireState(!s.injected, '胶头滴管中的水已经注入'); requireState(s.squeeze(), '注水失败'); },
    openClamp(s) { requireState(!s.clampOpen, '止水夹已经打开'); s.toggleClamp(); requireState(s.clampOpen, '打开止水夹失败'); },
    closeClamp(s) { requireState(s.clampOpen, '止水夹已经关闭'); s.toggleClamp(); requireState(!s.clampOpen, '关闭止水夹失败'); },
  },
  measurements: {
    elapsedSeconds: m('s', (s) => s.t),
    pressureKPa: m('kPa', (s) => s.pressurekPa()),
    ammoniaGasMol: m('mol', (s) => s.nGas),
    dissolvedAmmoniaMol: m('mol', (s) => s.nAq),
    dissolvedFraction: m('dimensionless', (s) => s.dissolveFrac()),
    flaskLiquidML: m('mL', (s) => s.Vliq * 1000),
    beakerWaterML: m('mL', (s) => s.Vbeaker * 1000),
    flaskFillFraction: m('dimensionless', (s) => s.flaskFillFrac()),
    flowMLPerS: m('mL/s', (s) => s.flow),
    fountainIntensity: m('dimensionless', (s) => s.spray),
    flaskPH: m('pH', (s) => s.Vliq > 1e-6 ? s.pH : unavailable('NO_LIQUID_IN_FLASK'), {
      nullable: true, nullReasonCodes: ['NO_LIQUID_IN_FLASK'],
    }),
    indicatorRedness: m('dimensionless', (s) => s.Vliq > 1e-6 ? s.red : unavailable('NO_INDICATOR_SOLUTION_IN_FLASK'), {
      nullable: true, nullReasonCodes: ['NO_INDICATOR_SOLUTION_IN_FLASK'],
    }),
  },
  stateExtra(s) { return { phase: s.phase, clampOpen: s.clampOpen, injected: s.injected, tubeInLiquid: s.tubeInLiquid, done: s.done }; },
  warnings() { return ['该独立页没有参数面板：NH₃ 初始物质的量由 101325 Pa、0.530 L 和固定温度计算，烧杯初始水 0.750 L；酚酞为固定指示剂。']; },
  boundary: commonBoundary('固定氨气、水与酚酞配方的亨利溶解、压强差、管流、喷泉和氨水 pH 简化模型。', ['不可自定义氨浓度/体积、烧瓶容积、指示剂、烧杯水量或导管位置；这些常量没有正式参数入口，未宣称支持。']),
});

// ---------------------------------------------------------------------------
// chlorine-properties (independent)
// ---------------------------------------------------------------------------
register('chemistry.macro.chlorine-properties', {
  title: '氯气的制备与性质验证',
  advanceSeconds: 1,
  parameters: {
    hydrochloricAcidConcentration: paramDef('盐酸浓度', 'mol/L', 2, 12, 0.5, 12),
    manganeseDioxideAmountMol: paramDef('MnO₂ 用量', 'mol', 0.05, 0.3, 0.01, 0.15, '模型内部单位为 mol；UI 的克数是该摩尔量乘 86.94。'),
    drippingRateFactor: paramDef('滴加速率倍数', '×', 0.3, 3, 0.1, 1),
    heatingFactor: paramDef('酒精灯火力倍数', '×', 0.2, 1.6, 0.05, 1),
    naohConcentration: paramDef('尾气 NaOH 浓度', 'mol/L', 0.5, 4, 0.1, 2),
    tailGasRoute: enumDef('尾气吸收装置', ['funnel', 'tube', 'none'], 'funnel', { funnel: '倒扣漏斗', tube: '导管插入液面', none: '不吸收' }),
  },
  mapping: {
    hydrochloricAcidConcentration: 'cHCl', manganeseDioxideAmountMol: 'nMnO2',
    drippingRateFactor: 'drip', heatingFactor: 'heat', naohConcentration: 'cNaOH', tailGasRoute: 'tail',
  },
  locks: locked(['manganeseDioxideAmountMol'], (s) => s.mno2Added || s.mno2InSep > 0, 'MnO₂ 加入后锁定；请重置后修改。'),
  actionLabels: {
    addMno2ToFlask: '向烧瓶加入 MnO₂', addHclToFunnel: '向分液漏斗加入 60 mL 浓盐酸',
    openFunnelCock: '打开分液漏斗活塞', closeFunnelCock: '关闭分液漏斗活塞',
    lightLamp: '点燃酒精灯', extinguishLamp: '熄灭酒精灯',
    burnSodiumInChlorine: '钠在氯气中燃烧', burnCopperInChlorine: '铜在氯气中燃烧',
    burnIronInChlorine: '铁在氯气中燃烧', startHydrogenPurge: '氢气排尽空气',
    igniteHydrogen: '点燃氢气（先完成固定吹扫）', startChlorideSilverTest: '完成 Cl⁻ 的 AgNO₃ 自动检验流程',
  },
  actions: {
    addMno2ToFlask(s) { requireState(!s.mno2Added, 'MnO₂ 已加入'); requireState(s.addMnO2(), 'MnO₂ 加入失败'); },
    addHclToFunnel(s) { requireState(!s.hclAdded, '分液漏斗已有盐酸'); requireState(s.pourHCl(), '盐酸加入失败'); },
    openFunnelCock(s) { requireState(s.hclAdded, '请先向分液漏斗加入盐酸'); s.setCock(true); },
    closeFunnelCock(s) { s.setCock(false); },
    lightLamp(s) { requireState(!s.lampOn, '酒精灯已点燃'); s.setLamp(true); },
    extinguishLamp(s) { requireState(s.lampOn, '酒精灯未点燃'); s.setLamp(false); },
    burnSodiumInChlorine(s) { requireState(s.r2.na.stage === 0, '钠燃烧流程已开始'); requireState(s.burn('na'), '钠燃烧启动失败'); },
    burnCopperInChlorine(s) { requireState(s.r2.cu.stage === 0, '铜燃烧流程已开始'); requireState(s.burn('cu'), '铜燃烧启动失败'); },
    burnIronInChlorine(s) { requireState(s.r2.fe.stage === 0, '铁燃烧流程已开始'); requireState(s.burn('fe'), '铁燃烧启动失败'); },
    startHydrogenPurge(s) { requireState(s.r2.h2.stage === 0, '氢气流程已开始'); requireState(s.h2Purge(), '氢气吹扫启动失败'); },
    igniteHydrogen(s, { waitFor: wait }) {
      requireState(s.r2.h2.stage === 1, '请先执行 startHydrogenPurge');
      wait(() => s.r2.h2.purge >= 1, 8);
      requireState(s.h2Ignite(), '氢气吹扫完成后点燃失败');
    },
    startChlorideSilverTest(s, { waitFor: wait }) {
      requireState(s.r2.ag.stage === 0, '氯离子检验已开始');
      requireState(s.agTest(), '氯离子检验启动失败');
      wait(() => s.r2.ag.done, 16);
    },
  },
  measurements: {
    elapsedSeconds: m('s', (s) => s.t),
    reactionTemperatureC: m('degC', (s) => s.T),
    chlorineGenerationRateMolPerS: m('mol/s', (s) => s.rate),
    chlorineFlowMolPerS: m('mol/s', (s) => s.flow),
    chlorineInFlaskMol: m('mol', (s) => s.gFlask),
    collectedChlorineFraction: m('dimensionless', (s) => s.collectFill),
    propertyBottleChlorineFraction: m('dimensionless', (s) => s.propFill),
    dryClothBleachFraction: m('dimensionless', (s) => s.dryBleach),
    wetClothBleachFraction: m('dimensionless', (s) => s.wetBleach),
    starchKiBlueFraction: m('dimensionless', (s) => s.kiBlue),
    litmusRedFraction: m('dimensionless', (s) => s.litmusRed),
    litmusBleachFraction: m('dimensionless', (s) => s.litmusBleach),
    naohRemainingMol: m('mol', (s) => s.naohLeft),
    escapedChlorineMol: m('mol', (s) => s.escape),
    tailSuckbackFraction: m('dimensionless', (s) => s.suckback),
    leakLossChlorineMol: m('mol', (s) => s.leakLoss),
    hydrogenExplosionCount: m('count', (s) => s.h2Blasts, { valueType: 'integer', precision: 1 }),
    silverChloridePrecipitateFraction: m('dimensionless', (s) => s.r2.ag.precip),
  },
  stateExtra(s) { return { phase: s.phase, cockOpen: s.cockOpen, lampOn: s.lampOn, mno2Added: s.mno2Added, hclAdded: s.hclAdded, diluteAcid: s.diluteAcid, weakHeat: s.weakHeat, noTail: s.noTail, propertyStations: s.r2 }; },
  warnings() { return ['氯气制备、洗气、性质和尾气吸收是集成简化模型；错误的尾气/结束顺序、漏气和氢气未排尽会产生模型事故。']; },
  boundary: commonBoundary('浓盐酸与 MnO₂ 制氯、固定洗气/收集/尾气装置，以及燃烧、氯水漂白、石蕊/KI 和 AgNO₃ 检验的汇总模型。', ['未开放检漏分段动画、自由连接装置、氯水光照分解的独立操作、任意金属/试剂或真实气体安全控制；vNaOH 固定 0.200 L。']),
});

// ---------------------------------------------------------------------------
// feoh3-tyndall (independent)
// ---------------------------------------------------------------------------
register('chemistry.macro.feoh3-tyndall', {
  title: 'Fe(OH)₃ 胶体与丁达尔效应',
  advanceSeconds: 1,
  parameters: {
    heatingFactor: paramDef('酒精灯火力倍数', '×', 0.5, 1.5, 0.05, 1),
    waterKind: enumDef('水的种类', ['distilled', 'tap'], 'distilled', { distilled: '蒸馏水', tap: '自来水' }),
    ferricChlorideConcentration: enumDef('FeCl₃ 溶液', ['saturated', 'dilute'], 'saturated', { saturated: '饱和溶液', dilute: '稀溶液' }),
    laserColor: enumDef('激光颜色', ['red', 'green', 'violet'], 'red', { red: '红 650 nm', green: '绿 532 nm', violet: '蓝紫 405 nm' }),
  },
  mapping: { heatingFactor: 'heat', waterKind: 'waterKind', ferricChlorideConcentration: 'fecl3Conc', laserColor: 'laserColor' },
  locks: {
    ...locked(['waterKind'], (s) => s.water > 0.5, '加水后水质锁定；请重置后修改。'),
    ...locked(['ferricChlorideConcentration'], (s) => s.dropperLevel > 0.05 || s.drops > 0, '吸取或滴加 FeCl₃ 后浓度锁定；请重置后修改。'),
  },
  actionLabels: {
    addDistilledWater: '向制备烧杯加入 40 mL 水', fillDropper: '吸取 FeCl₃ 溶液',
    addFerricChlorideDrop: '滴加 1 滴 FeCl₃ 溶液', lightLamp: '点燃酒精灯',
    extinguishLampWithCap: '用灯帽熄灭酒精灯', moveBeakerToObservationBench: '将烧杯移到观察台',
    laserOnColloid: '激光照射胶体', laserOnNacl: '激光照射 NaCl 对照',
    laserOnCuso4: '激光照射 CuSO₄ 对照', laserOnWater: '激光照射纯水对照', laserOff: '关闭激光',
  },
  actions: {
    addDistilledWater(s) {
      requireState(s.water < 39.99, '烧杯已有 40 mL 水');
      const added = s.addWater(40);
      requireState(added > 0 && s.water >= 39.99, '加水失败');
    },
    fillDropper(s, { advance }) {
      requireState(s.dropperLevel <= 0.95, '滴管已吸满');
      pageAct('fill');
      waitFor(() => s.dropperLevel > 0.9, 6);
      advance(2); // allow the fixed return animation and controller to finish
    },
    addFerricChlorideDrop(s, { advance }) {
      requireState(s.dropperLevel >= 0.05, '请先吸取 FeCl₃ 溶液');
      requireState(s.hot(), '标准操作要求水沸腾后再滴加 FeCl₃；请先加热至沸腾');
      const before = s.drops;
      // The page's standard-mode guard accepts this action; explore mode avoids
      // step-order guards while preserving the same fixed controller.
      pageAct('drop', 1);
      for (let i = 0; i < 40 && s.drops === before; i += 1) advance(0.25);
      requireState(s.drops === before + 1, '固定滴加动画结束后滴数未增加');
      advance(2); // drop landing plus dropper return animation
    },
    lightLamp(s) { requireState(!s.lampOn, '酒精灯已点燃'); pageAct('lamp', true); waitFor(() => s.lampOn, 5); },
    extinguishLampWithCap(s) { requireState(s.lampOn, '酒精灯未点燃'); pageAct('cap'); waitFor(() => !s.lampOn && s.capped, 6); },
    moveBeakerToObservationBench(s) { requireState(!s.beakerOnBench, '烧杯已在观察台'); pageAct('move'); waitFor(() => s.beakerOnBench, 6); },
    laserOnColloid(s, { advance }) { requireState(s.beakerOnBench, '请先把胶体烧杯移到观察台'); advance(1.5); pageAct('laser', 'colloid'); waitFor(() => s.laserOn && s.laserTarget === 'colloid', 5); advance(1.2); },
    laserOnNacl(s, { advance }) { advance(1.5); pageAct('laser', 'nacl'); waitFor(() => s.laserOn && s.laserTarget === 'nacl', 5); advance(1.2); },
    laserOnCuso4(s, { advance }) { advance(1.5); pageAct('laser', 'cuso4'); waitFor(() => s.laserOn && s.laserTarget === 'cuso4', 5); advance(1.2); },
    laserOnWater(s, { advance }) { advance(1.5); pageAct('laser', 'water'); waitFor(() => s.laserOn && s.laserTarget === 'water', 5); advance(1.2); },
    laserOff(s, { advance }) { advance(1.5); pageAct('laser', null); waitFor(() => !s.laserOn && !s.laserTarget, 5); },
  },
  measurements: {
    elapsedSeconds: m('s', (s) => s.t),
    waterVolumeML: m('mL', (s) => s.water),
    solutionVolumeML: m('mL', (s) => s.volume()),
    ferricChlorideDrops: m('drop', (s) => s.drops, { valueType: 'integer', precision: 1 }),
    temperatureC: m('degC', (s) => s.water > 0.01 ? s.T : unavailable('BEAKER_EMPTY'), { nullable: true, nullReasonCodes: ['BEAKER_EMPTY'] }),
    boilingFraction: m('dimensionless', (s) => s.boil),
    colloidFormationFraction: m('dimensionless', (s) => s.colloid),
    coagulationFraction: m('dimensionless', (s) => s.floc),
    overheatingSeconds: m('s', (s) => s.overheat),
    coldWaterDrops: m('drop', (s) => s.dripCold, { valueType: 'integer', precision: 1 }),
    laserScattering: m('dimensionless', (s) => s.laserTarget ? s.scatter[s.laserTarget] ?? 0 : unavailable('LASER_NOT_ON_TARGET'), {
      nullable: true, nullReasonCodes: ['LASER_NOT_ON_TARGET'],
    }),
    laserObservedColloid: m('boolean', (s) => s.seen.colloid ? 1 : 0, { valueType: 'integer', precision: 1, method: 'boolean_as_0_1' }),
    laserObservedNacl: m('boolean', (s) => s.seen.nacl ? 1 : 0, { valueType: 'integer', precision: 1, method: 'boolean_as_0_1' }),
    laserObservedCuso4: m('boolean', (s) => s.seen.cuso4 ? 1 : 0, { valueType: 'integer', precision: 1, method: 'boolean_as_0_1' }),
    laserObservedWater: m('boolean', (s) => s.seen.water ? 1 : 0, { valueType: 'integer', precision: 1, method: 'boolean_as_0_1' }),
  },
  stateExtra(s) { return { phase: s.phase, lampOn: s.lampOn, capped: s.capped, beakerOnBench: s.beakerOnBench, laserOn: s.laserOn, laserTarget: s.laserTarget, seen: s.seen }; },
  warnings() { return ['丁达尔散射强弱是模型归一化量；激光需要停留在目标上约 1 秒才记为已观察。']; },
  boundary: commonBoundary('40 mL 水、FeCl₃ 水解成胶、聚沉与四类分散系在三种激光颜色下的简化散射模型。', ['未开放玻璃棒搅拌和端走热烧杯的独立固定动作；不模拟真实粒径分布、光谱、激光功率或任意对照液体。']),
});

// ---------------------------------------------------------------------------
// silver-mirror (independent; distinct from chem-38)
// ---------------------------------------------------------------------------
register('chemistry.macro.silver-mirror', {
  title: '乙醛的银镜反应（独立页）',
  advanceSeconds: 1,
  parameters: {
    silverNitratePercent: paramDef('AgNO₃ 浓度', '%', 0.5, 4, 0.1, 2),
    silverNitrateVolumeML: paramDef('AgNO₃ 用量', 'mL', 0.5, 1.5, 0.1, 1),
    ammoniaPercent: paramDef('稀氨水浓度（以 NH₃ 计）', '%', 1, 5, 0.1, 2),
    acetaldehydeDrops: paramDef('乙醛用量', 'drop', 1, 8, 1, 3),
    heatingFactor: paramDef('酒精灯火力倍数', '×', 0.3, 1.8, 0.05, 1),
  },
  mapping: {
    silverNitratePercent: 'cAgNO3', silverNitrateVolumeML: 'vAgNO3',
    ammoniaPercent: 'cNH3', acetaldehydeDrops: 'vCHO', heatingFactor: 'heat',
  },
  locks: {
    ...locked(['silverNitratePercent', 'silverNitrateVolumeML'], (s) => s.agAdded, 'AgNO₃ 加入后锁定；请重置后修改。'),
    ...locked(['ammoniaPercent'], (s) => s.nh3Added, '氨水加入后浓度锁定；请重置后修改。'),
    ...locked(['acetaldehydeDrops'], (s) => s.choAdded, '乙醛加入后用量锁定；请重置后修改。'),
  },
  actionLabels: {
    washWithNaoh: '用稀 NaOH 碱洗试管', rinseWithWater: '用水冲洗试管', dumpTube: '将试管液体倒入废液缸',
    shakeTube: '振荡试管', addAgno3Drop: '滴加 1 滴 AgNO₃', addNh3Drop: '滴加 1 滴稀氨水',
    addAcetaldehydeDrop: '滴加 1 滴乙醛', lightLamp: '点燃酒精灯', extinguishLamp: '熄灭酒精灯',
    placeTubeInBath: '将试管放入水浴', takeTubeFromBath: '从水浴取出试管',
    directFlameHeatOn: '切换为直接火焰加热', directFlameHeatOff: '停止直接火焰加热',
    addHclToTube: '向试管加入盐酸（错误操作）', treatWasteWithHcl: '用盐酸处理废液',
  },
  actions: {
    washWithNaoh(s) { requireState(!s.naohWashed, '已经碱洗'); requireState(s.addNaOH(), '碱洗失败'); },
    rinseWithWater(s) { requireState(!s.rinsed, '已经水洗'); requireState(s.addWater(), '水洗失败'); },
    dumpTube(s) {
      // After a wash, the page's dump sequence must also clear the rinse
      // liquid; a second empty dump is the model's accepted completion path.
      requireState(s.vTube > 1e-9 || s.naohWashed || s.rinsed, '试管中没有可倾倒液体');
      requireState(s.dump(), '倾倒失败');
    },
    shakeTube(s) { requireState(s.shake(), '试管中没有液体，不能振荡'); },
    addAgno3Drop(s) { const before = s.vAg; requireState(s.dropAg() && s.vAg > before, 'AgNO₃ 滴管余量不足'); },
    addNh3Drop(s) { const before = s.vNH3; requireState(s.dropNH3() && s.vNH3 > before, '氨水滴管余量不足'); },
    addAcetaldehydeDrop(s) { const before = s.vCHO; requireState(s.dropCHO() && s.vCHO > before, '乙醛滴管余量不足'); },
    lightLamp(s) { requireState(!s.lampOn, '酒精灯已点燃'); s.setLamp(true); },
    extinguishLamp(s) { requireState(s.lampOn, '酒精灯未点燃'); s.setLamp(false); },
    placeTubeInBath(s) { requireState(!s.inBath, '试管已在水浴'); s.setBath(true); },
    takeTubeFromBath(s) { requireState(s.inBath, '试管不在水浴'); s.setBath(false); },
    directFlameHeatOn(s) { requireState(!s.directHeat, '直接加热已开启'); s.setDirectHeat(true); },
    directFlameHeatOff(s) { requireState(s.directHeat, '直接加热未开启'); s.setDirectHeat(false); },
    addHclToTube(s) { requireState(s.addHClToTube(), '需要试管内仍有银'); },
    treatWasteWithHcl(s) { requireState(!s.wasteTreated, '废液已处理'); requireState(s.treatWaste(), '废液处理失败'); },
  },
  measurements: {
    elapsedSeconds: m('s', (s) => s.t),
    cleanLevel: m('dimensionless', (s) => s.clean, { valueType: 'integer', precision: 1, description: '0 未洗，1 仅碱洗，2 碱洗并水洗且完成倾倒。' }),
    tubeVolumeML: m('mL', (s) => s.vTube * 1000),
    silverAmountMol: m('mol', (s) => s.nAg),
    ammoniaAmountMol: m('mol', (s) => s.nNH3),
    acetaldehydeAmountMol: m('mol', (s) => s.nCHO),
    silverComplexMol: m('mol', (s) => s.nComplex),
    silverOxidePrecipitateMol: m('mol', (s) => s.precip),
    silverChlorideMol: m('mol', (s) => s.nAgCl),
    reactedSilverMol: m('mol', (s) => s.nReacted),
    mirrorSilverMol: m('mol', (s) => s.nMirror),
    powderSilverMol: m('mol', (s) => s.nPowder),
    mirrorCoverage: m('dimensionless', (s) => s.mirror),
    mirrorQuality: m('dimensionless', (s) => s.mirrorQ),
    bathTemperatureC: m('degC', (s) => s.T),
    tubeTemperatureC: m('degC', (s) => s.Ttube),
    ammoniaOverdoseFraction: m('dimensionless', (s) => s.nh3Over()),
    acetaldehydeOverdoseFraction: m('dimensionless', (s) => s.choOver()),
    conversionFraction: m('dimensionless', (s) => s.convFrac()),
    wasteVolumeML: m('mL', (s) => s.vWaste * 1000),
  },
  stateExtra(s) { return { phase: s.phase, clean: s.clean, lampOn: s.lampOn, inBath: s.inBath, directHeat: s.directHeat, shook: s.shook, acidHit: s.acidHit, alkaliHit: s.alkaliHit, mirrorOk: s.mirrorOk() }; },
  warnings() { return ['独立 silver-mirror 页以升/摩尔和洁净度等级计算；与 chem-38 的百分比、滴加和归一化银镜模型不同。']; },
  boundary: commonBoundary('独立页的碱洗-水洗-倾倒洁净流程、逐滴配银氨、乙醛还原、水浴/直接加热、振荡、盐酸破坏和废液处理模型。', ['不把参数 vCHO 当作已加入体积；实际滴数由 dropCHO 推进。未模拟真实洗涤化验、危险废物处置或任意盐酸/碱液用量。']),
});

// ---------------------------------------------------------------------------
// Mount and manifest generation support
// ---------------------------------------------------------------------------
async function mount() {
  const script = Array.from(document.scripts).find((item) => (
    item.src && item.src.includes('/assets/lab-bridge/chem-macro-c.js')
  ));
  const experimentId = script?.dataset.chemExperiment;
  const config = configs[experimentId];
  if (!config) throw new Error(`未知化学批次 C 适配器：${experimentId || '(missing data-chem-experiment)'}`);

  const getState = (s) => ({
    ...baseState(s, config.mapping),
    ...(config.stateExtra ? config.stateExtra(s) : {}),
  });
  const getMeasurements = (s) => makeMeasurements(s, config.measurements);
  const actionHandlers = {
    reset() {
      const current = sim();
      const preserved = Object.fromEntries(Object.keys(config.mapping).map((name) => [name, readParam(current, config.mapping[name])]));
      ownerApi().reset();
      for (const [name, value] of Object.entries(preserved)) {
        if (config.mapping[name] !== '@constant') applyOne(sim(), config.mapping[name], value);
      }
      syncParams();
      return getState(sim());
    },
    advanceTime() {
      advance(config.advanceSeconds || 1);
      return getState(sim());
    },
  };
  for (const [name, handler] of Object.entries(config.actions)) {
    actionHandlers[name] = () => {
      const current = sim();
      handler(current, {
        advance,
        waitFor: (predicate, seconds = 8) => waitFor(predicate, seconds),
      });
      syncParams();
      return getState(sim());
    };
  }

  const response = await fetch(new URL('./capabilities.v1.json', window.location.href), { cache: 'no-store' });
  if (!response.ok) throw new Error(`能力清单加载失败：${response.status}`);
  const capability = await response.json();
  if (capability.experimentId !== experimentId) throw new Error('能力清单 experimentId 不匹配');

  const runtime = new LabRuntime({
    window,
    experimentId,
    variantId: capability.variantId || '',
    validateParams(rawParams) {
      const base = validateSchemaParams(capability.parameters, rawParams);
      if (!base.ok) return base;
      const current = sim();
      for (const [name, lock] of Object.entries(config.locks || {})) {
        if (!Object.hasOwn(base.value, name)) continue;
        if (lock.when(current) && readParam(current, config.mapping[name]) !== base.value[name]) {
          return { ok: false, errors: [{ field: name, code: lock.code, message: lock.message }] };
        }
      }
      return base;
    },
    applyParams(rawParams) {
      const current = sim();
      for (const [name, value] of Object.entries(rawParams)) {
        if (Object.hasOwn(config.mapping, name)) applyOne(current, config.mapping[name], value);
      }
      syncParams();
    },
    run() {
      const current = sim();
      return {
        result: { adapterVersion: ADAPTER_VERSION, model: experimentId, state: getState(current) },
        measurements: getMeasurements(current),
        warnings: config.warnings(current),
      };
    },
    getMeasurements() {
      const current = sim();
      return { values: getMeasurements(current), warnings: config.warnings(current) };
    },
    actions: Object.fromEntries(Object.entries(actionHandlers).map(([name, handler]) => [name, async (args) => {
      if (args && Object.keys(args).length) fail(ERROR_CODES.INVALID_ACTION, `${name} 不接受参数`);
      return handler();
    }])),
  });
  runtime.attach();
  window.__vepLabRuntime = runtime;
  window.__vepLabCapability = capability;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  await mount();
}

export { configs, makeMeasurements, measurementManifest, baseState, register, paramDef, enumDef, locked, m, unavailable, advance, waitFor, pageAct, requireState, runModelLoop, fail, ADAPTER_VERSION };
