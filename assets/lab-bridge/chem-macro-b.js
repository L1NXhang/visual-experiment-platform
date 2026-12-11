/**
 * Batch B controlled adapter for chemistry macro experiments 19-30.
 * Fixed experiment-specific allowlists only: no selectors, eval, arbitrary
 * methods, action arguments, custom durations or generic DOM commands.
 */
import { mountCapabilityRuntime, measured } from './capability-runtime.js';
import { ProtocolError, ERROR_CODES } from './protocol.js';

const ADAPTER_VERSION = 1;
const IDS = {
  19: 'chemistry.macro.19-na2co3-nahco3',
  20: 'chemistry.macro.20-chlorine-water',
  21: 'chemistry.macro.21-molar-solution',
  22: 'chemistry.macro.22-feoh2-preparation',
  23: 'chemistry.macro.23-fe2-fe3',
  24: 'chemistry.macro.24-so2-properties',
  25: 'chemistry.macro.25-conc-h2so4',
  26: 'chemistry.macro.26-nh3-preparation',
  27: 'chemistry.macro.27-fountain',
  28: 'chemistry.macro.28-galvanic-cell',
  29: 'chemistry.macro.29-methane-chlorination',
  30: 'chemistry.macro.30-ethanol-oxidation',
};

function fail(code, message, details = null) {
  throw new ProtocolError(code, message, details ? { details } : {});
}
function ensure(condition, message, code = 'ACTION_PRECONDITION_FAILED') {
  if (!condition) fail(code, message);
}
function api() {
  const value = window.__af;
  if (!value) fail(ERROR_CODES.NOT_READY, '化学实验模型尚未就绪');
  return value;
}
function sim() {
  const owner = api();
  const value = typeof owner.sim === 'function' ? owner.sim() : owner.sim;
  if (!value || !value.P) fail(ERROR_CODES.NOT_READY, '化学实验仿真状态尚未就绪');
  // chem-19 keeps parameters/methods on Sim and all dynamic quantities on S.
  if (value.S && typeof value.addOuter === 'function' && !Object.hasOwn(value, 'clipOpen')) {
    return new Proxy(value, {
      get(target, key, receiver) {
        if (key in target) return Reflect.get(target, key, receiver);
        return target.S[key];
      },
      set(target, key, valueToSet, receiver) {
        if (key in target || !(key in target.S)) return Reflect.set(target, key, valueToSet, receiver);
        target.S[key] = valueToSet;
        return true;
      },
    });
  }
  return value;
}
function round(value, digits = 4) {
  return typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}
function flag(value) { return value ? 1 : 0; }
function measurement(value, unit, method, precision, reason = null) {
  const finite = typeof value === 'number' && Number.isFinite(value);
  return measured(finite ? value : null, unit, method, precision,
    finite ? null : (reason || 'VALUE_UNAVAILABLE'));
}
function readings(s, definitions) {
  return Object.fromEntries(definitions.map(([name, value, unit, method, precision, reason]) => [
    name, measurement(value, unit, method, precision, reason),
  ]));
}
function readParam(s, internal) { return s.P[internal]; }
function mappedParams(s, mapping) {
  return Object.fromEntries(Object.entries(mapping).map(([canonical, internal]) => [
    canonical, readParam(s, internal),
  ]));
}
function procedureStep() {
  const modes = window.AF?.Modes;
  if (!modes || typeof modes.stepIndex !== 'function') return null;
  const value = modes.stepIndex();
  return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
}
function syncParams() {
  const paramsApi = window.AF?.Params;
  if (paramsApi && typeof paramsApi.sync === 'function') paramsApi.sync();
}
function checkLocks(s, mapping, rawParams, locks) {
  for (const [canonical, lock] of Object.entries(locks || {})) {
    if (!Object.hasOwn(rawParams, canonical)) continue;
    if (lock.when(s) && s.P[mapping[canonical]] !== rawParams[canonical] && !lock.resetsModel) {
      return { ok: false, errors: [{ field: canonical, code: lock.code, message: lock.message }] };
    }
  }
  return { ok: true, value: rawParams };
}
function applyMappedParams(s, rawParams, mapping, options = {}) {
  for (const [canonical, internal] of Object.entries(mapping)) {
    if (!Object.hasOwn(rawParams, canonical)) continue;
    if (!(internal in s.P)) fail('PARAMETER_UNSUPPORTED', `模型不支持参数 ${canonical}`);
    if (options.direct === true) {
      s.P[internal] = rawParams[canonical];
      continue;
    }
    if (typeof s.setParam !== 'function') fail('PARAMETER_UNSUPPORTED', `模型不支持参数 ${canonical}`);
    const accepted = s.setParam(internal, rawParams[canonical]);
    if (accepted === false && s.P[internal] !== rawParams[canonical]) {
      fail('PARAMETER_LOCKED', `${canonical} 当前已锁定，请重置后修改`);
    }
  }
  if (typeof options.after === 'function') options.after(s);
  for (const [canonical, internal] of Object.entries(mapping)) {
    if (Object.hasOwn(rawParams, canonical) && s.P[internal] !== rawParams[canonical]) {
      fail('PARAM_APPLY_FAILED', `${canonical} 应用后回读不一致`, {
        expected: rawParams[canonical], actual: s.P[internal],
      });
    }
  }
  syncParams();
}
function baseState(s, mapping, extra = {}) {
  return {
    t: round(s.t ?? s.time, 3),
    step: procedureStep(),
    params: mappedParams(s, mapping),
    ...extra,
  };
}
function stepModel(s, seconds, maxStep = 0.05) {
  let left = Math.max(0, seconds);
  const fn = typeof s.step === 'function' ? s.step : s.tick;
  ensure(typeof fn === 'function', '模型不允许固定步进', 'ACTION_UNAVAILABLE');
  while (left > 1e-9) {
    const dt = Math.min(maxStep, left);
    fn.call(s, dt);
    left -= dt;
  }
  return s;
}
function processUntil(s, predicate, process, options = {}) {
  const maxSeconds = options.maxSeconds || 60;
  const dt = options.stepSeconds || 0.05;
  let used = 0;
  while (!predicate() && used < maxSeconds) {
    process(dt);
    if (typeof s.tick === 'function') s.tick(dt);
    else if (typeof s.step === 'function') s.step(dt);
    used += dt;
  }
  ensure(predicate(), options.message || '固定步进内未达到动作终点', 'ACTION_INCOMPLETE');
  return used;
}
function advanceUntil(s, predicate, options = {}) {
  const maxSeconds = options.maxSeconds || 60;
  const stepSeconds = options.stepSeconds || 0.05;
  let used = 0;
  while (!predicate() && used < maxSeconds) {
    stepModel(s, stepSeconds, stepSeconds);
    used += stepSeconds;
  }
  ensure(predicate(), options.message || '固定步进内未达到动作终点', 'ACTION_INCOMPLETE');
  return used;
}
function ownerAct(name) {
  const owner = api();
  ensure(typeof owner.act === 'function', '页面未开放语义动作', 'ACTION_UNAVAILABLE');
  return owner.act(name);
}
function resetWithParams(mapping) {
  const old = sim();
  const preserved = Object.fromEntries(Object.entries(mapping).map(([, internal]) => [
    internal, old.P[internal],
  ]));
  const owner = api();
  if (typeof old.reset === 'function') {
    try { old.reset(true); } catch { old.reset(); }
  }
  else if (typeof owner.reset === 'function') owner.reset();
  else if (owner.app && typeof owner.app.resetAll === 'function') owner.app.resetAll(true);
  const current = sim();
  const canonicalByInternal = Object.fromEntries(Object.entries(mapping)
    .map(([canonical, internal]) => [internal, canonical]));
  const restored = Object.fromEntries(Object.entries(preserved)
    .map(([internal, value]) => [canonicalByInternal[internal] || internal, value]));
  applyMappedParams(current, restored, mapping);
  syncParams();
  return current;
}
function elapsedBefore(s) { return s.t ?? s.time ?? 0; }
function verifyTimeAdvanced(s, before) {
  ensure((s.t ?? s.time ?? 0) > before + 1e-6, '固定步进未推进模型时间', 'ACTION_NOT_EFFECTIVE');
}

const map19 = {
  flameTemp: 'flameTemp', acidConc: 'acidConc', outerSample: 'outerSample',
  innerSample: 'innerSample', nested: 'nested', reagent: 'reagent',
};
const map20 = { flow: 'flow', light: 'light', tail: 'tail', clothPair: 'pair' };
const map21 = {
  cTarget: 'cTarget', solidMass: 'mSolid', sight: 'eye', washes: 'wash', cool: 'cool',
};
const map22 = {
  feso4C: 'feso4C', naohC: 'naohC', dropRate: 'rate', observationTime: 'exposeT',
  water: 'water', oilSeal: 'seal', tipMode: 'tipMode',
};
const map23 = {
  ironConcentration: 'cFe', dropVolume: 'vAdd', oxidant: 'oxi',
  fecl2Freshness: 'fresh', sample1: 'sample',
};
const map24 = {
  flow: 'flow', heat: 'heat', fuchsinConcentration: 'conc', tail: 'tail', limewater: 'lime',
};
const map25 = {
  acidVolume: 'acidVol', copperMass: 'cuMass', flameTemperature: 'flameT',
  waterVolume: 'waterVol', pourRate: 'pourRate', sugarAcidVolume: 'sugarAcid', dryingGas: 'gas',
};
const map26 = {
  heat: 'heat', mixtureMass: 'mix', dryer: 'dryer', tilt: 'tilt',
  preheat: 'preheat', seal: 'seal', testPaper: 'paper',
};
const map27 = {
  gas: 'gas', liquid: 'liquid', fillFraction: 'fill', dropWaterML: 'drop',
  beakerWaterL: 'water', leak: 'leak', indicator: 'indicator', temperatureC: 'temp',
};
const map28 = {
  acidConcentration: 'cAcid', electrodeGapCM: 'gap', temperatureC: 'temp',
  electrolyte: 'electrolyte', meterRangeA: 'range',
};
const map29 = {
  light: 'light', flow: 'flow', ratio: 'ratio', bath: 'bath', hood: 'hood',
};
const map30 = {
  flameTemperature: 'flameT', wireTurns: 'turns', ethanolVolumeML: 'ethV',
  flameZone: 'flamePos', insertionMode: 'insertMode', cuoh2Condition: 'cuoh2',
};

const configs = {
  [IDS[19]]: {
    mapping: map19,
    locks: {
      outerSample: { when: (s) => s.nOut > 1e-9, code: 'PARAMETER_LOCKED_AFTER_SAMPLE' },
      innerSample: { when: (s) => s.nIn > 1e-9, code: 'PARAMETER_LOCKED_AFTER_SAMPLE' },
      acidConc: { when: (s) => s.av3 > 0.01 || s.av4 > 0.01, code: 'PARAMETER_LOCKED_AFTER_ACID' },
      reagent: { when: (s) => s.r5 > 0.01 || s.r6 > 0.01, code: 'PARAMETER_LOCKED_AFTER_REAGENT' },
    },
    state(s) {
      return baseState(s, map19, {
        phase: s.crack ? 'cracked' : s.lamp ? 'heating' : 'idle',
        outerSampleMol: round(s.nOut, 6), innerSampleMol: round(s.nIn, 6),
        outerTempC: round(s.Tout, 2), innerTempC: round(s.Tin, 2),
        outerDecomposedMol: round(s.decOut, 6), innerDecomposedMol: round(s.decIn, 6),
        outerCo2Mol: round(s.co2Out, 6), innerCo2Mol: round(s.co2In, 6),
        tube3AcidML: round(s.av3, 3), tube4AcidML: round(s.av4, 3),
        tube5ReagentML: round(s.r5, 3), tube6ReagentML: round(s.r6, 3),
        limeATurbidity: round(s.turA, 4), limeBTurbidity: round(s.turB, 4),
        backflowMol: round(s.back, 7), cracked: flag(s.crack),
      });
    },
    measurements(s) {
      const vm = window.AF?.SimC?.VM || 22400;
      return readings(s, [
        ['outerTemperatureC', s.Tout, 'degC', 'outer_tube_heat_balance', 0.1],
        ['innerTemperatureC', s.Tin, 'degC', 'inner_tube_indirect_heat_balance', 0.1],
        ['outerDecomposedMMol', s.decOut * 1000, 'mmol', 'nahco3_decomposition_stoichiometry', 0.001],
        ['innerDecomposedMMol', s.decIn * 1000, 'mmol', 'nahco3_decomposition_stoichiometry', 0.001],
        ['outerCo2ML', (s.co2Out + s.co2_3) * vm, 'mL', 'co2_mol_volume_and_reaction_extent', 0.1],
        ['innerCo2ML', (s.co2In + s.co2_4) * vm, 'mL', 'co2_mol_volume_and_reaction_extent', 0.1],
        ['outerGasRateMLPerSecond', (s.flowOut + s.rate3) * vm, 'mL/s', 'gas_flow_and_acid_reaction_rate', 0.01],
        ['innerGasRateMLPerSecond', (s.flowIn + s.rate4) * vm, 'mL/s', 'gas_flow_and_acid_reaction_rate', 0.01],
        ['limeATurbidityPercent', s.turA * 100, '%', 'caCO3_turbidity_model', 0.1],
        ['limeBTurbidityPercent', s.turB * 100, '%', 'caCO3_turbidity_model', 0.1],
        ['tube3AcidVolumeML', s.av3, 'mL', 'fixed_acid_addition_and_cap', 0.01],
        ['tube4AcidVolumeML', s.av4, 'mL', 'fixed_acid_addition_and_cap', 0.01],
        ['tube5PrecipitateLevel', s.p5, 'fraction', 'cacl2_or_lime_precipitation_model', 0.01],
        ['tube6PrecipitateLevel', s.p6, 'fraction', 'cacl2_or_lime_precipitation_model', 0.01],
        ['backflowMMol', s.back * 1000, 'mmol', 'cooling_contraction_backflow_model', 0.001],
        ['elapsedSeconds', s.t, 's', 'model_simulation_clock', 0.1],
        ['procedureStep', procedureStep(), 'step', 'guided_mode_step_index', 1, 'GUIDED_MODE_UNAVAILABLE'],
      ]);
    },
    actions: {
      addOuterSample(s) { ensure(s.addOuter(), '外管已有样品或加入未被接受'); },
      addInnerSample(s) { ensure(s.addInner(), '内管已有样品或加入未被接受'); },
      assembleApparatus(s) {
        s.setNested(true); s.setInnerPlug(true); s.setOuterPlug(true);
        ensure(s.nested && s.innerPlug && s.outerPlug, '套管与导管未形成密封');
      },
      lightLamp(s) { s.setCap(false); s.setLamp(true); ensure(s.lamp, '酒精灯未点燃'); },
      extinguishLamp(s) { s.setCap(true); ensure(s.cap && !s.lamp, '酒精灯未熄灭'); },
      liftDeliveryTube(s) { s.setLift(true); ensure(s.lift, '导管未移出石灰水'); },
      addNa2CO3ToTube3(s) { ensure(s.addSolid(3, 'na2co3'), '③ 已有固体'); },
      addNaHCO3ToTube4(s) { ensure(s.addSolid(4, 'nahco3'), '④ 已有固体'); },
      addAcidToTube3(s) { ensure(s.addAcid(3), '③ 不能继续加酸'); },
      addAcidToTube4(s) { ensure(s.addAcid(4), '④ 不能继续加酸'); },
      addReagentToTube5(s) { ensure(s.addReagent(5), '⑤ 不能继续加检验试剂'); },
      addReagentToTube6(s) { ensure(s.addReagent(6), '⑥ 不能继续加检验试剂'); },
      advanceTime(s) { const before = elapsedBefore(s); api().advance(2); verifyTimeAdvanced(sim(), before); },
    },
    reset: () => resetWithParams(map19),
    warnings: () => ['仅比较页面既定 Na2CO3/NaHCO3 热分解、两步酸反应与沉淀模型；不是真实药品测量。'],
  },

  [IDS[20]]: {
    mapping: map20,
    locks: {
      flow: { when: (s) => s.gasLeft < 249.9, code: 'PARAMETER_LOCKED_AFTER_GAS_FLOW' },
      tail: { when: (s) => s.gasLeft < 249.9, code: 'PARAMETER_LOCKED_AFTER_GAS_FLOW' },
      clothPair: { when: (s) => s.dryIn || s.wetIn, code: 'PARAMETER_LOCKED_AFTER_CLOTH_PLACEMENT' },
    },
    state(s) {
      return baseState(s, map20, {
        phase: s.phase, clipOpen: flag(s.clipOpen), gasLeftML: round(s.gasLeft, 2),
        chlorineWaterLevel: round(s.cWater, 4), dryIn: flag(s.dryIn), wetIn: flag(s.wetIn),
        tube1: flag(s.tube1), tube2: flag(s.tube2), tube3: flag(s.tube3),
        litmusAdded: flag(s.litmusAdded), agAdded: flag(s.agAdded), lampOn: flag(s.lampOn),
        oxygenLevel: round(s.o2, 4), splintIn: flag(s.splintIn),
      });
    },
    measurements(s) {
      return readings(s, [
        ['chlorineFlowMLPerSecond', s.flowNow, 'mL/s', 'chlorine_gas_flow_model', 0.01],
        ['gasReserveML', s.gasLeft, 'mL', '250_mL_chlorine_reserve', 0.1],
        ['chlorineWaterConcentrationPercent', s.cWater * 100, '%', 'chlorine_dissolution_saturation_model', 0.1],
        ['escapedChlorineML', s.escape, 'mL', 'uncovered_tail_gas_escape_model', 0.1],
        ['dryClothBleachPercent', s.dryBleach * 100, '%', 'dry_chlorine_no_bleaching_model', 0.1],
        ['wetClothBleachPercent', s.wetBleach * 100, '%', 'hypochlorous_acid_bleaching_model', 0.1],
        ['litmusRedLevel', s.litmusRed, 'fraction', 'acid_red_color_development', 0.01],
        ['litmusBleachLevel', s.litmusBleach, 'fraction', 'hclo_bleaching_after_red', 0.01],
        ['agclPrecipitateLevel', s.agPrecip, 'fraction', 'chloride_silver_nitrate_precipitation', 0.01],
        ['oxygenAccumulationLevel', s.o2, 'fraction', 'hclo_photodecomposition_oxygen_model', 0.01],
        ['splintCombustionLevel', s.splintLit, 'fraction', 'glowing_splint_rekindle_model', 0.01],
        ['elapsedSeconds', s.t, 's', 'model_simulation_clock', 0.1],
        ['procedureStep', procedureStep(), 'step', 'guided_mode_step_index', 1, 'GUIDED_MODE_UNAVAILABLE'],
      ]);
    },
    actions: {
      openClip(s) {
        s.clipOpen = true;
        if (s.cWater <= 0.02) advanceUntil(s, () => s.cWater > 0.03, { maxSeconds: 120, message: '氯水浓度未达到取样阈值' });
        ensure(s.clipOpen, '止水夹未打开');
      },
      placeCloths(s) {
        s.plateOff = true; s.dryIn = true; s.wetIn = true;
        ensure(s.dryIn && s.wetIn, '干湿布条未放入');
      },
      fillChlorineWater(s) {
        ensure(s.cWater > 0.02, '先打开止水夹制备氯水');
        s.tube1 = true; s.tube2 = true; s.tube3 = true;
        ensure(s.tube1 && s.tube2 && s.tube3, '氯水未加入三支试管');
      },
      addLitmus(s) { ensure(s.tube1, '试管①尚未加入氯水'); s.litmusAdded = true; ensure(s.litmusAdded, '石蕊未加入'); },
      addSilverNitrate(s) { ensure(s.tube2, '试管②尚未加入氯水'); s.agAdded = true; ensure(s.agAdded, 'AgNO3 未加入'); },
      turnOnUvLamp(s) { s.lampOn = true; ensure(s.lampOn, '紫外灯未打开'); },
      testWithSplint(s) {
        ensure(s.tube3, '试管③尚未加入氯水');
        if (s.o2 <= 0.35) advanceUntil(s, () => s.o2 > 0.35, { maxSeconds: 90, message: '氧气浓度不足以支持木条检验' });
        s.splintIn = true;
        advanceUntil(s, () => s.splintLit > 0.6, { maxSeconds: 10 });
      },
      advanceTime(s) { const before = elapsedBefore(s); api().advance(1); verifyTimeAdvanced(sim(), before); },
    },
    reset: () => resetWithParams(map20),
    warnings: () => ['氯气、氯水、AgNO3 与紫外分解均为页面既定宏观近似；不提供真实气体制备或安全操作建议。'],
  },

  [IDS[21]]: {
    mapping: map21,
    locks: {
      cTarget: { when: (s) => s.weightsOn || s.weighed, code: 'PARAMETER_LOCKED_AFTER_WEIGHING' },
      solidMass: { when: (s) => s.weightsOn || s.weighed, code: 'PARAMETER_LOCKED_AFTER_WEIGHING' },
      sight: { when: (s) => s.filled, code: 'PARAMETER_LOCKED_AFTER_FILLING' },
      washes: { when: (s) => s.washes > 0 || s.washDone, code: 'PARAMETER_LOCKED_AFTER_WASHING' },
      cool: { when: (s) => s.cooled || s.transferred, code: 'PARAMETER_LOCKED_AFTER_TRANSFER' },
    },
    state(s) {
      return baseState(s, map21, {
        leakChecked: flag(s.leakChecked), leveled: flag(s.leveled), beakerOnPan: flag(s.beakerOnPan),
        weightsOn: flag(s.weightsOn), riderSet: flag(s.riderSet), weighed: flag(s.weighed),
        solidMassG: round(s.weighed ? s.readNaOH : s.solid, 3),
        beakerWaterML: round(s.beakerWater, 3), dissolved: flag(s.dissolved), cooled: flag(s.cooled),
        rodIn: flag(s.rodIn), transferred: flag(s.transferred), washes: s.washes,
        flaskVolumeML: round(s.flaskVol, 3), filled: flag(s.filled), mixed: flag(s.mixed),
        actualConcentrationMolPerL: round(s.cActual(), 6), finalVolumeML: round(s.vActual(), 3),
      });
    },
    measurements(s) {
      const rows = s.rows();
      return readings(s, [
        ['requiredSolidMassG', rows.need, 'g', 'cTarget*0.100_L*40_g/mol', 0.1],
        ['balanceReadingG', s.reading(), 'g', 'weights_plus_rider', 0.1],
        ['weighedSolidMassG', s.weighed ? s.readNaOH : null, 'g', 'balanced_NaOH_mass', 0.1, 'SOLID_NOT_WEIGHED'],
        ['solutionTemperatureC', s.dissolve > 0 ? s.temp : null, 'degC', 'naoh_dissolution_heat_model', 0.1, 'NO_DISSOLUTION_SOLUTION'],
        ['flaskVolumeML', s.flaskVol, 'mL', 'volume_transfer_and_water_addition', 0.1],
        ['naohInFlaskG', s.nFlaskG(), 'g', 'transferred_and_washed_naoh', 0.001],
        ['actualConcentrationMolPerL', s.flaskVol > 0.5 || s.mixed ? s.cActual() : null, 'mol/L', 'flaskN/(volume_L)', 0.0001, 'INSUFFICIENT_FLASK_SOLUTION'],
        ['relativeConcentrationErrorPercent', s.mixed ? rows.err : null, '%', 'final_vs_target_concentration', 0.01, 'SOLUTION_NOT_MIXED'],
        ['washCount', s.washes, 'count', 'completed_wash_cycles', 1],
        ['finalVolumeML', s.mixed ? s.finalVol : null, 'mL', 'final_mixed_volume_with_thermal_correction', 0.1, 'SOLUTION_NOT_MIXED'],
        ['elapsedSeconds', s.t, 's', 'model_simulation_clock', 0.1],
        ['procedureStep', procedureStep(), 'step', 'guided_mode_step_index', 1, 'GUIDED_MODE_UNAVAILABLE'],
      ]);
    },
    actions: {
      checkLeak(s) { s.checkLeak(); ensure(s.leakChecked, '容量瓶检漏未记录'); },
      levelBalance(s) { s.setTrim(0.5); ensure(s.commitTrim(), '天平未调平'); },
      placeBeakerOnPan(s) { s.placeBeaker(); ensure(s.beakerOnPan, '烧杯未放到左盘'); },
      addWeights(s) { s.placeWeights(); ensure(s.weightsOn, '砝码未放置'); },
      setRider(s) {
        ensure(s.weightsOn, '请先放砝码');
        s.setRider(s.plan().r / window.AF.G.riderMax);
        ensure(s.commitRider(), '游码未达到计划质量');
      },
      addSolid(s) {
        ensure(s.riderSet, '请先完成游码设置');
        s.scoop(); s.addScoop();
        ensure(s.weighed, '天平未平衡，NaOH 未完成称量');
      },
      addDissolutionWater(s) {
        processUntil(s, () => s.beakerWater >= 39.9, (dt) => s.addWater(dt), {
          maxSeconds: 10, stepSeconds: 0.05, message: '溶解加水未到 40 mL',
        });
        s.stopAddWater();
      },
      stirToDissolve(s) {
        processUntil(s, () => s.dissolved, (dt) => s.stir(dt), {
          maxSeconds: 20, stepSeconds: 0.05, message: '搅拌后仍未完全溶解',
        });
        s.stopStir();
      },
      coolSolution(s) {
        ensure(s.P.cool === 'yes', '当前方案选择未冷却；如需冷却请把 cool 设为 yes');
        processUntil(s, () => s.cooled, (dt) => s.cool(dt), {
          maxSeconds: 30, stepSeconds: 0.05, message: '溶液未冷却至室温',
        });
        s.stopCool();
      },
      insertGlassRod(s) { s.putRod(); ensure(s.rodIn, '玻璃棒未插入'); },
      transferSolution(s) {
        ensure(s.beakerWater > 0.02, '烧杯中没有可转移溶液');
        processUntil(s, () => s.transferred, (dt) => s.transferStep(dt), {
          maxSeconds: 20, stepSeconds: 0.05, message: '溶液转移未完成',
        });
      },
      washAndTransfer(s) {
        ensure(s.P.wash > 0, '方案洗涤次数为 0，不能执行洗涤');
        const target = s.P.wash;
        let guard = 0;
        while (s.washes < target && guard++ < target + 2) {
          s.washStart();
          processUntil(s, () => s.washT >= 0.8, (dt) => s.washStep(dt), { maxSeconds: 5, stepSeconds: 0.05, message: '洗涤加水未完成' });
          processUntil(s, () => !s.washing, (dt) => s.washStep(dt), { maxSeconds: 15, stepSeconds: 0.05, message: '洗涤液转移未完成' });
        }
        ensure(s.washDone, '洗涤次数未达到方案');
      },
      fillToNearMark(s) {
        processUntil(s, () => s.flaskVol >= 96.49, (dt) => s.fillStep(dt), { maxSeconds: 20, stepSeconds: 0.05, message: '直接加水未到近刻度' });
        s.stopFill();
      },
      addDropsToMark(s) {
        processUntil(s, () => s.filled, (dt) => s.dropStep(dt), { maxSeconds: 20, stepSeconds: 0.05, message: '滴加未定容至刻度' });
        s.stopDrops();
      },
      mixSolution(s) { s.mix(); ensure(s.mixed && s.cFinal > 0, '摇匀后未形成最终浓度'); },
      addWaterAfterMix(s) {
        ensure(s.mixed, '请先完成摇匀，再观察定容后补水的误差');
        processUntil(s, () => s.addedAfterMix >= 1.99, (dt) => s.addAfterMix(dt), {
          maxSeconds: 10, stepSeconds: 0.05, message: '定容后补水未达到固定 2 mL',
        });
        s.stopDrops();
        ensure(s.addedAfterMix > 1.9 && s.cFinal < s.P.cTarget, '补水未形成预期稀释');
      },
      advanceTime(s) { const before = elapsedBefore(s); api().advance(1); verifyTimeAdvanced(sim(), before); },
    },
    reset() {
      const old = sim();
      const preserved = Object.fromEntries(Object.entries(map21).map(([c, i]) => [c, old.P[i]]));
      old.reset(true);
      applyMappedParams(old, preserved, map21);
      return old;
    },
    warnings: () => ['100 mL NaOH 配制的质量、转移、洗涤、视线与体积近似；未冷却选项主要影响操作评价，并未独立建立热胀冷缩定量修正。'],
  },

  [IDS[22]]: {
    mapping: map22,
    resetOnSet: ['feso4C', 'water', 'oilSeal', 'tipMode'],
    locks: {
      feso4C: { when: (s) => s.tubeV > 0.2, code: 'PARAMETER_LOCKED_AFTER_SOLUTION', resetsModel: true },
      water: { when: (s) => s.tubeV > 0.2, code: 'PARAMETER_LOCKED_AFTER_SOLUTION', resetsModel: true },
      oilSeal: { when: (s) => s.oilV > 0.02 || s.naohV > 0.02, code: 'PARAMETER_LOCKED_AFTER_OIL_OR_NAOH', resetsModel: true },
      tipMode: { when: (s) => s.naohV > 0.02, code: 'PARAMETER_LOCKED_AFTER_NAOH', resetsModel: true },
    },
    state(s) {
      return baseState(s, map22, {
        boiled: flag(s.boiled), dissolvedOxygenMGPerL: round(s.do2, 3), waterTemperatureC: round(s.waterT, 2),
        waterML: round(s.waterV, 3), oilML: round(s.oilV, 3), naohML: round(s.naohV, 3),
        naohDrops: s.naohDrops, ironOH2MMol: round(s.feOH2, 4), oxidationFraction: round(s.ox, 5),
        precipitateColor: s.precipColorName(s.ox), sealed: flag(s.sealed), observationSeconds: round(s.obsT, 2),
      });
    },
    measurements(s) {
      return readings(s, [
        ['dissolvedOxygenMGPerL', s.do2, 'mg/L', 'boiling_oxygen_removal_model', 0.01],
        ['waterTemperatureC', s.waterT, 'degC', 'distilled_water_heating_model', 0.1],
        ['tubeLiquidVolumeML', s.tubeV, 'mL', 'water_oil_naoh_volume_sum', 0.01],
        ['naohVolumeML', s.naohV, 'mL', '0.05_mL_per_drop', 0.01],
        ['naohRequiredVolumeML', s.naohNeed(), 'mL', '2*nFe2/cNaOH', 0.01],
        ['oilLayerThicknessMM', s.oilLayerH() * 10, 'mm', 'oil_volume_over_tube_cross_section', 0.1],
        ['ironOH2MMol', s.feOH2, 'mmol', 'min(Fe2+,OH-/2)', 0.001],
        ['oxidizedFractionPercent', s.ox * 100, '%', 'oxygen_supply_and_first_order_oxidation', 0.1],
        ['ironOH3MMol', s.feOH3, 'mmol', 'oxidized_feoh2_amount', 0.001],
        ['observationSeconds', s.obsT, 's', 'time_after_naoh_completion', 0.1],
        ['elapsedSeconds', s.t, 's', 'model_simulation_clock', 0.1],
        ['procedureStep', procedureStep(), 'step', 'guided_mode_step_index', 1, 'GUIDED_MODE_UNAVAILABLE'],
      ]);
    },
    actions: {
      lightLamp(s) { s.lightLamp(true); ensure(s.lampOn, '酒精灯未点燃'); },
      capLamp(s) { s.capLamp(); ensure(!s.lampOn, '酒精灯未盖灭'); },
      boilWater(s) {
        advanceUntil(s, () => s.boiled, { maxSeconds: 60, stepSeconds: 0.05, message: '水未达到煮沸除氧条件' });
        s.capLamp();
      },
      pourWater(s) {
        processUntil(s, () => s.waterV >= s.WATER_ML - 1e-6, (dt) => s.pourWater(dt * 2.2), {
          maxSeconds: 10, stepSeconds: 0.05, message: '蒸馏水未加至 8 mL',
        });
      },
      addOilLayer(s) {
        while (s.oilV < s.OIL_ML - 1e-6) s.addOilDrop();
        ensure(s.oilV >= s.OIL_MIN, '苯层未达到油封厚度');
      },
      addNaoh(s) {
        let guard = 0;
        while (s.naohV < s.naohNeed() - 1e-6 && guard++ < 500) s.addNaohDrop();
        s.step(0.05);
        ensure(s.naohDone && s.feOH2 > 0, 'NaOH 未加够或未生成 Fe(OH)2');
      },
      stirRod(s) { s.setStir(true); stepModel(s, 1); s.setStir(false); ensure(s.stirred && s.sealBroken, '搅拌未影响油封状态'); },
      observeConfiguredTime(s) {
        ensure(s.naohDone, 'NaOH 尚未加够，不能开始沉淀观察');
        advanceUntil(s, () => s.obsT >= s.P.exposeT, {
          maxSeconds: s.P.exposeT + 2, stepSeconds: 0.05, message: '未达到设定观察时间',
        });
      },
      advanceTime(s) { const before = elapsedBefore(s); api().advance(1); verifyTimeAdvanced(sim(), before); },
    },
    reset() {
      const current = sim();
      const preserved = Object.fromEntries(Object.entries(map22).map(([c, i]) => [c, current.P[i]]));
      current.reset();
      applyMappedParams(current, preserved, map22, {
        direct: true,
        after: (s) => {
          s.crystal = s.P.feso4C * s.WATER_ML;
          s.fe2 = s.crystal;
          s.fe2sol = s.crystal;
        },
      });
      return current;
    },
    warnings: () => ['氧化速率由页面的除氧、苯封、滴加位置和搅拌近似系数决定；颜色名称是模型状态映射，不是真实图像识别。'],
  },

  [IDS[23]]: {
    mapping: map23,
    locks: {
      ironConcentration: { when: (s) => s.log.length > 0, code: 'PARAMETER_LOCKED_AFTER_REAGENT', resetsModel: true },
      fecl2Freshness: { when: (s) => s.log.length > 0, code: 'PARAMETER_LOCKED_AFTER_REAGENT', resetsModel: true },
      sample1: { when: (s) => s.log.length > 0, code: 'PARAMETER_LOCKED_AFTER_REAGENT', resetsModel: true },
    },
    state(s) {
      const tubes = s.tubes.map((tube, index) => ({
        tube: index + 1, volumeML: round(tube.vol, 3), fe2MMol: round(tube.fe2, 5),
        fe3MMol: round(tube.fe3, 5), feSCNMMol: round(tube.feSCN, 5),
        permanganateMMol: round(tube.mn, 5), cu2MMol: round(tube.cu2, 5), noGasMMol: round(tube.noGas, 5),
      }));
      return baseState(s, map23, { phase: s.dirty ? 'changed' : 'ready', tubes });
    },
    measurements(s) {
      const defs = [
        ['elapsedSeconds', s.time, 's', 'model_simulation_clock', 0.1],
        ['procedureStep', procedureStep(), 'step', 'guided_mode_step_index', 1, 'GUIDED_MODE_UNAVAILABLE'],
      ];
      s.tubes.forEach((tube, i) => {
        const n = i + 1;
        defs.push(
          [`tube${n}VolumeML`, tube.vol, 'mL', 'sample_and_added_reagent_volume', 0.01],
          [`tube${n}Fe2MMol`, tube.fe2, 'mmol', 'fe2_species_balance', 0.001],
          [`tube${n}Fe3MMol`, tube.fe3, 'mmol', 'fe3_species_balance', 0.001],
          [`tube${n}FeSCNMMol`, tube.feSCN, 'mmol', 'thiocyanate_complex_formation', 0.001],
        );
      });
      defs.push(
        ['tube3PermanganateMMol', s.tubes[2].mn, 'mmol', 'permanganate_redox_consumption', 0.001],
        ['tube4IronPowderMMol', s.tubes[3].sFe, 'mmol', 'solid_iron_remaining', 0.001],
        ['tube5CopperPowderMMol', s.tubes[4].sCu, 'mmol', 'solid_copper_remaining', 0.001],
        ['tube5Cu2MMol', s.tubes[4].cu2, 'mmol', 'copper_oxidation_product', 0.001],
        ['tube2NoGasMMol', s.tubes[1].noGas, 'mmol', 'nitrate_oxidation_no_gas_model', 0.001],
      );
      return readings(s, defs);
    },
    actions: {
      addKscnToFe3(s) { ensure(s.dose('kscn', 0).ok, '① KSCN 滴加失败'); },
      addKscnToFe2(s) { ensure(s.dose('kscn', 1).ok, '② KSCN 滴加失败'); },
      addOxidantToFe2(s) { ensure(s.dose(s.P.oxi, 1).ok, '② 氧化剂滴加失败'); },
      addPermanganateToTube3(s) { ensure(s.dose('kmno4', 2).ok, '③ KMnO4 滴加失败'); },
      addIronPowderToTube4(s) {
        ensure(s.addPowder('fe', 3).ok, '④ 铁粉加入失败');
        stepModel(s, 8);
      },
      addCopperPowderToTube5(s) {
        ensure(s.addPowder('cu', 4).ok, '⑤ 铜粉加入失败');
        stepModel(s, 8);
      },
      advanceTime(s) { const before = elapsedBefore(s); api().advance(1); verifyTimeAdvanced(sim(), before); },
    },
    reset: () => resetWithParams(map23),
    warnings: () => ['五支试管的初始价态、配位数与氧化还原按页面固定反应式计算；Fe(SCN)3 是显色配合物的简化记号。'],
  },

  [IDS[24]]: {
    mapping: map24,
    locks: {
      fuchsinConcentration: { when: (s) => s.nSO2 > 0.01, code: 'PARAMETER_LOCKED_AFTER_GAS_FLOW' },
      limewater: { when: (s) => s.nSO2 > 0.01, code: 'PARAMETER_LOCKED_AFTER_GAS_FLOW' },
      tail: { when: (s) => s.nSO2 > 0.01, code: 'PARAMETER_LOCKED_AFTER_GAS_FLOW' },
    },
    state(s) {
      return baseState(s, map24, {
        phase: s.phase, clipOpen: flag(s.clipOpen), gasLeftML: round(s.gasLeft, 2),
        so2PassedML: round(s.nSO2, 2), fuchsinRemaining: round(s.fuch, 4),
        fuchsinRecovered: round(s.fuchRec, 4), permanganateRemaining: round(s.kmno, 4),
        limeTurbidity: round(s.limeTurb, 4), litmusRed: round(s.litmusRed, 4),
        lampOn: flag(s.lampOn), temperatureC: round(s.tempC, 2),
      });
    },
    measurements(s) {
      return readings(s, [
        ['so2FlowMLPerSecond', s.flowNow, 'mL/s', 'so2_gas_flow_model', 0.01],
        ['so2PassedML', s.nSO2, 'mL', 'integrated_so2_flow', 0.1],
        ['gasReserveML', s.gasLeft, 'mL', '250_mL_so2_reserve', 0.1],
        ['fuchsinRemainingPercent', s.fuch * 100, '%', 'so2_colorless_addition_compound_model', 0.1],
        ['fuchsinRecoveredPercent', s.fuchRec * 100, '%', 'heat_induced_color_recovery', 0.1],
        ['permanganateRemainingPercent', s.kmno * 100, '%', 'so2_permanganate_redox_model', 0.1],
        ['limeTurbidityPercent', s.limeTurb * 100, '%', 'caso3_precipitation_and_bisulfite_dissolution', 0.1],
        ['limePeakTurbidityPercent', s.limePeak * 100, '%', 'maximum_observed_lime_turbidity', 0.1],
        ['litmusRedLevel', s.litmusRed, 'fraction', 'so2_acid_response_without_bleaching', 0.01],
        ['solutionTemperatureC', s.tempC, 'degC', 'fuchsin_heating_model', 0.1],
        ['naohTailAbsorptionRemaining', s.naohLeft, 'fraction', 'tail_gas_absorption_capacity', 0.01],
        ['escapedSo2ML', s.escape, 'mL', 'tail_gas_escape_model', 0.1],
        ['elapsedSeconds', s.t, 's', 'model_simulation_clock', 0.1],
        ['procedureStep', procedureStep(), 'step', 'guided_mode_step_index', 1, 'GUIDED_MODE_UNAVAILABLE'],
      ]);
    },
    actions: {
      openClip(s) { s.clipOpen = true; ensure(s.clipOpen, '止水夹未打开'); },
      lightLamp(s) { s.lampOn = true; ensure(s.lampOn, '酒精灯未点燃'); },
      capLamp(s) { s.lampOn = false; ensure(!s.lampOn, '酒精灯未熄灭'); },
      heatFuchsinToRecover(s) {
        if (s.fuch >= 0.2) {
          s.clipOpen = true;
          advanceUntil(s, () => s.fuch < 0.2, { maxSeconds: 240, message: 'SO₂ 通气未使品红充分褪色' });
        }
        s.lampOn = true;
        advanceUntil(s, () => s.fuchRec > 0.6, { maxSeconds: 180, message: '加热后品红颜色未恢复' });
        s.lampOn = false;
      },
      advanceTime(s) { const before = elapsedBefore(s); api().advance(1); verifyTimeAdvanced(sim(), before); },
    },
    reset: () => resetWithParams(map24),
    warnings: () => ['SO2 漂白、KMnO4 氧化、石灰水先浑浊后澄清及加热恢复均为固定宏观模型；不包含真实通风与尾气安全判定。'],
  },

  [IDS[25]]: {
    mapping: map25,
    locks: {
      acidVolume: { when: (s) => s.acidIn, code: 'PARAMETER_LOCKED_AFTER_ACID' },
      copperMass: { when: (s) => s.copperIn, code: 'PARAMETER_LOCKED_AFTER_COPPER' },
      waterVolume: { when: (s) => s.waterIn > 0.01, code: 'PARAMETER_LOCKED_AFTER_WATER' },
      pourRate: { when: (s) => s.waterIn > 0.01, code: 'PARAMETER_LOCKED_AFTER_WATER' },
      sugarAcidVolume: { when: (s) => s.sugarAcidIn, code: 'PARAMETER_LOCKED_AFTER_SUGAR_ACID' },
      dryingGas: { when: (s) => s.dryTime > 0, code: 'PARAMETER_LOCKED_AFTER_DRYING' },
    },
    state(s) {
      return baseState(s, map25, {
        phase: s.phase, plugIn: flag(s.plugIn), copperIn: flag(s.copperIn), acidIn: flag(s.acidIn),
        waterInML: round(s.waterIn, 3), temperatureC: round(s.T, 2), copperConversion: round(s.conv, 5),
        so2MadeML: round(s.so2Ml, 2), blueColor: round(s.blue, 4), lampLit: flag(s.lampLit),
        sugarBlack: round(s.sugarBlack, 4), sugarColumnRise: round(s.sugarRise, 4),
        dryingGasML: round(s.dryMl, 2), dryingReaction: round(s.dryReact, 4), cracked: flag(s.tubeCracked),
      });
    },
    measurements(s) {
      return readings(s, [
        ['reactionTemperatureC', s.T, 'degC', 'acid_dilution_and_reaction_heat_model', 0.1],
        ['copperConversionPercent', s.conv * 100, '%', 'remaining_copper_stoichiometry', 0.1],
        ['copperRemainingMMol', s.cu, 'mmol', 'copper_reaction_balance', 0.001],
        ['cuso4FormedMMol', s.cuso4, 'mmol', 'copper_oxidation_product', 0.001],
        ['so2GeneratedML', s.so2Ml, 'mL', 'so2_mmol_molar_volume_model', 0.1],
        ['so2ReactionRateMmolPerSecond', s.rate, 'mmol/s', 'copper_acid_reaction_rate', 0.0001],
        ['dilutionWaterML', s.waterIn, 'mL', 'controlled_water_addition', 0.1],
        ['solutionBlueLevel', s.blue, 'fraction', 'cuso4_dissolution_color_model', 0.01],
        ['fuchsinAbsorptionFraction', s.fuchAbs / (s.FUCH_MOL || 0.0006), 'fraction', 'so2_fuchsin_absorption_model', 0.01],
        ['sugarCarbonizationLevel', s.sugarBlack, 'fraction', 'sucrose_dehydration_model', 0.01],
        ['sugarColumnRise', s.sugarRise, 'fraction', 'carbon_column_expansion_model', 0.01],
        ['dryingGasVolumeML', s.dryMl, 'mL', 'fixed_drying_gas_flow_integral', 0.1],
        ['dryingReactionLevel', s.dryReact, 'fraction', 'drying_agent_compatibility_model', 0.01],
        ['elapsedSeconds', s.t, 's', 'model_simulation_clock', 0.1],
        ['procedureStep', procedureStep(), 'step', 'guided_mode_step_index', 1, 'GUIDED_MODE_UNAVAILABLE'],
      ]);
    },
    actions: {
      unplugStopper(s) {
        ensure(s.plugIn, '单孔塞已经取下');
        s.plugIn = false;
        const stopper = window.AF?.Assembly?.get?.('stopper');
        if (stopper) stopper.placed = false;
      },
      plugStopper(s) {
        ensure(!s.plugIn, '单孔塞已经塞紧');
        s.plugIn = true;
        const stopper = window.AF?.Assembly?.get?.('stopper');
        if (stopper) stopper.placed = true;
      },
      checkSealByGrip(s) {
        ensure(s.plugIn && s.sealed(), '检漏需要塞紧单孔塞并保持气路密闭');
        s.setGrip(1); stepModel(s, 2); s.releaseGrip();
        ensure(s.leakPeak > 0.55, '握热未形成可识别的气密性响应');
        advanceUntil(s, () => s.leakChecked, { maxSeconds: 10, message: '松手后未形成稳定液柱，检漏未完成' });
      },
      addCopper(s) { ensure(!s.plugIn, '请先取下试管口单孔塞'); s.addCopper(); ensure(s.copperIn, '铜片未加入'); },
      addAcid(s) { ensure(!s.plugIn, '请先取下试管口单孔塞'); s.addAcid(); ensure(s.acidIn, '浓硫酸未加入'); },
      lightLamp(s) { s.lightLamp(); ensure(s.lampLit, '酒精灯未点燃'); },
      capLamp(s) { s.capLamp(); ensure(!s.lampLit, '酒精灯未盖灭'); },
      addWater(s) {
        ensure(s.acidIn, '请先加入浓硫酸');
        ensure(!s.plugIn, '请先取下试管口单孔塞');
        processUntil(s, () => s.waterIn >= s.P.waterVol - 0.01, (dt) => s.addWater(dt), {
          maxSeconds: Math.max(20, s.P.waterVol / Math.max(0.5, s.P.pourRate) + 5),
          stepSeconds: 0.02, message: '加水未达到设定体积',
        });
      },
      stirMixture(s) { s.stir(1.2); s.stopStir(); ensure(s.stirred, '搅拌未完成'); },
      addAcidToSugar(s) { s.addSugarAcid(); ensure(s.sugarAcidIn, '蔗糖中未加入浓硫酸'); },
      openDryingClamp(s) { s.setClampDry(1); ensure(s.clampDry === 1, '干燥管弹簧夹未打开'); },
      dryConfiguredGas(s) {
        s.setClampDry(1);
        advanceUntil(s, () => s.dryMl >= 90, { maxSeconds: 90, message: '干燥气未通过固定 90 mL 气量' });
        s.setClampDry(0);
        ensure(s.dryMl >= 90, '干燥过程未完成');
      },
      advanceTime(s) { const before = elapsedBefore(s); api().advance(1); verifyTimeAdvanced(sim(), before); },
    },
    reset: () => resetWithParams(map25),
    warnings: () => ['浓硫酸稀释、铜与浓硫酸反应、蔗糖炭化和气体干燥均为简化的固定模型；错误加水等危险操作仅限仿真。'],
  },

  [IDS[26]]: {
    mapping: map26,
    locks: {
      heat: { when: (s) => s.lit || s.heatT > 0, code: 'PARAMETER_LOCKED_AFTER_HEATING' },
      mixtureMass: { when: (s) => s.loaded, code: 'PARAMETER_LOCKED_AFTER_LOAD' },
      dryer: { when: (s) => s.rate > 0.01 || s.dryLoss > 0, code: 'PARAMETER_LOCKED_AFTER_GAS_FLOW' },
      tilt: { when: (s) => s.lit || s.heatT > 0, code: 'PARAMETER_LOCKED_AFTER_HEATING' },
      preheat: { when: (s) => s.lit || s.heatT > 0, code: 'PARAMETER_LOCKED_AFTER_HEATING' },
      seal: { when: (s) => s.checked || s.reacting, code: 'PARAMETER_LOCKED_AFTER_SEAL_CHECK' },
      testPaper: { when: (s) => s.paper, code: 'PARAMETER_LOCKED_AFTER_PAPER_PLACEMENT' },
    },
    state(s) {
      return baseState(s, map26, {
        tubePosition: s.tubeIn, checked: flag(s.checked), loaded: flag(s.loaded), clamped: flag(s.clamped),
        capOff: flag(s.capOff), lit: flag(s.lit), preheated: flag(s.preheated), reacting: flag(s.reacting),
        rateMLPerSecond: round(s.rate, 3), nh3MadeML: round(s.nh3Made, 2), purgeFraction: round(s.purge, 4),
        collectedGasML: round(s.Vc, 2), purity: round(s.purity(), 4), tubeFull: flag(s.tubeFull),
        paperBlue: round(s.paperBlue, 4), cracked: flag(s.cracked),
      });
    },
    measurements(s) {
      return readings(s, [
        ['reactionTemperatureC', s.temp(), 'degC', '20+180*heat', 1],
        ['ammoniaGeneratedML', s.nh3Made, 'mL', 'mixture_mass_246_mL_per_g', 0.1],
        ['theoreticalAmmoniaML', s.nh3TotalFor(), 'mL', 'mixtureMass*246', 0.1],
        ['gasRateMLPerSecond', s.rate, 'mL/s', 'heated_ammonia_generation_model', 0.01],
        ['purgeFractionPercent', s.purge * 100, '%', '100_mL_dead_volume_displacement', 0.1],
        ['dryingLossML', s.dryLoss, 'mL', 'incompatible_dryer_absorption', 0.1],
        ['collectedGasVolumeML', s.Vc, 'mL', 'upward_delivery_collection_volume', 0.1],
        ['ammoniaInCollectionTubeML', s.nh3InTube, 'mL', 'purge_weighted_ammonia_collection', 0.1],
        ['ammoniaPurityPercent', s.Vc > 0.5 ? s.purity() * 100 : null, '%', 'nh3InTube/Vc*100', 0.1, 'INSUFFICIENT_COLLECTED_GAS'],
        ['paperBlueLevel', s.paper ? s.paperBlue : null, 'fraction', 'wet_red_litmus_blue_response', 0.01, 'TEST_PAPER_NOT_PLACED'],
        ['elapsedSeconds', s.t, 's', 'model_simulation_clock', 0.1],
        ['procedureStep', procedureStep(), 'step', 'guided_mode_step_index', 1, 'GUIDED_MODE_UNAVAILABLE'],
      ]);
    },
    actions: {
      immerseTubeInWater(s) { s.setTubeIn(1); ensure(s.tubeIn === 1, '导管未浸入水中'); },
      checkSealByWarming(s) {
        ensure(s.tubeIn === 1, '请先将导管末端浸入水中');
        s.setWarming(true);
        advanceUntil(s, () => s.checked, { maxSeconds: 10, message: '气密性检查未形成结果' });
        s.setWarming(false);
      },
      returnTubeToCollection(s) { s.setTubeIn(2); ensure(s.tubeIn === 2, '导管未移回收集试管'); },
      loadMixture(s) { s.load(); ensure(s.loaded, '药品未装入'); },
      clampTube(s) { s.clampTight(); ensure(s.clamped, '铁夹未旋紧'); },
      removeLampCap(s) { s.takeCapOff(); ensure(s.capOff, '灯帽未取下'); },
      lightLamp(s) { ensure(s.capOff, '请先取下灯帽'); ensure(s.light(), '酒精灯未点燃'); },
      preheatTube(s) {
        ensure(s.lit, '请先点燃酒精灯');
        advanceUntil(s, () => s.preheated, { maxSeconds: 10, message: '预热未完成' });
      },
      collectAmmonia(s) {
        ensure(s.lit && s.preheated, '请先点燃并预热');
        ensure(s.tubeIn === 2, '导管未伸入收集试管');
        advanceUntil(s, () => s.tubeFull, { maxSeconds: 240, stepSeconds: 0.05, message: '收集试管未满或药品不足' });
      },
      placeCotton(s) { s.addCotton(); ensure(s.cotton, '棉花团未放置'); },
      testFullWithPaper(s) {
        ensure(s.tubeFull, '收集试管尚未集满');
        if (s.purity() <= 0.85) {
          advanceUntil(s, () => s.purity() > 0.85 || !s.reacting, {
            maxSeconds: 120, message: '氨气置换后仍未达到验满纯度',
          });
        }
        ensure(s.purity() > 0.85, '药品已耗尽，无法达到验满纯度；请增加药品用量后重置');
        s.putPaper();
        advanceUntil(s, () => s.paperBlue > 0.6, { maxSeconds: 30, message: '试纸未达到明显变蓝阈值' });
      },
      capLamp(s) { ensure(s.putCapOn(), '点燃的酒精灯不存在'); },
      advanceTime(s) { const before = elapsedBefore(s); api().advance(1); verifyTimeAdvanced(sim(), before); },
    },
    reset: () => resetWithParams(map26),
    warnings: () => ['NH4Cl/Ca(OH)2 制氨、干燥剂相容性、向下排空气收集与验满均为固定模型；不替代真实实验安全规范。'],
  },

  [IDS[27]]: {
    mapping: map27,
    locks: Object.fromEntries(['gas', 'liquid', 'fill', 'drop', 'water', 'temp', 'indicator']
      .map((name) => [name, { when: (s) => s.injected, code: 'PARAMETER_LOCKED_AFTER_WATER_INJECTION' }])),
    state(s) {
      return baseState(s, map27, {
        phase: s.phase, pressureKPa: round(s.pressurekPa(), 3), injected: flag(s.injected),
        clampOpen: flag(s.clampOpen), flaskLiquidML: round(s.Vliq * 1000, 2),
        sprayLevel: round(s.spray, 4), flowMLPerSecond: round(s.flow, 3),
        flaskPH: round(s.pH, 3), endReason: s.endReason || null,
      });
    },
    measurements(s) {
      return readings(s, [
        ['flaskPressureKPa', s.pressurekPa(), 'kPa', 'gas_dissolution_and_headspace_pressure_model', 0.01],
        ['flaskLiquidVolumeML', s.Vliq * 1000, 'mL', 'injected_and_fountain_liquid_volume', 0.1],
        ['beakerLiquidVolumeL', s.Vbeaker, 'L', 'beaker_liquid_inventory', 0.01],
        ['dissolvedGasFractionPercent', s.dissolveFrac() * 100, '%', 'nAq/nTotal', 0.1],
        ['fountainFlowMLPerSecond', s.flow, 'mL/s', 'pressure_difference_and_tube_flow', 0.01],
        ['sprayLevel', s.spray, 'fraction', 'fountain_visual_intensity_model', 0.01],
        ['tubeLiquidHeightCM', s.hTube, 'cm', 'pressure_supported_liquid_column', 0.1],
        ['flaskPH', s.Vliq > 0.0001 ? s.pH : null, 'pH', 'dissolved_acid_base_equilibrium_approx', 0.01, 'NO_INJECTED_LIQUID'],
        ['beakerPH', s.beakerPH, 'pH', 'initial_water_or_naoh_value', 0.01],
        ['elapsedSeconds', s.t, 's', 'model_simulation_clock', 0.1],
        ['procedureStep', procedureStep(), 'step', 'guided_mode_step_index', 1, 'GUIDED_MODE_UNAVAILABLE'],
      ]);
    },
    actions: {
      injectDropperWater(s) { ensure(s.squeeze(), '滴管水已经注入'); },
      openClamp(s) { if (!s.clampOpen) s.toggleClamp(); ensure(s.clampOpen, '止水夹未打开'); },
      closeClamp(s) { if (s.clampOpen) s.toggleClamp(); ensure(!s.clampOpen, '止水夹未关闭'); },
      observeFountain(s) {
        ensure(s.injected && s.clampOpen, '请先注入滴管水并打开止水夹');
        advanceUntil(s, () => ['full', 'air', 'dry', 'leak', 'insoluble'].includes(s.endReason), {
          maxSeconds: 120, message: '喷泉未在固定步进内到达终点',
        });
      },
      advanceTime(s) { const before = elapsedBefore(s); api().advance(1); verifyTimeAdvanced(sim(), before); },
    },
    reset: () => resetWithParams(map27),
    warnings: () => ['NH3/HCl/CO2 的溶解度、NaOH 化学吸收、压强与喷泉高度为近似模型；不支持任意气体、自定义烧瓶或真实传感器。'],
  },

  [IDS[28]]: {
    mapping: map28,
    locks: {
      electrolyte: { when: (s) => s.acidAdded, code: 'PARAMETER_LOCKED_AFTER_ELECTROLYTE' },
      cAcid: { when: (s) => s.acidAdded, code: 'PARAMETER_LOCKED_AFTER_ELECTROLYTE' },
      temp: { when: (s) => s.everClosed, code: 'PARAMETER_LOCKED_AFTER_CIRCUIT' },
      gap: { when: (s) => s.znIn === 'beaker' || s.cuIn === 'beaker', code: 'PARAMETER_LOCKED_AFTER_ELECTRODE_PLACEMENT' },
    },
    state(s) {
      return baseState(s, map28, {
        acidVolumeML: round(s.acidVol * 1000, 1), znIn: s.znIn, cuIn: s.cuIn,
        polishZn: round(s.polishZn, 3), polishCu: round(s.polishCu, 3), wired: flag(s.wired),
        closed: flag(s.closed), reversed: flag(s.reversed), currentA: round(s.I, 5),
        copperHydrogenML: round(s.vH2Cu, 4), zincDissolvedMG: round(s.mZn, 3),
      });
    },
    measurements(s) {
      return readings(s, [
        ['electromotiveForceV', s.E, 'V', 'fixed_daniell_cell_potential_model', 0.001],
        ['solutionResistanceOhm', s.Rel, 'ohm', 'concentration_gap_temperature_and_geometry', 0.01],
        ['totalResistanceOhm', s.Rtotal, 'ohm', 'solution_meter_and_polarization_resistance', 0.01],
        ['currentA', s.I, 'A', 'E/Rtotal', 0.001],
        ['meterDeflectionFraction', s.deflect, 'fraction', 'current_selected_range_ratio', 0.01],
        ['acidVolumeML', s.acidVol * 1000, 'mL', '0.25_L_maximum_electrolyte_addition', 1],
        ['zincPolishFraction', s.polishZn, 'fraction', 'electrode_oxide_film_removal', 0.01],
        ['copperPolishFraction', s.polishCu, 'fraction', 'electrode_oxide_film_removal', 0.01],
        ['copperHydrogenML', s.vH2Cu, 'mL', 'faraday_law_hydrogen_accumulation', 0.001],
        ['zincHydrogenML', s.vH2Zn, 'mL', 'local_zinc_reaction_hydrogen_model', 0.001],
        ['zincDissolvedMG', s.mZn, 'mg', 'faraday_law_zinc_mass_loss', 0.01],
        ['elapsedSeconds', s.t, 's', 'model_simulation_clock', 0.1],
        ['procedureStep', procedureStep(), 'step', 'guided_mode_step_index', 1, 'GUIDED_MODE_UNAVAILABLE'],
      ]);
    },
    actions: {
      polishElectrodes(s) { s.addPolish('zn', 1); s.addPolish('cu', 1); ensure(s.polishZn >= 1 && s.polishCu >= 1, '电极未打磨'); },
      addAcid(s) {
        processUntil(s, () => s.acidVol >= window.AF.Sim.ACID_MAX - 1e-6, (dt) => s.pourAcid(dt), {
          maxSeconds: 10, stepSeconds: 0.05, message: '稀硫酸未加到设定体积',
        });
      },
      insertZinc(s) { s.setPlate('zn', 'beaker'); ensure(s.znIn === 'beaker', '锌片未插入烧杯'); },
      insertCopper(s) { s.setPlate('cu', 'beaker'); ensure(s.cuIn === 'beaker', '铜片未插入烧杯'); },
      connectCircuit(s) {
        s.setClip('A', 'zn'); s.setClip('B', 'cu'); s.setPlug('A', 'minus'); s.setPlug('B', 'plus');
        ensure(s.wired, '外电路未接通');
      },
      reversePolarity(s) {
        s.setClip('A', 'zn'); s.setClip('B', 'cu'); s.setPlug('A', 'plus'); s.setPlug('B', 'minus');
        ensure(s.wired, '反接电路未接通');
      },
      advanceTime(s) { const before = elapsedBefore(s); api().advance(1); verifyTimeAdvanced(sim(), before); },
    },
    reset: () => resetWithParams(map28),
    warnings: () => ['原电池电动势、溶液电阻、极化与法拉第电量为近似模型；水果电池只复用页面既有固定参数，不支持任意电极、水果或盐桥。'],
  },

  [IDS[29]]: {
    mapping: map29,
    locks: {
      ratio: { when: (s) => s.collected > 0.02, code: 'PARAMETER_LOCKED_AFTER_GAS_COLLECTION' },
      bath: { when: (s) => s.collected > 0.02, code: 'PARAMETER_LOCKED_AFTER_GAS_COLLECTION' },
      flow: { when: (s) => s.ch4Open || s.cl2Open, code: 'PARAMETER_LOCKED_WHILE_GAS_OPEN' },
    },
    state(s) {
      return baseState(s, map29, {
        phase: s.phase, ch4Open: flag(s.ch4Open), cl2Open: flag(s.cl2Open),
        methaneML: round(s.nCH4, 2), chlorineML: round(s.nCl2, 2), hclML: round(s.nHCl, 2),
        oilML: round(s.nOil, 3), gasLevelCM: round(s.level, 3), collectedFraction: round(s.collected, 4),
        lampOn: flag(s.lampOn), reactionRate: round(s.rate, 4), blasted: flag(s.blasted),
      });
    },
    measurements(s) {
      return readings(s, [
        ['methaneVolumeML', s.nCH4, 'mL', 'water_displacement_methane_inventory', 0.1],
        ['chlorineVolumeML', s.nCl2, 'mL', 'water_displacement_chlorine_inventory', 0.1],
        ['methylChlorideML', s.nCH3Cl, 'mL', 'first_substitution_product', 0.01],
        ['dichloromethaneML', s.nCH2Cl2, 'mL', 'second_substitution_product', 0.01],
        ['chloroformML', s.nCHCl3, 'mL', 'third_substitution_product', 0.01],
        ['carbonTetrachlorideML', s.nCCl4, 'mL', 'fourth_substitution_product', 0.01],
        ['hydrogenChlorideML', s.nHCl, 'mL', 'substitution_hcl_generation', 0.1],
        ['oilProductML', s.nOil, 'mL', 'liquid_chlorinated_product_model', 0.01],
        ['gasReactionRateMLPerSecond', s.rate, 'mL/s', 'light_dependent_substitution_rate', 0.001],
        ['tubeLiquidLevelCM', s.level, 'cm', 'pressure_and_water_displacement_level', 0.01],
        ['litmusRedLevel', s.litmusRed, 'fraction', 'dissolved_hcl_acid_response', 0.01],
        ['escapedGasML', s.escape, 'mL', 'uncollected_gas_escape_model', 0.1],
        ['elapsedSeconds', s.t, 's', 'model_simulation_clock', 0.1],
        ['procedureStep', procedureStep(), 'step', 'guided_mode_step_index', 1, 'GUIDED_MODE_UNAVAILABLE'],
      ]);
    },
    actions: {
      openMethaneClip(s) { s.ch4Open = true; ensure(s.ch4Open, '甲烷止水夹未打开'); },
      closeMethaneClip(s) { s.ch4Open = false; ensure(!s.ch4Open, '甲烷止水夹未关闭'); },
      openChlorineClip(s) { s.cl2Open = true; ensure(s.cl2Open, '氯气止水夹未打开'); },
      closeChlorineClip(s) { s.cl2Open = false; ensure(!s.cl2Open, '氯气止水夹未关闭'); },
      turnOnLamp(s) { s.lampOn = true; ensure(s.lampOn, '紫外灯未打开'); },
      turnOffLamp(s) { s.lampOn = false; ensure(!s.lampOn, '紫外灯未关闭'); },
      collectMethane(s) {
        ensure(s.ch4Open, '请先打开甲烷止水夹');
        const target = ({ '1:1': [25, 25], '1:2': [16.7, 33.3], '1:4': [10, 40] })[s.P.ratio]?.[0];
        advanceUntil(s, () => !target || s.nCH4 >= target * 0.98, { maxSeconds: 120, message: '甲烷未收集到配比体积' });
      },
      collectChlorine(s) {
        ensure(s.cl2Open, '请先打开氯气止水夹');
        const target = ({ '1:1': [25, 25], '1:2': [16.7, 33.3], '1:4': [10, 40] })[s.P.ratio]?.[1];
        advanceUntil(s, () => !target || s.nCl2 >= target * 0.98, { maxSeconds: 120, message: '氯气未收集到配比体积' });
      },
      advanceTime(s) { const before = elapsedBefore(s); api().advance(1); verifyTimeAdvanced(sim(), before); },
    },
    reset: () => resetWithParams(map29),
    warnings: () => ['甲烷氯代仅支持页面固定配比、光照和排水收集模型；产物按四步取代简化，不支持任意烷烃、浓度或光照光谱。'],
  },

  [IDS[30]]: {
    mapping: map30,
    locks: {
      flameTemperature: { when: (s) => s.inFlame || s.nCuO() > 1e-6, code: 'PARAMETER_LOCKED_AFTER_HEATING' },
      wireTurns: { when: (s) => s.nCuO() > 1e-6 || s.cycles > 0, code: 'PARAMETER_LOCKED_AFTER_OXIDATION' },
      ethanolVolumeML: { when: (s) => s.inEtOH || s.etal > 1e-6, code: 'PARAMETER_LOCKED_AFTER_ETHANOL_REACTION' },
      flameZone: { when: (s) => s.nCuO() > 1e-6, code: 'PARAMETER_LOCKED_AFTER_OXIDATION' },
      insertionMode: { when: (s) => s.inEtOH || s.etal > 1e-6, code: 'PARAMETER_LOCKED_AFTER_ETHANOL_REACTION' },
      cuoh2Condition: { when: (s) => s.added || s.bHeated > 0, code: 'PARAMETER_LOCKED_AFTER_SAMPLE_ADDITION' },
    },
    state(s) {
      return baseState(s, map30, {
        phase: s.phase, lampLit: flag(s.lampLit), wireTemperatureC: round(s.wireT, 2),
        cuoFraction: round(s.oxFrac(), 4), cycles: s.cycles, acetaldehydeMMol: round(s.etal, 5),
        ethanolVolumeML: round(s.ethV, 3), sampled: flag(s.sampled), added: flag(s.added),
        bathTemperatureC: round(s.bT, 2), cu2oMMol: round(s.brick, 5), broken: flag(s.broken),
      });
    },
    measurements(s) {
      return readings(s, [
        ['wireTemperatureC', s.wireT, 'degC', 'flame_and_ethanol_heat_transfer', 0.1],
        ['cuoFractionPercent', s.oxFrac() * 100, '%', 'surface_cuo_capacity_fraction', 0.1],
        ['cuoAmountMMol', s.nCuO(), 'mmol', 'wire_surface_oxidation_model', 0.001],
        ['oxidationReductionCycles', s.cycles, 'cycle', 'black_to_red_cycle_counter', 1],
        ['acetaldehydeMMol', s.etal, 'mmol', 'cuo_ethanol_stoichiometry', 0.001],
        ['ethanolVolumeML', s.ethV, 'mL', 'initial_volume_reaction_and_evaporation', 0.01],
        ['sampleAcetaldehydeMMol', s.sampled ? s.sampleAld : null, 'mmol', 'fixed_sample_fraction_of_acetaldehyde', 0.001, 'SAMPLE_NOT_DRAWN'],
        ['releasedCu2oMMol', s.brick, 'mmol', 'acetaldehyde_cuoh2_redox_product', 0.001],
        ['testTubeBTemperatureC', s.bT, 'degC', 'water_bath_or_direct_heating_model', 0.1],
        ['elapsedSeconds', s.t, 's', 'model_simulation_clock', 0.1],
        ['procedureStep', procedureStep(), 'step', 'guided_mode_step_index', 1, 'GUIDED_MODE_UNAVAILABLE'],
      ]);
    },
    actions: {
      lightLamp(s) { s.lightLamp(); ensure(s.lampLit, '酒精灯未点燃'); },
      capLamp(s) { s.capLamp(); ensure(!s.lampLit, '酒精灯未盖灭'); },
      heatCopperWire(s) {
        ensure(s.lampLit, '请先点燃酒精灯');
        s.setWireZone('flame', 1);
        advanceUntil(s, () => s.oxFrac() > 0.6, { maxSeconds: 90, message: '铜丝未达到明显氧化阈值' });
        s.setWireZone('flame', 0);
      },
      insertWireIntoEthanol(s) {
        ensure(s.nCuO() > 1e-5, '铜丝表面还没有 CuO');
        s.setWireZone('etoh', 1);
        advanceUntil(s, () => s.etal > 0.02, { maxSeconds: 90, message: '乙醇氧化未产生可检测乙醛' });
        s.setWireZone('etoh', 0);
      },
      drawSample(s) { ensure(s.drawSample(), '滴管已有样品或无法吸取'); ensure(s.sampled, '样品未吸取'); },
      addSampleToCuoh2(s) { ensure(s.addSample(), '滴管中没有样品'); ensure(s.added, '样品未加入'); },
      heatCuoh2Tube(s) {
        ensure(s.added, '请先把乙醛样品加入 Cu(OH)2');
        ensure(s.lampLit, '请先点燃酒精灯');
        s.setTubeBFlame(true);
        advanceUntil(s, () => s.brick > 0.001, { maxSeconds: 120, message: '未生成可检测的砖红色沉淀' });
        s.setTubeBFlame(false);
      },
      advanceTime(s) { const before = elapsedBefore(s); api().advance(1); verifyTimeAdvanced(sim(), before); },
    },
    reset: () => resetWithParams(map30),
    warnings: () => ['铜丝催化氧化、乙醛取样和新制 Cu(OH)2 检验采用固定表面容量与反应速率；不支持任意醇、醛或真实气味/颜色识别。'],
  },
};

export { configs as __chemMacroBConfigs, IDS as __chemMacroBIds };

async function mount() {
  const script = Array.from(document.scripts).find((item) => (
    item.src && item.src.includes('/assets/lab-bridge/chem-macro-b.js')
  ));
  const experimentId = script?.dataset.chemExperiment;
  // Module inspection/generation imports do not represent a page mount.
  if (!experimentId) return;
  const config = configs[experimentId];
  if (!config) throw new Error(`未知化学宏实验 B 适配器：${experimentId}`);

  const getState = () => config.state(sim());
  const actionHandlers = {
    advanceTime() {
      const current = sim();
      const before = elapsedBefore(current);
      api().advance(config.advanceSeconds || 1);
      verifyTimeAdvanced(sim(), before);
      syncParams();
      return getState();
    },
  };
  for (const [name, handler] of Object.entries(config.actions || {})) {
    actionHandlers[name] = () => {
      handler(sim());
      syncParams();
      return getState();
    };
  }
  actionHandlers.reset = () => {
    config.reset ? config.reset() : resetWithParams(config.mapping);
    syncParams();
    return getState();
  };

  await mountCapabilityRuntime({
    experimentId,
    validateParams(rawParams) {
      return checkLocks(sim(), config.mapping, rawParams, config.locks);
    },
    applyParams(rawParams) {
      const current = sim();
      const resettable = new Set(Object.entries(config.locks || {})
        .filter(([, lock]) => lock.resetsModel).map(([name]) => name));
      const resetTriggered = Object.entries(rawParams).some(([name, value]) => (
        resettable.has(name) && current.P[config.mapping[name]] !== value
      ));
      // Legacy setParam implementations such as chem22/chem23 call reset()
      // for some non-resettable fields too (for example feso4C).  Capture a
      // complete desired configuration before the first mutation; otherwise
      // that internal reset silently restores fields iterated later to their
      // defaults.  Always reapply the full snapshot after any such reset.
      const complete = Object.fromEntries(Object.entries(config.mapping)
        .map(([canonical, internal]) => [canonical, Object.hasOwn(rawParams, canonical)
          ? rawParams[canonical] : current.P[internal]]));
      const internalResetFields = Object.entries(rawParams).some(([name, value]) => (
        current.P[config.mapping[name]] !== value
        && config.resetOnSet?.includes(name)
      ));
      if (resetTriggered || internalResetFields) {
        // Use the model reset directly: some legacy UI reset() methods re-sync
        // stale controls and can overwrite the complete acknowledged P object.
        current.reset(true);
        applyMappedParams(sim(), complete, config.mapping, {
          direct: experimentId === IDS[22] || experimentId === IDS[23],
          after: experimentId === IDS[22] ? (s) => {
            s.crystal = s.P.feso4C * s.WATER_ML;
            s.fe2 = s.crystal;
            s.fe2sol = s.crystal;
          } : null,
        });
      } else {
        const resettingLegacy = experimentId === IDS[22] || experimentId === IDS[23];
        // These legacy models reset S.P from inside individual setters.
        // Reapply the complete snapshot only there; other experiments keep
        // their previous changed-fields-only behavior.
        applyMappedParams(current, resettingLegacy ? complete : rawParams, config.mapping, {
          direct: resettingLegacy,
          after: experimentId === IDS[22] ? (s) => {
            s.crystal = s.P.feso4C * s.WATER_ML;
            s.fe2 = s.crystal;
            s.fe2sol = s.crystal;
          } : null,
        });
      }
    },
    run() {
      const current = sim();
      return {
        result: { adapterVersion: ADAPTER_VERSION, model: experimentId, state: config.state(current) },
        measurements: config.measurements(current),
        warnings: config.warnings ? config.warnings(current) : [],
      };
    },
    getMeasurements() {
      const current = sim();
      return {
        values: config.measurements(current),
        warnings: config.warnings ? config.warnings(current) : [],
      };
    },
    actions: actionHandlers,
  });
}

await mount();
