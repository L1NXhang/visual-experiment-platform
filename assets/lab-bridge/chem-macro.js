/**
 * Controlled adapter for the shared chemistry macro laboratory pages.
 *
 * This module is intentionally a fixed allowlist: it knows the supported page
 * models and calls their existing parameter/action methods. Messages cannot
 * supply DOM selectors, JavaScript, URLs or arbitrary method names.
 */
import {
  mountCapabilityRuntime,
  measured,
} from './capability-runtime.js';
import { ProtocolError, ERROR_CODES } from './protocol.js';

const ADAPTER_VERSION = 1;

function fail(code, message, details = null) {
  throw new ProtocolError(code, message, details ? { details } : {});
}

function api() {
  const value = window.__af;
  if (!value) fail(ERROR_CODES.NOT_READY, '化学实验模型尚未就绪');
  return value;
}

function sim() {
  const owner = api();
  let value = typeof owner.sim === 'function' ? owner.sim() : owner.sim;
  if ((!value || !value.P) && owner.app?.sim) value = owner.app.sim;
  if ((!value || !value.P) && owner.AF?.Sim?.P) value = owner.AF.Sim;
  if (!value || !value.P) fail(ERROR_CODES.NOT_READY, '化学实验仿真状态尚未就绪');
  return value;
}

function round(value, digits = 4) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Number(value.toFixed(digits))
    : null;
}

function measurement(value, unit, method, precision, reason = null) {
  const validNumber = typeof value === 'number' && Number.isFinite(value);
  const validBoolean = typeof value === 'boolean';
  const validString = typeof value === 'string' && value.trim().length > 0;
  const valid = validNumber || validBoolean || validString;
  return measured(
    valid ? value : null,
    unit,
    method,
    precision,
    valid ? null : (reason || 'VALUE_UNAVAILABLE'),
  );
}

function readParam(s, internal) {
  return internal === '@route' ? s.route : s.P[internal];
}

function params(s, mapping) {
  return Object.fromEntries(Object.entries(mapping).map(([canonical, internal]) => [
    canonical,
    readParam(s, internal),
  ]));
}

function procedureStep(s) {
  const modes = window.AF?.Modes;
  return modes && typeof modes.stepIndex === 'function' ? modes.stepIndex() : null;
}

function syncParams() {
  const paramsApi = window.AF?.Params;
  if (paramsApi && typeof paramsApi.sync === 'function') paramsApi.sync();
}

function checkLocks(s, mapping, rawParams, locks) {
  for (const [canonical, lock] of Object.entries(locks || {})) {
    if (!Object.hasOwn(rawParams, canonical)) continue;
    const internal = mapping[canonical];
    if (lock.when(s) && readParam(s, internal) !== rawParams[canonical]) {
      return {
        ok: false,
        errors: [{
          field: canonical,
          code: lock.code,
          message: lock.message,
          details: { current: readParam(s, internal), requested: rawParams[canonical] },
        }],
      };
    }
  }
  return { ok: true, value: rawParams };
}

function applyMappedParams(s, rawParams, mapping) {
  for (const [canonical, internal] of Object.entries(mapping)) {
    if (!Object.hasOwn(rawParams, canonical)) continue;
    if (internal === '@route') {
      if (typeof api().setRoute !== 'function') fail('PARAMETER_UNSUPPORTED', '模型不支持反应路线切换');
      api().setRoute(rawParams[canonical]);
    } else {
      if (typeof s.setParam !== 'function' || !(internal in s.P)) {
        fail('PARAMETER_UNSUPPORTED', `模型不支持参数 ${canonical}`);
      }
      s.setParam(internal, rawParams[canonical]);
    }
  }
  for (const [canonical, internal] of Object.entries(mapping)) {
    if (!Object.hasOwn(rawParams, canonical)) continue;
    if (readParam(s, internal) !== rawParams[canonical]) {
      fail('PARAM_APPLY_FAILED', `${canonical} 应用后回读不一致`, {
        expected: rawParams[canonical],
        actual: readParam(s, internal),
      });
    }
  }
  syncParams();
}

function actChem13(name) {
  const owner = api();
  if (typeof owner.act !== 'function') fail('ACTION_UNAVAILABLE', '页面未开放实验动作');
  owner.act(name, {});
}

function actChem01(name) {
  const owner = api();
  const s = sim();
  // The page's app.act() only starts camera/hand tweens and app.busy causes
  // subsequent requests to be dropped. The model itself exposes synchronous
  // semantic commits; use those for deterministic Agent actions. insertSpoon
  // is committed when the animated spoon reaches the jar, so record the same
  // explicit insertion transition here without changing the visual path.
  switch (name) {
    case 'load':
      requireCondition(!s.loaded, '药品已经装入');
      requireCondition(s.load() !== false, '药品加入失败');
      return;
    case 'clamp':
      requireCondition(s.loaded, '请先装入药品');
      requireCondition(s.clampOpen, '弹簧夹已经夹紧');
      s.commitClamp(0);
      return;
    case 'light':
      requireCondition(s.loaded, '请先装入药品');
      requireCondition(!s.lampOn, '酒精灯已经点燃');
      requireCondition(s.light() !== false, '酒精灯点燃失败');
      return;
    case 'ignite':
      requireCondition(s.loaded && s.lampOn, '需要先装入药品并点燃酒精灯');
      requireCondition(!s.lit && !s.everLit, '药品已经点燃过');
      requireCondition(s.ignite() !== false, '药品点燃失败');
      return;
    case 'insert':
      requireCondition(s.everLit, '请先点燃燃烧匙中的药品');
      requireCondition(!s.inserted, '燃烧匙已经伸入并塞紧');
      s.recordInsert();
      return;
    case 'open':
      requireCondition(s.everLit, '尚未发生燃烧，不能执行实验后开夹读数');
      requireCondition(!s.clampOpen, '弹簧夹已经打开');
      s.commitClamp(1);
      return;
    default:
      break;
  }
  const app = owner.app;
  if (!app || typeof app.act !== 'function') fail('ACTION_UNAVAILABLE', '页面未开放实验动作');
  const accepted = app.act(name, { silent: true });
  if (accepted === false) fail('ACTION_REJECTED', `当前状态不能执行 ${name}`);
}

function actChem02(name) {
  const owner = api();
  if (typeof owner.act !== 'function') fail('ACTION_UNAVAILABLE', '页面未开放实验动作');
  owner.act(name);
}

const chem13Mapping = {
  naohC: 'naohC',
  naohV: 'naohV',
  hclC: 'hclC',
  rate: 'rate',
  ambient: 'ambient',
  indicator: 'indicator',
};

const chem01Mapping = {
  redPMass: 'redP',
  beakerWaterVolume: 'beakerWater',
  reagent: 'reagent',
  seal: 'seal',
};

const chem02Mapping = {
  route: '@route',
  heat: 'heat',
  kmno4Mass: 'kmno4',
  preheat: 'preheat',
  h2o2Concentration: 'h2o2Conc',
  h2o2Volume: 'h2o2Vol',
  seal: 'seal',
  troughWaterFraction: 'water',
};

function resetPreservingParams(s, mapping, reset, { omitRoute = false } = {}) {
  const preserved = Object.fromEntries(Object.entries(mapping)
    .filter(([, internal]) => !omitRoute || internal !== '@route')
    .map(([canonical, internal]) => [internal, readParam(s, internal)]));
  reset();
  const current = sim();
  for (const [internal, value] of Object.entries(preserved)) {
    if (internal === '@route') continue;
    if (typeof current.setParam === 'function' && internal in current.P) {
      current.setParam(internal, value);
    } else {
      current.P[internal] = value;
    }
  }
  // Some page-level reset/checkpoint hooks rebuild or synchronize P after the
  // model reset. Reapply once after those hooks and enforce the acknowledged
  // values rather than silently acknowledging defaults.
  for (const [internal, value] of Object.entries(preserved)) {
    if (internal === '@route') continue;
    if (readParam(current, internal) !== value) {
      if (typeof current.setParam === 'function') current.setParam(internal, value);
      else current.P[internal] = value;
    }
    if (readParam(current, internal) !== value) {
      fail('PARAM_APPLY_FAILED', `重置后无法保留参数 ${internal}`, {
        expected: value, actual: readParam(current, internal),
      });
    }
  }
  syncParams();
}

function directAct(owner, name) {
  if (typeof owner.act !== 'function') fail('ACTION_UNAVAILABLE', '页面未开放实验动作');
  const accepted = owner.act(name, { silent: true });
  if (accepted === false) fail('ACTION_REJECTED', `当前状态不能执行 ${name}`);
}

function requireCondition(condition, message, code = 'ACTION_PRECONDITION_FAILED') {
  if (!condition) fail(code, message);
}

function combustionSim() {
  const model = window.AF?.Sim;
  if (!model || typeof model.setWater !== 'function') fail(ERROR_CODES.NOT_READY, '燃烧条件模型尚未就绪');
  return model;
}

function polishMetalPlate(s, index) {
  const plate = s.plates[index];
  requireCondition(plate && plate.polish < 0.95, '该金属片已经打磨');
  s.addPolish(index, 12);
}

function addMetalSolution(s, tubeIndex, solution) {
  const tube = s.tubes[tubeIndex];
  requireCondition(tube && tube.vol < 0.0259, '试管已满');
  requireCondition(s.pour(tubeIndex, solution), '溶液加入失败');
}

function putMetalPlate(s, plateIndex, tubeIndex) {
  const plate = s.plates[plateIndex];
  const tube = s.tubes[tubeIndex];
  requireCondition(plate && tube && tube.vol > 1e-7, '请先向试管加入溶液');
  requireCondition(plate.tube !== tubeIndex, '金属片已在该试管中');
  s.putPlate(plateIndex, tubeIndex);
}

function acidBasePH(t) {
  if (!t || t.vol <= 1e-9) return null;
  const V = t.vol;
  const n = t.n;
  let cOH = 0;
  if (n.NaOH > 1e-9) cOH += n.NaOH / V;
  if (n.Na2CO3 > 1e-9) cOH += Math.sqrt(2.1e-4 * n.Na2CO3 / V);
  if (n.CaOH2 > 1e-9) cOH += 2 * n.CaOH2 / V;
  if (cOH > 1e-9) return Math.min(14, 14 + Math.log(cOH) / Math.LN10);
  const ex = n.HCl - n.NaOH;
  if (ex > 1e-9) return Math.max(0, -Math.log(ex / V) / Math.LN10);
  return 7;
}

function acidBaseTubeMeasurements(s) {
  return Object.fromEntries(s.tubes.flatMap((t, i) => {
    const n = i + 1;
    return [
      [`tube${n}VolumeML`, measurement(t.vol * 1000, 'mL', `tube_${n}_solution_volume`, 0.01)],
      [`tube${n}PH`, measurement(t.pH ? t.pH() : acidBasePH(t), 'pH', `tube_${n}_acid_base_equilibrium`, 0.01, 'TUBE_EMPTY')],
      [`tube${n}TemperatureC`, measurement(t.vol > 1e-7 ? t.T : null, 'degC', `tube_${n}_solution_temperature`, 0.01, 'TUBE_EMPTY')],
      [`tube${n}PrecipitateMol`, measurement(t.ppt(), 'mol', `tube_${n}_ba_ca_precipitate`, 0.000001)],
      [`tube${n}HydrogenML`, measurement(t.nH2 * 22400, 'mL', `tube_${n}_hydrogen`, 0.01)],
      [`tube${n}CarbonDioxideML`, measurement(t.nCO2 * 22400, 'mL', `tube_${n}_carbon_dioxide`, 0.01)],
      [`tube${n}PhenolphthaleinIndex`, measurement(t.phenol(), 'index', `tube_${n}_phenolphthalein_color`, 0.01)],
    ];
  }));
}

function ionTubeMeasurements(s) {
  return Object.fromEntries([0, 1, 2, 3].flatMap((i) => {
    const n = i + 1;
    const T = s.tubes[i];
    return [
      [`tube${n}VolumeML`, measurement(T.vol, 'mL', `tube_${n}_reagent_and_sample_volume`, 0.01)],
      [`tube${n}SolidMmol`, measurement(s.solid(i) * 1000, 'mmol', `tube_${n}_total_precipitate`, 0.001)],
      [`tube${n}Turbidity`, measurement(s.turbid(i), 'index', `tube_${n}_suspended_precipitate`, 0.001)],
      [`tube${n}BubbleIndex`, measurement(T.bub, 'index', `tube_${n}_gas_bubbles`, 0.01)],
    ];
  }));
}

const configs = {
  'chemistry.macro.13-neutralization-phenolphthalein': {
    advanceSeconds: 2,
    mapping: chem13Mapping,
    state(s) {
      return {
        t: round(s.t, 3),
        step: procedureStep(s),
        phase: s.overflow ? 'overflow' : s.dripping ? 'titrating' : s.pouring ? 'pouring' : 'idle',
        params: params(s, chem13Mapping),
        naohVolumeML: round(s.naohV, 3),
        hclVolumeML: round(s.hclV, 3),
        solutionVolumeML: round(s.V(), 3),
        acidDrops: s.drops,
        indicatorDrops: s.indDrops,
        pH: s.V() >= 0.05 ? round(s.pH(), 3) : null,
        temperatureC: s.V() >= 0.05 ? round(s.T, 3) : null,
        temperatureRiseC: s.V() >= 0.05 ? round(s.dT(), 3) : null,
        thermometerInserted: Boolean(s.thermoIn),
        thermometerTemperatureC: s.thermoIn && s.V() >= 0.5 ? round(s.thermoT, 3) : null,
        phPaperTested: Boolean(s.phTested),
        phPaperValue: s.phTested ? s.phValue : null,
        litmusTested: Boolean(s.litmusTested),
        overflow: Boolean(s.overflow),
      };
    },
    measurements(s) {
      return {
        pH: measurement(
          s.V() >= 0.05 ? s.pH() : null,
          'pH', 'strong_acid_base_ion_product', 0.01,
          'SOLUTION_VOLUME_BELOW_ONE_DROP',
        ),
        temperatureC: measurement(
          s.V() >= 0.05 ? s.T : null,
          'degC', 'solution_heat_balance', 0.01,
          'NO_SOLUTION_IN_BEAKER',
        ),
        temperatureRiseC: measurement(
          s.V() >= 0.05 ? s.dT() : null,
          'K', 'reaction_heat_and_newton_cooling', 0.01,
          'NO_SOLUTION_IN_BEAKER',
        ),
        thermometerTemperatureC: measurement(
          s.thermoIn && s.V() >= 0.5 ? s.thermoT : null,
          'degC',
          'thermometer_lagged_readout',
          0.1,
          !s.thermoIn ? 'THERMOMETER_NOT_INSERTED' : 'THERMOMETER_NOT_IMMERSED',
        ),
        naohVolumeML: measurement(s.naohV, 'mL', 'NaOH_added_volume', 0.01),
        hclVolumeML: measurement(s.hclV, 'mL', 'HCl_added_volume', 0.01),
        solutionVolumeML: measurement(s.V(), 'mL', 'acid_base_indicator_volume', 0.01),
        acidDrops: measurement(s.drops, 'drop', '0.05_mL_per_drop', 1),
        indicatorDrops: measurement(s.indDrops, 'drop', 'indicator_drop_count', 1),
        theoreticalEquivalenceVolumeML: measurement(
          s.Veq(), 'mL', 'naohV*naohC/hclC', 0.01,
        ),
        actualEquivalenceVolumeML: measurement(
          s.VeqActual(), 'mL', 'nNaoh/hclC', 0.01,
        ),
        reactedHClMMol: measurement(s.nReact(), 'mmol', 'min(nNaoh,nHcl)', 0.001),
        reactionHeatKJ: measurement(
          s.nReact() * 0.0573, 'kJ', 'nReact_mmol*0.0573_kJ/mmol', 0.001,
        ),
        phPaperValue: measurement(
          s.phTested ? s.phValue : null,
          'pH',
          'ph_paper_half_unit_readout',
          0.5,
          'PH_PAPER_NOT_TESTED',
        ),
        procedureStep: measurement(procedureStep(s), 'step', 'guided_mode_step_index', 1),
      };
    },
    warnings(s) {
      return [
        '读数来自客户端强酸强碱混合、反应热与牛顿冷却模型，不是真实实验测量。',
        ...(s.overflow ? ['溶液超过烧杯 55 mL 容量，模型已标记溢出。'] : []),
      ];
    },
    actions: {
      pourNaoh(s) {
        if (s.naohV >= s.P.naohV - 1e-6) {
          fail('ACTION_PRECONDITION_FAILED', 'NaOH 已达到设定体积');
        }
        if (s.pouring) fail('ACTION_BUSY', '正在倾倒 NaOH');
        actChem13('pour');
      },
      addIndicatorDrop(s) {
        if (s.indDrops >= 3) fail('ACTION_PRECONDITION_FAILED', '指示剂最多滴加 3 滴');
        s.addIndicator();
      },
      insertThermometer(s) {
        if (s.thermoIn) fail('ACTION_PRECONDITION_FAILED', '温度计已经插入');
        if (s.V() < 0.5) fail('ACTION_PRECONDITION_FAILED', '烧杯中没有足够溶液，温度计无法浸没');
        actChem13('thermo');
      },
      addAcidDrop(s) {
        if (s.V() < 0.5) fail('ACTION_PRECONDITION_FAILED', '烧杯中尚无足够溶液');
        s.addAcidDrop();
      },
      titrateToEndpoint(s) {
        if (s.naohV < 0.5) fail('ACTION_PRECONDITION_FAILED', '请先向烧杯中加入 NaOH 溶液');
        if (s.indDrops <= 0) fail('ACTION_PRECONDITION_FAILED', '请先加入指示剂');
        const endpoint = s.P.indicator === 'litmus' ? 7.4 : 8.2;
        if (s.pH() <= endpoint) fail('ACTION_PRECONDITION_FAILED', '已经到达模型终点');
        actChem13('titrate');
      },
      testWithPhPaper(s) {
        if (s.V() < 0.5) fail('ACTION_PRECONDITION_FAILED', '烧杯中尚无溶液，无法蘸取');
        requireCondition(s.dipRod() !== false, '玻璃棒蘸取溶液失败');
        requireCondition(s.touchPhPaper() !== false, 'pH 试纸显色失败');
      },
      testWithLitmus(s) {
        if (s.V() < 0.5) fail('ACTION_PRECONDITION_FAILED', '烧杯中尚无溶液，无法蘸取');
        requireCondition(s.dipRod() !== false, '玻璃棒蘸取溶液失败');
        requireCondition(s.touchLitmus() !== false, '石蕊试纸显色失败');
      },
    },
    reset() {
      api().reset();
      syncParams();
    },
  },

  'chemistry.macro.01-air-oxygen-content': {
    advanceSeconds: 1,
    mapping: chem01Mapping,
    locks: {
      redPMass: {
        when: (s) => Boolean(s.loaded),
        code: 'PARAMETER_LOCKED_AFTER_LOAD',
        message: '药品装入后不能改变红磷用量；请先重置实验。',
      },
      reagent: {
        when: (s) => Boolean(s.loaded),
        code: 'PARAMETER_LOCKED_AFTER_LOAD',
        message: '药品装入后不能更换反应试剂；请先重置实验。',
      },
      beakerWaterVolume: {
        when: (s) => Boolean(s.riseStarted),
        code: 'PARAMETER_LOCKED_AFTER_WATER_RISE',
        message: '开始进水后不能改变烧杯水量；请先重置实验。',
      },
    },
    state(s) {
      const owner = api();
      if (typeof owner.state === 'function') return owner.state();
      return {
        phase: s.phase,
        step: procedureStep(s),
        params: params(s, chem01Mapping),
        pressureKPa: round(s.pressure(), 3),
        temperatureC: round(s.Tc(), 3),
        enteredWaterML: round(s.Vin * 1000, 2),
        measuredWaterML: s.readDone ? round(s.VinRead * 1000, 2) : null,
        oxygenPercent: round(s.frac() * 100, 3),
        oxygenRemainingPercent: round(s.o2LeftFrac() * 100, 3),
        loaded: Boolean(s.loaded),
        lampOn: Boolean(s.lampOn),
        lit: Boolean(s.lit),
        inserted: Boolean(s.inserted),
        clampOpen: Boolean(s.clampOpen),
        cooled: Boolean(s.cooled()),
        waterRiseStarted: Boolean(s.riseStarted),
        waterRiseDone: Boolean(s.riseDone),
        readDone: Boolean(s.readDone),
      };
    },
    measurements(s) {
      const readFraction = s.readDone && s.Vair0 > 0 ? s.VinRead / s.Vair0 : null;
      return {
        pressureKPa: measurement(s.pressure(), 'kPa', 'ideal_gas_nRT/V', 0.1),
        temperatureC: measurement(s.Tc(), 'degC', 'jar_gas_temperature', 0.1),
        enteredWaterML: measurement(s.Vin * 1000, 'mL', 'current_water_entry_volume', 0.1),
        oxygenVolumePercent: measurement(s.frac() * 100, '%', 'current_Vin/Vair0*100', 0.1),
        measuredWaterML: measurement(
          s.readDone ? s.VinRead * 1000 : null,
          'mL',
          'stable_water_level_reading',
          0.1,
          'WATER_READING_NOT_READY',
        ),
        measuredOxygenPercent: measurement(
          readFraction === null ? null : readFraction * 100,
          '%',
          'measured_VinRead/Vair0*100',
          0.1,
          'WATER_READING_NOT_READY',
        ),
        oxygenRemainingPercent: measurement(
          s.o2LeftFrac() * 100, '%', 'nO2/nO2_0*100', 1,
        ),
        initialAirVolumeML: measurement(s.Vair0 * 1000, 'mL', 'jar_volume_minus_initial_water', 1),
        theoreticalOxygenVolumeML: measurement(
          s.idealVin() * 1000, 'mL', '0.21*Vair0', 1,
        ),
        burnPercent: measurement(s.burnFrac * 100, '%', 'consumed_reagent_fraction', 0.1),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
        procedureStep: measurement(procedureStep(s), 'step', 'guided_mode_step_index', 1),
      };
    },
    warnings(s) {
      return [
        '读数来自客户端燃烧、气体守恒、冷却与补水模型，不是真实实验测量。',
        ...(!s.readDone ? ['尚未形成稳定读数；measuredWaterML 和 measuredOxygenPercent 保持为空。'] : []),
        ...(s.P.reagent !== 'red' ? ['当前替代试剂会生成气态产物，通常不能测得氧气约占空气体积的 1/5。'] : []),
        ...(s.P.seal === 'leak' ? ['当前装置漏气，外部空气会进入或逸出，结果可能偏小。'] : []),
      ];
    },
    actions: {
      loadReagent(s) {
        if (s.loaded) fail('ACTION_PRECONDITION_FAILED', '药品已经装入');
        actChem01('load');
      },
      closeClamp(s) {
        if (!s.loaded) fail('ACTION_PRECONDITION_FAILED', '请先装入药品');
        if (!s.clampOpen) fail('ACTION_PRECONDITION_FAILED', '弹簧夹已经夹紧');
        actChem01('clamp');
      },
      lightLamp(s) {
        if (!s.loaded) fail('ACTION_PRECONDITION_FAILED', '请先装入药品');
        if (s.lampOn) fail('ACTION_PRECONDITION_FAILED', '酒精灯已经点燃');
        actChem01('light');
      },
      igniteReagent(s) {
        if (!s.loaded || !s.lampOn) {
          fail('ACTION_PRECONDITION_FAILED', '需要先装入药品并点燃酒精灯');
        }
        if (s.lit || s.everLit) fail('ACTION_PRECONDITION_FAILED', '药品已经点燃过');
        actChem01('ignite');
      },
      insertSpoon(s) {
        if (!s.everLit) fail('ACTION_PRECONDITION_FAILED', '请先点燃燃烧匙中的药品');
        if (s.inserted) fail('ACTION_PRECONDITION_FAILED', '燃烧匙已经伸入并塞紧');
        actChem01('insert');
      },
      openClamp(s) {
        if (!s.everLit) fail('ACTION_PRECONDITION_FAILED', '尚未发生燃烧，不能执行实验后开夹读数');
        if (s.clampOpen) fail('ACTION_PRECONDITION_FAILED', '弹簧夹已经打开');
        actChem01('open');
      },
    },
    reset() {
      const current = sim();
      // The legacy chem-01 reset recreates P with factory defaults. Preserve
      // the configuration acknowledged by the runtime and clear only progress.
      const preserved = Object.fromEntries(Object.entries(chem01Mapping)
        .map(([canonical, internal]) => [internal, current.P[internal]]));
      const owner = api();
      if (typeof owner.reset === 'function') owner.reset();
      else owner.app.resetAll(true);
      for (const [internal, value] of Object.entries(preserved)) current.P[internal] = value;
      syncParams();
    },
  },

  'chemistry.macro.02-o2-preparation': {
    advanceSeconds: 1,
    routeSwitchResets: true,
    mapping: chem02Mapping,
    locks: {
      kmno4Mass: {
        when: (s) => s.route === 'kmno4' && Boolean(s.loaded),
        code: 'PARAMETER_LOCKED_AFTER_LOAD', message: '高锰酸钾装样后锁定；请重置后修改。',
      },
      heat: {
        when: (s) => s.route === 'kmno4' && Boolean(s.lit),
        code: 'PARAMETER_LOCKED_AFTER_IGNITION', message: '酒精灯点燃后不能改变加热强度；请先重置。',
      },
      h2o2Concentration: {
        when: (s) => s.route === 'h2o2' && Boolean(s.reacting),
        code: 'PARAMETER_LOCKED_AFTER_REACTION_START', message: '反应开始后过氧化氢浓度锁定；请先重置。',
      },
      h2o2Volume: {
        when: (s) => s.route === 'h2o2' && Boolean(s.reacting),
        code: 'PARAMETER_LOCKED_AFTER_REACTION_START', message: '反应开始后过氧化氢用量锁定；请先重置。',
      },
    },
    state(s) {
      return {
        route: s.route,
        phase: s.phase,
        step: procedureStep(s),
        params: params(s, chem02Mapping),
        loaded: Boolean(s.loaded),
        cotton: Boolean(s.cotton),
        clamped: Boolean(s.clamped),
        capOff: Boolean(s.capOff),
        lit: Boolean(s.lit),
        preheated: Boolean(s.preheated),
        reacting: Boolean(s.reacting),
        liquidSealed: s.liquidSealed(),
        gasRateMLPerSecond: round(s.rate, 3),
        oxygenMadeML: round(s.o2Made, 2),
        purgeFraction: round(s.purge, 4),
        steadyBubbles: Boolean(s.steady),
        tubePosition: s.tubeIn,
        bottleGasVolumeML: round(s.Vb, 2),
        oxygenInBottleML: round(s.o2InBottle, 2),
        purity: round(s.purity(), 4),
        bottleFull: Boolean(s.bottleFull),
        plateOn: Boolean(s.plateOn),
        bottleOut: Boolean(s.bottleOut),
        tested: Boolean(s.tested),
        rekindle: s.tested ? s.rekindle : null,
        cracked: Boolean(s.cracked),
        clogged: Boolean(s.clogged),
      };
    },
    measurements(s) {
      return {
        oxygenMadeML: measurement(s.o2Made, 'mL', 'oxygen_generated_by_reagent_model', 0.1),
        theoreticalOxygenML: measurement(s.o2TotalFor(), 'mL', 'reagent_stoichiometric_limit', 0.1),
        gasRateMLPerSecond: measurement(s.rate, 'mL/s', 'current_oxygen_flow', 0.01),
        purgeFraction: measurement(s.purge * 100, '%', 'dead_volume_oxygen_displacement', 0.1),
        bottleGasVolumeML: measurement(s.Vb, 'mL', 'water_displacement_gas_volume', 0.1),
        oxygenInBottleML: measurement(s.o2InBottle, 'mL', 'integrated_purge_weighted_collection', 0.1),
        oxygenPurityPercent: measurement(
          s.Vb > 0.5 ? s.purity() * 100 : null,
          '%', 'o2InBottle/Vb*100', 0.1,
          'INSUFFICIENT_COLLECTED_GAS',
        ),
        fillPercent: measurement(s.fillFrac() * 100, '%', 'bottle_water_displacement_fraction', 0.1),
        rekindleLevel: measurement(
          s.tested ? s.rekindle : null,
          'level', 'splint_test_0_none_0.5_weak_1_rekindled', 0.5,
          'SPLINT_NOT_TESTED',
        ),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
        procedureStep: measurement(procedureStep(s), 'step', 'guided_mode_step_index', 1),
      };
    },
    warnings(s) {
      return [
        '仅覆盖页面已有的 KMnO4 固体加热与 H2O2/MnO2 固液常温两条路线，以及排水集气和木条检验。',
        '结果来自客户端制气、死体积置换和排水模型，不是真实气体测量。',
        ...(s.cracked ? ['模型已标记试管炸裂；请重置后按规范预热并先移导管再熄灯。'] : []),
        ...(s.clogged ? ['模型已标记导管堵塞；KMnO4 路线需要在试管口放棉花。'] : []),
      ];
    },
    actions: {
      immerseTube(s) { actChem02('tubeIn'); },
      loadReagent(s) {
        if (s.loaded) fail('ACTION_PRECONDITION_FAILED', '药品已经装入');
        actChem02('load');
      },
      addCotton(s) {
        if (s.route !== 'kmno4') fail('ACTION_ROUTE_MISMATCH', '棉花动作仅属于 KMnO4 加热路线');
        if (s.cotton) fail('ACTION_PRECONDITION_FAILED', '棉花已经放置');
        actChem02('cotton');
      },
      clampTube(s) {
        if (s.clamped) fail('ACTION_PRECONDITION_FAILED', '铁夹已经旋紧');
        actChem02('clamp');
      },
      removeLampCap(s) {
        if (s.capOff) fail('ACTION_PRECONDITION_FAILED', '灯帽已经取下');
        actChem02('capOff');
      },
      lightLamp(s) {
        if (s.route !== 'kmno4') fail('ACTION_ROUTE_MISMATCH', 'H2O2 路线不需要酒精灯');
        if (!s.capOff) fail('ACTION_PRECONDITION_FAILED', '请先取下灯帽');
        if (s.lit) fail('ACTION_PRECONDITION_FAILED', '酒精灯已经点燃');
        actChem02('light');
      },
      addHydrogenPeroxide(s) {
        if (s.route !== 'h2o2') fail('ACTION_ROUTE_MISMATCH', '该动作仅属于 H2O2/MnO2 路线');
        if (s.reacting) fail('ACTION_PRECONDITION_FAILED', '反应已经开始');
        actChem02('addH2O2');
      },
      collectOverWater(s) {
        if (s.tubeIn === 2) fail('ACTION_PRECONDITION_FAILED', '导管已在集气瓶口');
        actChem02('tubeBottle');
      },
      removeTubeFromWater(s) {
        if (s.tubeIn === 0) fail('ACTION_PRECONDITION_FAILED', '导管已经移出水面');
        actChem02('tubeOut');
      },
      extinguishLamp(s) {
        if (s.route !== 'kmno4' || !s.lit) fail('ACTION_PRECONDITION_FAILED', '点燃的酒精灯不存在');
        actChem02('capOn');
      },
      coverBottle(s) {
        if (s.plateOn) fail('ACTION_PRECONDITION_FAILED', '玻璃片已经盖上');
        actChem02('plate');
      },
      removeBottle(s) {
        if (s.bottleOut) fail('ACTION_PRECONDITION_FAILED', '集气瓶已经取出');
        actChem02('bottleOut');
      },
      testWithSplint(s) {
        if (s.tested) fail('ACTION_PRECONDITION_FAILED', '木条检验已经完成');
        actChem02('splint');
      },
    },
    reset() {
      const current = sim();
      const preserved = Object.fromEntries(Object.entries(chem02Mapping)
        .filter(([, internal]) => internal !== '@route')
        .map(([canonical, internal]) => [internal, current.P[internal]]));
      const route = current.route;
      api().reset();
      for (const [internal, value] of Object.entries(preserved)) current.P[internal] = value;
      if (current.route !== route) current.setRoute(route);
      syncParams();
    },
  },

  'chemistry.macro.03-water-electrolysis': {
    advanceSeconds: 2,
    mapping: { volt: 'volt', electrolyteConcentration: 'cE', electrolyte: 'electrolyte', electrode: 'electrode' },
    locks: {
      volt: { when: (s) => s.powerOn || s.runTime > 0, code: 'PARAMETER_LOCKED_DURING_ELECTROLYSIS', message: '电解过程中不能改变电压；请先关闭电源并重置。' },
      cE: { when: (s) => s.elecAdded, code: 'PARAMETER_LOCKED_AFTER_ADDING_ELECTROLYTE', message: '加入电解质后浓度锁定；请重置后修改。' },
      electrolyte: { when: (s) => s.elecAdded, code: 'PARAMETER_LOCKED_AFTER_ADDING_ELECTROLYTE', message: '加入电解质后种类锁定；请重置后修改。' },
      electrode: { when: (s) => s.runTime > 0, code: 'PARAMETER_LOCKED_DURING_ELECTROLYSIS', message: '已经开始电解，不能更换电极；请重置。' },
    },
    state(s) {
      return {
        t: round(s.t, 3), phase: s.phase, step: procedureStep(s), params: params(s, this.mapping),
        electrolyteAdded: s.elecAdded, powerOn: s.powerOn, lampOn: s.lampOn, splintLit: s.splintLit, currentA: round(s.I, 5),
        hydrogenVolumeML: round(s.vH2, 3), oxygenVolumeML: round(s.vO2, 3),
        hydrogenRateMLPerSecond: round(s.rateH2, 5), oxygenRateMLPerSecond: round(s.rateO2, 5),
        hydrogenTubeOut: s.tubeOut.neg, oxygenTubeOut: s.tubeOut.pos,
        glowTest: s.glow.result, burnTest: s.burn.result, copperIonMol: round(s.cuIon, 7),
      };
    },
    measurements(s) {
      return {
        hydrogenVolumeML: measurement(s.vH2, 'mL', 'faraday_cathode_generation', 0.01),
        oxygenVolumeML: measurement(s.vO2, 'mL', 'faraday_anode_generation_with_loss', 0.01),
        gasVolumeRatio: measurement(s.vO2 >= 0.05 ? s.ratio() : null, 'ratio', 'vH2/vO2', 0.01, 'OXYGEN_VOLUME_BELOW_RATIO_THRESHOLD'),
        currentA: measurement(s.I, 'A', 'electrolysis_resistance_model', 0.001),
        hydrogenRateMLPerSecond: measurement(s.rateH2, 'mL/s', 'I/(2F)*24000', 0.001),
        oxygenRateMLPerSecond: measurement(s.rateO2, 'mL/s', 'I/(4F)*24000*(1-o2Loss)', 0.001),
        lostHydrogenML: measurement(s.lostH2, 'mL', 'gas_lost_after_tube_removed_or_full', 0.01),
        lostOxygenML: measurement(s.lostO2, 'mL', 'gas_lost_after_tube_removed_or_full', 0.01),
        copperAnodeDissolvedMol: measurement(s.cuIon, 'mol', 'copper_anode_faraday_dissolution', 0.000001),
        runTimeSeconds: measurement(s.runTime, 's', 'time_with_positive_current', 0.1),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
        glowTestResult: measurement(s.glow.done ? ({ rekindle: 1, out: 0 }[s.glow.result] ?? null) : null, 'level', '1_rekindle_0_splint_out', 1, 'GLOW_TEST_NOT_PERFORMED'),
        burnTestResult: measurement(s.burn.done ? ({ h2flame: 1, pop: 0.5, flare: 0, normal: 0, burned: 0 }[s.burn.result] ?? null) : null, 'level', '1_h2_flame_0.5_pop_0_no_h2_flame', 0.5, 'BURN_TEST_NOT_PERFORMED'),
        procedureStep: measurement(procedureStep(s), 'step', 'guided_mode_step_index', 1),
      };
    },
    warnings(s) {
      return [
        '仅覆盖页面已有的 NaOH/稀硫酸/不加电解质与铂/石墨/铜电极组合，以及排水集气、木条检验。',
        '气体体积由法拉第定律和页面固定损耗系数计算，不是真实气体或电流传感器读数。',
        ...(s.P.electrode === 'cu' ? ['铜阳极会溶解，正极不析出氧气；该边界由页面模型表示。'] : []),
      ];
    },
    actions: {
      addElectrolyte(s) { requireCondition(!s.elecAdded, '电解质已经加入'); s.addElectrolyte(); },
      switchPowerOn(s) { requireCondition(!s.powerOn, '电源已经接通'); s.setPower(true); },
      switchPowerOff(s) { requireCondition(s.powerOn, '电源尚未接通'); s.setPower(false); },
      lightAlcoholLamp(s) { requireCondition(!s.lampOn, '酒精灯已经点燃'); s.setLamp(true); },
      extinguishAlcoholLamp(s) { requireCondition(s.lampOn, '酒精灯尚未点燃'); s.setLamp(false); },
      lightWoodSplint(s) { requireCondition(s.lampOn, '请先点燃酒精灯'); requireCondition(!s.splintLit, '木条已经点燃'); s.lightSplint(); },
      takeHydrogenTube(s) { requireCondition(!s.tubeOut.neg, '负极试管已取出'); s.takeTube('neg'); },
      takeOxygenTube(s) { requireCondition(!s.tubeOut.pos, '正极试管已取出'); s.takeTube('pos'); },
      testOxygenWithGlowingSplint(s) {
        requireCondition(s.tubeOut.pos && s.vO2 >= 3, '需先取出正极试管并收集至少 3 mL O2');
        requireCondition(!s.glow.done, '带火星木条检验已完成'); s.testGlow('pos');
      },
      testHydrogenWithBurningSplint(s) {
        requireCondition(s.splintLit && s.tubeOut.neg && s.vH2 >= 3, '需先点燃木条、取出负极试管并收集至少 3 mL H2');
        requireCondition(!s.burn.done, '燃着木条检验已完成'); s.testBurn('neg');
      },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().app.resetAll(true)); },
  },

  'chemistry.macro.04-water-filtration': {
    advanceSeconds: 3,
    mapping: {
      mudTurbidity: 'mudConc', mudVolumeML: 'mudVol', dyeConcentration: 'dyeConc',
      activatedCarbonMassG: 'carbonAmt', filterPaper: 'paperTorn', receivingBeaker: 'beakerDirty',
    },
    locks: {
      mudTurbidity: { when: (s) => s.poured > 0.5, code: 'PARAMETER_LOCKED_AFTER_POUR_START', message: '开始倾倒浑水后浊度锁定；请重置。' },
      mudVolumeML: { when: (s) => s.poured > 0.5, code: 'PARAMETER_LOCKED_AFTER_POUR_START', message: '开始倾倒浑水后体积锁定；请重置。' },
      dyeConcentration: { when: (s) => s.carbon.added > 0, code: 'PARAMETER_LOCKED_AFTER_CARBON_ADD', message: '加入活性炭后有色水浓度锁定；请重置。' },
      activatedCarbonMassG: { when: (s) => s.carbon.added > 0, code: 'PARAMETER_LOCKED_AFTER_CARBON_ADD', message: '加入活性炭后用量锁定；请重置。' },
    },
    state(s) {
      return {
        t: round(s.t, 3), step: procedureStep(s), params: params(s, this.mapping),
        paperFold: round(s.paper.fold, 3), paperInFunnel: s.paper.inFunnel, paperWet: round(s.paper.wet, 3),
        funnelOnRing: Boolean(s.funnel.onRing), receiverSlot: s.beaker.slot, glassRodSlot: s.rod.slot,
        pouredML: round(s.poured, 2), funnelLiquidML: round(s.funnelVol, 2),
        filtrateVolumeML: round(s.filtrate.vol, 2), filtrateTurbidity: round(s.filtrate.turbid, 4),
        carbonAdded: Boolean(s.carbon.added), carbonStirred: round(s.carbon.stir, 3),
        carbonColor: round(s.carbon.color, 4), done: s.done,
      };
    },
    measurements(s) {
      return {
        paperFoldFraction: measurement(s.paper.fold, 'fraction', 'filter_paper_fold_progress', 0.01),
        paperWetFraction: measurement(s.paper.wet, 'fraction', 'wet_paper_contact_model', 0.01),
        pouredMudVolumeML: measurement(s.poured, 'mL', '24_mL_per_s_fixed_pour_model', 0.1),
        funnelLiquidML: measurement(s.funnelVol, 'mL', 'funnel_liquid_balance', 0.1),
        filtrateVolumeML: measurement(s.filtrate.vol, 'mL', 'receiver_volume_balance', 0.1),
        filtrateTurbidity: measurement(s.filtrate.vol > 0.01 ? s.filtrate.turbid : null, 'fraction', 'turbid_mass/filtrate_volume', 0.001, 'NO_FILTRATE_YET'),
        overflowVolumeML: measurement(s.overflow, 'mL', 'gap_flow_above_paper_rim', 0.1),
        spilledVolumeML: measurement(s.spilled, 'mL', 'outside_receiver_or_free_pour_loss', 0.1),
        splashVolumeML: measurement(s.splash, 'mL', 'receiver_not_touching_glass_wall', 0.1),
        filterCakeFraction: measurement(s.cake, 'fraction', 'mud_load_filter_cake', 0.01),
        drainRateMLPerSecond: measurement(s.drainRate, 'mL/s', 'paper_cake_and_turbidity_resistance', 0.1),
        carbonStirFraction: measurement(s.carbon.stir, 'fraction', 'fixed_2.6_s_adsorption_mixing', 0.01),
        coloredWaterAbsorbanceIndex: measurement(s.carbon.color, 'index', 'residual_dye_fraction_model', 0.001),
        rodTearFraction: measurement(s.rodTear, 'fraction', 'rod_pressure_tear_progress', 0.01),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
        procedureStep: measurement(procedureStep(s), 'step', 'guided_mode_step_index', 1),
      };
    },
    warnings() {
      return ['仅覆盖沉淀/过滤、滤纸一贴二低三靠、活性炭吸附和给定的错误操作后果；不模拟任意天然水成分。'];
    },
    actions: {
      foldFilterPaper(s) { requireCondition(s.paper.inFunnel === 'none', '滤纸已放入漏斗'); s.setFold(1); },
      placeFilterPaper(s) { requireCondition(s.paper.fold >= 0.68, '请先将滤纸对折并折成圆锥'); requireCondition(s.placePaper(), '当前不能放置滤纸'); },
      wetFilterPaper(s) { requireCondition(s.paper.inFunnel !== 'none', '请先放入滤纸'); requireCondition(s.paper.wet < 1, '滤纸已经润湿'); s.wetPaper(2); },
      placeFunnelOnRing(s) { requireCondition(!s.funnel.onRing, '漏斗已在铁圈上'); s.placeFunnel(); },
      placeReceivingBeaker(s) { requireCondition(s.funnel.onRing, '请先放好漏斗'); requireCondition(s.beaker.slot === 'none', '接收烧杯已放置'); s.placeRecv('touch'); },
      placeGlassRod(s) { requireCondition(s.funnel.onRing, '请先放好漏斗'); requireCondition(s.rod.slot === 'none', '玻璃棒已放置'); s.placeRod('three'); },
      pourMuddyWater(s) {
        requireCondition(s.funnel.onRing && s.rod.slot !== 'none', '需要漏斗和玻璃棒引流');
        requireCondition(s.poured < s.P.mudVol - 0.01, '浑水已经倒完');
        s.pourOn('touch');
        for (let i = 0; i < 60 * 20 && s.poured < s.P.mudVol - 0.01; i += 1 / 60) s.tick(1 / 60);
        s.pourOff();
      },
      addActivatedCarbon(s) { requireCondition(!s.carbon.added, '活性炭已经加入'); s.scoopCarbon(); requireCondition(s.addCarbon(), '当前不能加入活性炭'); },
      stirCarbonAndWater(s) { requireCondition(s.carbon.added, '请先加入活性炭'); for (let i = 0; i < 60 * 5 && s.carbon.stir < 1; i += 1 / 60) s.stir(1 / 60); },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().reset()); },
  },

  'chemistry.macro.05-mass-conservation': {
    advanceSeconds: 3,
    mapping: { whitePhosphorusMassG: 'whiteP', hclMassPercent: 'hclConc', sodiumCarbonateMassG: 'na2co3', seal: 'seal' },
    locks: {
      whitePhosphorusMassG: { when: (s) => s.A.weighed, code: 'PARAMETER_LOCKED_AFTER_WEIGHING', message: '白磷首次称量后锁定；请重置。' },
      hclMassPercent: { when: (s) => s.B.weighed, code: 'PARAMETER_LOCKED_AFTER_WEIGHING', message: '盐酸浓度在 B 装置首次称量后锁定；请重置。' },
      sodiumCarbonateMassG: { when: (s) => s.B.weighed, code: 'PARAMETER_LOCKED_AFTER_WEIGHING', message: '碳酸钠质量在 B 装置首次称量后锁定；请重置。' },
      seal: { when: (s) => s.B.weighed, code: 'PARAMETER_LOCKED_AFTER_WEIGHING', message: '密闭方式在 B 装置首次称量后锁定；请重置。' },
    },
    state(s) {
      return {
        t: round(s.t, 3), params: params(s, this.mapping),
        aWeighed: s.A.weighed, aWeighedAfter: s.A.weighed2, bWeighed: s.B.weighed, bWeighedAfter: s.B.weighed2,
        stopperOut: s.A.stopperOut, everHot: s.A.everHot, everLit: s.A.everLit, lampLit: s.lampLit, lampCapped: s.lampCapped,
        riderA: round(s.A.rider, 4), riderB: round(s.B.rider, 4),
        aMassG: s.A.m1, aMassAfterG: s.A.m2, bMassG: s.B.m1, bMassAfterG: s.B.m2,
        aPressureKPa: round(s.A.P, 2), aTemperatureC: round(s.A.Tg - 273.15, 2),
        aBurned: s.A.burned, aCooled: s.A.cooled, bPoured: s.B.poured, bReacting: s.B.reacting, bDone: s.B.done,
      };
    },
    measurements(s) {
      return {
        massA1G: measurement(s.A.weighed ? s.A.m1 : null, 'g', 'balance_weights_plus_rider', 0.1, 'A_NOT_WEIGHED_YET'),
        massA2G: measurement(s.A.weighed2 ? s.A.m2 : null, 'g', 'post_reaction_balance_reading', 0.1, 'A_POST_REACTION_WEIGHING_NOT_DONE'),
        massB1G: measurement(s.B.weighed ? s.B.m1 : null, 'g', 'balance_weights_plus_rider', 0.1, 'B_NOT_WEIGHED_YET'),
        massB2G: measurement(s.B.weighed2 ? s.B.m2 : null, 'g', 'post_reaction_balance_reading', 0.1, 'B_POST_REACTION_WEIGHING_NOT_DONE'),
        loadAG: measurement(s.A.load, 'g', 'flask_reagent_balloon_and_gas_load', 0.01),
        loadBG: measurement(s.B.load, 'g', 'flask_acid_carbonate_and_gas_load', 0.01),
        massChangeAG: measurement(s.A.load - s.A.load0, 'g', 'current_load_minus_initial_load', 0.01),
        massChangeBG: measurement(s.B.load - s.B.load0, 'g', 'current_load_minus_initial_load', 0.01),
        pressureAKPa: measurement(s.A.P, 'kPa', 'ideal_gas_and_balloon_pressure_model', 0.1),
        temperatureAC: measurement(s.A.Tg - 273.15, 'degC', 'gas_temperature_heat_balance', 0.1),
        balloonAVolumeML: measurement(s.A.Vb, 'mL', 'balloon_volume_force_balance', 0.1),
        balloonBVolumeML: measurement(s.P.seal === 'closed' ? s.B.Vb : null, 'mL', 'co2_balloon_volume', 0.1, 'B_APPARATUS_OPEN_NO_BALLOON'),
        carbonDioxideGeneratedMmol: measurement(s.B.nCO2 * 1000, 'mmol', 'sodium_carbonate_reaction_extent', 0.001),
        carbonDioxideEscapedMmol: measurement(s.B.nCO2out * 1000, 'mmol', 'open_vessel_co2_loss', 0.001),
        phosphorusRemainingMol: measurement(s.A.nP, 'mol', 'white_phosphorus_left', 0.000001),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
      };
    },
    warnings() { return ['天平读数来自页面砝码、游码和载荷模型，不是真实天平；白磷与碳酸钠两组实验独立模拟。']; },
    actions: {
      weighA(s) {
        const a = s.A;
        const target = Math.max(0, Math.min(1, (a.load - a.weights) / 5));
        s.setRiderA(target);
        for (let i = 0; i < 240 && !s.balA(); i += 1) s.tick(1 / 60);
        requireCondition(s.balA(), '天平 A 尚未平衡，不能确认称量');
        requireCondition(s.commitRiderA(), '天平 A 称量记录失败');
      },
      weighB(s) {
        const b = s.B;
        const target = Math.max(0, Math.min(1, (b.load - b.weights) / 5));
        s.setRiderB(target);
        for (let i = 0; i < 240 && !s.balB(); i += 1) s.tick(1 / 60);
        requireCondition(s.balB(), '天平 B 尚未平衡，不能确认称量');
        requireCondition(s.commitRiderB(), '天平 B 称量记录失败');
      },
      weighAAfterReaction(s) {
        requireCondition(s.A.everLit && s.A.cooled, '需待白磷反应结束并冷却后再进行 A 装置二次称量');
        const a = s.A;
        s.setRiderA(Math.max(0, Math.min(1, (a.load - a.weights) / 5)));
        for (let i = 0; i < 240 && !s.balA(); i += 1) s.tick(1 / 60);
        requireCondition(s.balA(), '反应后天平 A 尚未平衡');
        requireCondition(s.commitRiderA(), 'A 装置反应后称量记录失败');
      },
      weighBAfterReaction(s) {
        requireCondition(s.B.poured && s.B.done, '需待碳酸钠与盐酸反应结束后再进行 B 装置二次称量');
        const b = s.B;
        s.setRiderB(Math.max(0, Math.min(1, (b.load - b.weights) / 5)));
        for (let i = 0; i < 240 && !s.balB(); i += 1) s.tick(1 / 60);
        requireCondition(s.balB(), '反应后天平 B 尚未平衡');
        requireCondition(s.commitRiderB(), 'B 装置反应后称量记录失败');
      },
      removeStopperFromA(s) { requireCondition(!s.A.stopperOut, 'A 的塞子已取下'); s.A.stopperIn = false; s.A.stopperOut = true; },
      lightAlcoholLamp(s) { requireCondition(!s.lampLit, '酒精灯已点燃'); s.lampLit = true; s.lampCap = false; },
      heatGlassTubeInFlame(s) { requireCondition(s.lampLit, '请先点燃酒精灯'); s.A.tubeHot = 1; s.A.everHot = true; },
      igniteWhitePhosphorus(s) { requireCondition(s.A.everHot, '请先将玻璃导管烧至红热'); s.A.lit = true; s.A.everLit = true; s.A.stopperIn = true; s.A.stopperOut = false; },
      extinguishAlcoholLamp(s) { requireCondition(s.lampLit, '酒精灯未点燃'); s.lampLit = false; s.lampCap = true; s.lampCapped = true; },
      pourSodiumCarbonateIntoAcid(s) { requireCondition(!s.B.poured, '碳酸钠已经倒入'); s.B.poured = true; },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().app.resetAll(true)); },
  },

  'chemistry.macro.06-co2-preparation': {
    advanceSeconds: 2,
    mapping: { acidConcentration: 'acidConc', marbleGrain: 'grain', temperatureC: 'temp' },
    state(s) {
      return {
        t: round(s.t, 3), phase: s.phase, step: procedureStep(s), params: params(s, this.mapping),
        stopperOn: s.stopperOn, tubeAt: s.tubeAt, waterML: s.vWater, acidML: s.vAcid, acidKind: s.acidKind,
        solidKind: s.solidKind, reactionRateMolPerSecond: round(s.rate, 8), flowMLPerSecond: round(s.rateML(), 3),
        reactedCO2Mol: round(s.reacted, 6), collectionFill: round(s.collectFill, 4), collected: s.collected,
        limeTurbidity: round(s.limeTurbid, 4), fullTested: s.fullTested, leakChecked: s.leakChecked,
        splintLit: s.splintLit, splintBurnSeconds: round(s.splintBurn, 2), plateOn: s.plateOn,
      };
    },
    measurements(s) {
      return {
        reactionRateMLPerSecond: measurement(s.rateML(), 'mL/s', 'co2_reaction_rate_at_model_temperature', 0.01),
        reactedCO2Mol: measurement(s.reacted, 'mol', 'cumulative_reaction_extent', 0.000001),
        carbonDioxideEscapedMol: measurement(s.escape, 'mol', 'uncollected_gas_loss', 0.000001),
        collectionFillPercent: measurement(s.collectFill * 100, '%', 'upward_air_displacement_fill', 0.1),
        limewaterTurbidity: measurement(s.limeTurbid, 'fraction', 'caco3_turbidity_and_excess_co2_clearing', 0.01),
        caso4Coverage: measurement(s.caso4Cover, 'fraction', 'sulfuric_acid_passivation', 0.01),
        funnelBackflowML: measurement(s.vFunnel, 'mL', 'pressure_forced_liquid_into_funnel', 0.1),
        hclMistIndex: measurement(s.hclMist, 'index', 'concentrated_hcl_volatility', 0.01),
        gasColumnHeight: measurement(s.column, 'cm', 'leak_test_water_column', 0.1),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
        procedureStep: measurement(procedureStep(s), 'step', 'guided_mode_step_index', 1),
      };
    },
    warnings() { return ['仅覆盖大理石/碳酸钠与盐酸、硫酸等页面既有路线，以及长颈漏斗液封、向上排空气收集、石灰水和验满。']; },
    actions: {
      stopperFlask(s) { requireCondition(!s.stopperOn, '双孔塞已塞紧'); s.setStopper(true); },
      unstopperFlask(s) { requireCondition(s.stopperOn, '双孔塞已取下'); s.setStopper(false); },
      addWaterForLiquidSeal(s) { requireCondition(s.vWater <= 0, '液封用水已经加入'); s.pourWater(); },
      putDeliveryTubeInLimewater(s) { s.setTubeAt('beaker'); },
      putDeliveryTubeInGasJar(s) { s.setTubeAt('jar'); },
      checkAirTightness(s) {
        requireCondition(s.sealed() && s.tipSubmerged(), '需先塞紧双孔塞、加水液封并将导管末端浸入石灰水');
        s.setGrip(1);
        for (let i = 0; i < 120; i += 1) s.step(1 / 60);
        s.releaseGrip();
        for (let i = 0; i < 240 && !s.leakChecked; i += 1) s.step(1 / 60);
        requireCondition(s.leakChecked, '未形成稳定水柱，气密性检验未完成');
      },
      addMarble(s) { requireCondition(!s.solidKind, '已有固体药品'); s.addMarble(); },
      addSodiumCarbonate(s) { requireCondition(!s.solidKind, '已有固体药品'); s.addSoda(); },
      addDiluteHydrochloricAcid(s) { requireCondition(s.vAcid <= 0, '已经加入酸'); s.pourAcid('hcl'); },
      addDiluteSulfuricAcid(s) { requireCondition(s.vAcid <= 0, '已经加入酸'); s.pourAcid('h2so4'); },
      addConcentratedHydrochloricAcid(s) { requireCondition(s.vAcid <= 0, '已经加入酸'); s.pourAcid('conchcl'); },
      lightSplint(s) { requireCondition(!s.splintLit, '木条已经点燃'); s.igniteSplint(); },
      testGasJarFull(s) { requireCondition(s.splintLit, '请先点燃木条'); requireCondition(s.collectFill >= 0.9, '集气瓶尚未收集到 90%，不能验满'); s.testJar(false); },
      coverGasJar(s) { requireCondition(!s.plateOn, '毛玻璃片已经盖上'); s.setPlate(true); },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().reset()); },
  },

  'chemistry.macro.07-co2-candle-stairs': {
    advanceSeconds: 2,
    mapping: { co2ChargeFraction: 'co2', pourRateMLPerSecond: 'rate', pourHeightCM: 'height', candleHeightCM: 'candleH' },
    state(s) {
      return {
        t: round(s.t, 3), params: params(s, this.mapping), jarCO2ML: round(s.jar, 1), pouredML: round(s.poured, 1),
        layerVolumeML: round(s.layer, 1), layerHeightCM: round(s.hLayer, 2),
        lowerLit: s.lit[0], upperLit: s.lit[1], lowerOut: s.out[0], upperOut: s.out[1],
        lowerOutReason: s.why[0], upperOutReason: s.why[1], plateOn: s.plateOn,
      };
    },
    measurements(s) {
      return {
        jarCO2VolumeML: measurement(s.jar, 'mL', 'remaining_co2_in_jar', 1),
        pouredCO2VolumeML: measurement(s.poured, 'mL', 'cumulative_poured_co2', 1),
        deliveredCO2VolumeML: measurement(s.delivered, 'mL', 'co2_delivered_into_beaker', 1),
        escapedCO2VolumeML: measurement(s.escaped, 'mL', 'co2_lost_during_pouring', 1),
        spilledCO2VolumeML: measurement(s.spilled, 'mL', 'co2_spilled_over_beaker_rim', 1),
        beakerCO2LayerML: measurement(s.layer, 'mL', 'dense_gas_layer_with_diffusion', 1),
        beakerCO2LayerHeightCM: measurement(s.hLayer, 'cm', 'geometry_inverse_volume_to_height', 0.1),
        lowerCandleOutTimeS: measurement(s.out[0] ? s.outT[0] : null, 's', 'lower_candle_extinction_time', 0.1, 'LOWER_CANDLE_NOT_OUT'),
        upperCandleOutTimeS: measurement(s.out[1] ? s.outT[1] : null, 's', 'upper_candle_extinction_time', 0.1, 'UPPER_CANDLE_NOT_OUT'),
        lowerFlameIntensity: measurement(s.flame[0], 'index', 'lower_flame_model', 0.01),
        upperFlameIntensity: measurement(s.flame[1], 'index', 'upper_flame_model', 0.01),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
      };
    },
    warnings() { return ['仅覆盖固定阶梯烧杯、两支蜡烛、既定 CO2 量/流量/倾倒高度；不模拟任意气体成分或真实燃烧通风。']; },
    actions: {
      lightLowerCandle(s) { requireCondition(!s.lit[0], '下层蜡烛已点燃'); s.light(0); },
      lightUpperCandle(s) { requireCondition(!s.lit[1], '上层蜡烛已点燃'); s.light(1); },
      removeGlassPlate(s) { requireCondition(s.plateOn, '玻璃片已取下'); s.setPlate(false); },
      pourCO2AlongWall(s) {
        requireCondition(s.jar > 0, '集气瓶中已无 CO2'); s.startPour('wall');
        for (let i = 0; i < 60 * 20 && s.jar > 0.01 && !s.out[1]; i += 1) s.step(1 / 60);
        s.stopPour();
      },
      pourCO2DirectlyAtFlame(s) {
        requireCondition(s.jar > 0, '集气瓶中已无 CO2'); s.startPour('flame');
        for (let i = 0; i < 60 * 10 && s.jar > 0.01; i += 1) s.step(1 / 60);
        s.stopPour();
      },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().reset(true)); },
  },

  'chemistry.macro.08-co-reduce-oxide': {
    advanceSeconds: 2,
    mapping: { oxide: 'oxide', coFlowMLPerMinute: 'flow', burnerTemperatureC: 'temp', oxideMassG: 'load', tailGasTreatment: 'tail' },
    state(s) {
      return {
        t: round(s.t, 3), phase: s.phase, step: procedureStep(s), params: params(s, this.mapping),
        loaded: s.loaded, leakChecked: s.leakChecked, clampCO: round(s.clampCO, 2), clampTail: round(s.clampTail, 2),
        flowMLPerMinute: round(s.flowMl, 2), airFraction: round(s.airFrac, 4), temperatureC: round(s.T, 2),
        burnerOn: s.burnerOn, burnerPreheat: round(s.burnerPre, 3), lampLit: s.lampLit, lampCapped: s.lampCapped, tailLit: s.tailLit,
        pureCollect: round(s.pureCollect, 3), conversion: round(s.conv, 4), effectiveConversion: round(s.convEff, 4),
        limeTurbidity: round(s.limeTurbid, 4), pureTested: s.pureTested, purityAtTest: round(s.purityAtTest, 4),
        exploded: s.exploded, cracked: s.cracked, magnetTested: s.magnetTested, attracted: s.attracted,
      };
    },
    measurements(s) {
      return {
        oxideRemainingFraction: measurement(s.nOx0 > 0 ? s.nOx / s.nOx0 : null, 'fraction', 'remaining_oxide_mol_fraction', 0.001, 'OXIDE_NOT_LOADED'),
        conversionFraction: measurement(s.conv, 'fraction', 'oxygen_removal_reaction_extent', 0.001),
        effectiveConversionFraction: measurement(s.convEff, 'fraction', 'conversion_after_reoxidation', 0.001),
        reoxidationFraction: measurement(s.reox, 'fraction', 'hot_product_reoxidation_on_cooling', 0.001),
        temperatureC: measurement(s.T, 'degC', 'hard_glass_tube_heat_balance', 0.1),
        coFlowMLPerMinute: measurement(s.flowMl, 'mL/min', 'clamp_opening_times_configured_flow', 1),
        airFraction: measurement(s.airFrac, 'fraction', 'co_purge_dead_volume_model', 0.001),
        co2ProducedML: measurement(s.co2Ml(), 'mL', 'stoichiometric_co2_output', 0.1),
        coConsumedML: measurement(s.coInMl(), 'mL', 'cumulative_co_supplied', 0.1),
        limewaterTurbidity: measurement(s.limeTurbid, 'fraction', 'caco3_and_excess_co2_clearing', 0.01),
        tailGasBurnning: measurement(Boolean(s.tailLit), 'boolean', 'tail_flame_state', 1),
        gasPurityAtTest: measurement(s.pureTested ? s.purityAtTest * 100 : null, '%', '1-airFraction_at_purity_test', 0.1, 'PURITY_TEST_NOT_PERFORMED'),
        ventedCOML: measurement(s.vented * 24000, 'mL', 'unburned_or_uncollected_co', 1),
        balloonVolumeL: measurement(s.balloonVol, 'L', 'tail_gas_balloon_balance', 0.01),
        magnetAttracted: measurement(s.magnetTested ? Boolean(s.attracted) : null, 'boolean', 'cold_fe_product_magnet_test', 1, 'MAGNET_TEST_NOT_PERFORMED'),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
        procedureStep: measurement(procedureStep(s), 'step', 'guided_mode_step_index', 1),
      };
    },
    warnings(s) {
      return ['CO 有毒且实验有爆炸、倒吸风险；此处仅为客户端仿真，不构成真实操作指导。', ...(s.exploded || s.cracked ? ['模型已标记装置损坏，后续反应停止；请重置。'] : [])];
    },
    actions: {
      loadOxide(s) { requireCondition(!s.loaded, '氧化物已经装入'); s.load(); },
      checkAirTightness(s) { requireCondition(s.loaded, '请先装入氧化物'); s.setGrip(1); for (let i = 0; i < 120; i += 1) s.step(1 / 60); s.releaseGrip(); for (let i = 0; i < 300 && !s.leakChecked; i += 1) s.step(1 / 60); requireCondition(s.leakChecked, '气密性检验未完成'); },
      openCOClamp(s) { s.setClampCO(1); },
      closeCOClamp(s) { s.setClampCO(0); },
      openTailClamp(s) { s.setClampTail(1); },
      closeTailClamp(s) { s.setClampTail(0); },
      collectPureGasSample(s) {
        requireCondition(s.flowMl > 0, '请先打开 CO 夹和尾气夹并保持气流');
        for (let i = 0; i < 180 && s.pureCollect < 0.85; i += 1) { s.collectPure(1 / 60); s.step(1 / 60); }
        requireCondition(s.pureCollect >= 0.85, '验纯试样尚未收集完成');
      },
      testCollectedGasPurity(s) { requireCondition(s.pureCollect >= 0.85, '验纯试样尚未收集完成'); s.ignitePure(); },
      lightTailGasLamp(s) { requireCondition(!s.lampCapped, '酒精灯当前被灯帽盖住'); s.lightLamp(); },
      capTailGasLamp(s) { s.capLamp(); },
      startBurner(s) { s.igniteBurner(); for (let i = 0; i < 180 && !s.burnerOn; i += 1) s.step(1 / 60); requireCondition(s.burnerOn, '喷灯未能点燃'); },
      stopBurner(s) { s.stopBurner(); },
      testProductWithMagnet(s) {
        requireCondition(s.T < 200, '玻璃管仍高于 200 ℃；请在持续通 CO 时冷却后再用磁铁，以免高温退磁');
        s.setMagnetNear(true);
        for (let i = 0; i < 120 && !s.magnetTested; i += 1) s.step(1 / 60);
        s.setMagnetNear(false);
        requireCondition(s.magnetTested, '磁铁检验尚未完成');
      },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().reset(true)); },
  },

  'chemistry.macro.09-combustion-conditions': {
    advanceSeconds: 2,
    mapping: { hotWaterTemperatureC: 'hotT', oxygenRateMLPerSecond: 'o2Rate', gas: 'gas', redPhosphorusControl: 'redOn' },
    locks: { hotWaterTemperatureC: { when: (s) => s.water > 0.02, code: 'PARAMETER_LOCKED_AFTER_WATER_POUR', message: '热水注入后温度锁定；请重置。' }, redPhosphorusControl: { when: (s) => s.redPlaced, code: 'PARAMETER_LOCKED_AFTER_PLACEMENT', message: '红磷对照放置后锁定；请重置。' }, gas: { when: (s) => s.uw.burned, code: 'PARAMETER_LOCKED_AFTER_UNDERWATER_PHOSPHORUS_BURN', message: '水中白磷燃烧后气体种类锁定；请重置。' } },
    state(s) {
      return {
        t: round(s.t, 3), params: params(s, this.mapping), waterFraction: round(s.water, 3), waterTemperatureC: round(s.Tw, 2),
        copperTemperatureC: round(s.Ts, 2), sheetOn: s.sheetOn, whitePlaced: s.whitePlaced, redPlaced: s.redPlaced,
        underwaterPlaced: s.underPlaced, gasOn: s.gasOn, copperWhiteBurning: s.cw.burning,
        underwaterWhiteBurning: s.uw.burning, copperWhiteBurned: s.cw.burned, underwaterWhiteBurned: s.uw.burned,
        p2o5GeneratedMmol: round(s.p2o5, 4), done: s.done,
      };
    },
    measurements(s) {
      return {
        waterTemperatureC: measurement(s.water > 0.001 ? s.Tw : null, 'degC', 'hot_water_cooling_model', 0.1, 'HOT_WATER_NOT_POURED'),
        copperTemperatureC: measurement(s.Ts, 'degC', 'copper_sheet_heat_transfer', 0.1),
        waterFraction: measurement(s.water, 'fraction', 'hot_water_pour_progress', 0.01),
        oxygenDeliveredMmol: measurement(s.nO2, 'mmol', 'cumulative_gas_supply', 0.001),
        p2o5GeneratedMmol: measurement(s.p2o5, 'mmol', 'phosphorus_oxidation_stoichiometry', 0.001),
        copperWhitePhosphorusRemainingMmol: measurement(s.cw.n, 'mmol', 'copper_sheet_phosphorus_left', 0.001),
        underwaterWhitePhosphorusRemainingMmol: measurement(s.uw.n, 'mmol', 'underwater_phosphorus_left', 0.001),
        copperWhiteBurnning: measurement(Boolean(s.cw.burning), 'boolean', 'ignition_temperature_and_oxygen_condition', 1),
        underwaterWhiteBurnning: measurement(Boolean(s.uw.burning), 'boolean', 'temperature_plus_oxygen_supply', 1),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
      };
    },
    warnings() { return ['白磷有剧毒且易燃；页面仅用于安全的仿真探究。红磷着火点按页面模型处理，不支持真实危险操作。']; },
    actions: {
      pourHotWater(s) { requireCondition(s.water < 0.999, '热水已注满'); combustionSim().setWater(s, 1); },
      placeCopperSheet(s) { combustionSim().setSheet(s, true); },
      removeCopperSheet(s) { combustionSim().setSheet(s, false); },
      placeWhitePhosphorusOnCopper(s) { requireCondition(!s.whitePlaced, '铜片白磷已放置'); combustionSim().placeWhite(s); },
      placeRedPhosphorusOnCopper(s) { requireCondition(s.P.redOn === 'yes', '当前配置为不放红磷对照'); requireCondition(!s.redPlaced, '红磷已放置'); combustionSim().placeRed(s); },
      placeWhitePhosphorusUnderWater(s) { requireCondition(s.water > 0.5, '请先向烧杯注入热水'); requireCondition(!s.underPlaced, '水中白磷已放置'); combustionSim().placeUnder(s); },
      startOxygenFlow(s) { requireCondition(!s.sheetOn, '铜片盖着时导管无法插入水中'); combustionSim().setGas(s, true); },
      stopOxygenFlow(s) { combustionSim().setGas(s, false); },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().app.resetAll(true)); },
  },

  'chemistry.macro.10-metal-activity': {
    advanceSeconds: 2,
    mapping: { acidConcentration: 'cAcid', saltConcentration: 'cSalt', temperatureC: 'temp', plateWidth: 'plateW' },
    state(s) {
      return {
        t: round(s.t, 3), params: params(s, this.mapping), anyReacting: s.anyReaction(),
        tubes: s.tubes.map((t) => ({ volumeL: round(t.vol, 5), solution: t.mainSol(), h2ML: round(t.vH2, 3), depositMol: round(t.depMol, 6), plates: t.plates.map((p) => p.id) })),
        plates: s.plates.map((p) => ({ id: p.id, element: p.el, tube: p.tube, polish: round(p.polish, 2), dissolvedMol: round(p.dissolved, 7), reacting: p.reacting })),
      };
    },
    measurements(s) {
      return {
        totalHydrogenML: measurement(s.tubes.reduce((v, t) => v + t.vH2, 0), 'mL', 'sum_tube_h2_at_22400_mL/mol', 0.01),
        totalHydrogenMmol: measurement(s.tubes.reduce((v, t) => v + t.nH2, 0) * 1000, 'mmol', 'sum_reaction_extent', 0.001),
        totalDepositMmol: measurement(s.tubes.reduce((v, t) => v + t.depMol, 0) * 1000, 'mmol', 'sum_displacement_deposit', 0.001),
        reactingPlateCount: measurement(s.plates.filter((p) => p.reacting).length, 'count', 'plates_with_positive_rate', 1),
        polishedPlateCount: measurement(s.plates.filter((p) => p.polish >= 0.95).length, 'count', 'polish_fraction_at_least_0.95', 1),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
        ...Object.fromEntries(s.tubes.flatMap((t, i) => [
          [`tube${i + 1}VolumeML`, measurement(t.vol * 1000, 'mL', `tube_${i + 1}_solution_volume`, 0.01)],
          [`tube${i + 1}HydrogenML`, measurement(t.vH2, 'mL', `tube_${i + 1}_hydrogen_volume`, 0.01)],
          [`tube${i + 1}DepositMmol`, measurement(t.depMol * 1000, 'mmol', `tube_${i + 1}_deposit`, 0.001)],
        ])),
      };
    },
    warnings() { return ['六支试管可分别盛盐酸、CuSO4、AgNO3、ZnSO4；动作固定到具体金属/溶液组合，不支持任意金属活动性表或浓度之外的药品。']; },
    actions: {
      polishZinc(s) { polishMetalPlate(s, 0); },
      polishIron1(s) { polishMetalPlate(s, 1); },
      polishIron2(s) { polishMetalPlate(s, 2); },
      polishCopper1(s) { polishMetalPlate(s, 3); },
      polishCopper2(s) { polishMetalPlate(s, 4); },
      polishSilver(s) { polishMetalPlate(s, 5); },
      addHclToTube1(s) { addMetalSolution(s, 0, 'hcl'); },
      addCuso4ToTube2(s) { addMetalSolution(s, 1, 'cuso4'); },
      addAgno3ToTube3(s) { addMetalSolution(s, 2, 'agno3'); },
      addZnso4ToTube4(s) { addMetalSolution(s, 3, 'znso4'); },
      zincIntoHcl(s) { putMetalPlate(s, 0, 0); },
      ironIntoHcl(s) { putMetalPlate(s, 1, 0); },
      zincIntoCuso4(s) { putMetalPlate(s, 0, 1); },
      ironIntoCuso4(s) { putMetalPlate(s, 2, 1); },
      ironIntoAgno3(s) { putMetalPlate(s, 1, 2); },
      copperIntoAgno3(s) { putMetalPlate(s, 3, 2); },
      copperIntoZnso4(s) { putMetalPlate(s, 4, 3); },
      silverIntoCuso4(s) { putMetalPlate(s, 5, 1); },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => (api().app || window.AF?.app).resetAll(true)); },
  },

  'chemistry.macro.11-iron-rusting': {
    advanceSeconds: 3,
    mapping: { immersionPercent: 'immerse', naclMassPercent: 'cNaCl', temperatureC: 'temp', boiledWater: 'boil', oilLayer: 'oil', desiccant: 'desic', nailCondition: 'nail' },
    state(s) {
      return {
        t: round(s.t, 3), day: round(s.day, 3), params: params(s, this.mapping),
        waiting: s.waiting, done: s.done, stage: s.stage,
        nails: s.nails, water1ML: round(s.w1, 2), water2ML: round(s.w2, 2), oilML: round(s.oilVol, 2),
        desiccantFraction: round(s.cacl2, 2), stoppered: s.stoppered, rustFraction: s.rust.map((x) => round(x, 4)),
        conditionFactors: [0, 1, 2].map((i) => round(s.cond(i), 4)),
      };
    },
    measurements(s) {
      return {
        elapsedDays: measurement(s.day, 'day', 'fixed_7_day_observation_clock', 0.1),
        rustTube1Fraction: measurement(s.rust[0], 'fraction', 'water_air_rust_kinetics', 0.001),
        rustTube2Fraction: measurement(s.rust[1], 'fraction', 'boiled_water_oil_and_dissolved_oxygen', 0.001),
        rustTube3Fraction: measurement(s.rust[2], 'fraction', 'desiccant_and_stopper_condition', 0.001),
        conditionFactor1: measurement(s.cond(0), 'factor', 'tube1_water_air_exposure', 0.001),
        conditionFactor2: measurement(s.cond(1), 'factor', 'tube2_oxygen_and_oil_coverage', 0.001),
        conditionFactor3: measurement(s.cond(2), 'factor', 'tube3_desiccant_and_stopper', 0.001),
        water1ML: measurement(s.w1, 'mL', 'immersion_ratio_and_tube_geometry', 0.1),
        water2ML: measurement(s.w2, 'mL', 'fixed_11_mL_boiled_water', 0.1),
        oilLayerML: measurement(s.oilVol, 'mL', 'oil_layer_volume', 0.1),
        desiccantFraction: measurement(s.cacl2, 'fraction', 'cacl2_amount', 0.01),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
      };
    },
    warnings() { return ['一周锈蚀被压缩为页面固定的 38 秒静置模型；未开始静置时天数不增加，锈蚀量保持为 0。']; },
    actions: {
      putNailInTube1(s) { requireCondition(!s.nails[0], '①号试管已有铁钉'); s.putNail(0); },
      putNailInTube2(s) { requireCondition(!s.nails[1], '②号试管已有铁钉'); s.putNail(1); },
      putNailInTube3(s) { requireCondition(!s.nails[2], '③号试管已有铁钉'); s.putNail(2); },
      addWaterToTube1(s) { s.setW1(1); },
      addBoiledWaterToTube2(s) { s.setW2(1); },
      addOilToTube2(s) { requireCondition(s.w2 > 0.5, '请先向②号试管加水'); s.addOil(); },
      addDesiccantToTube3(s) { s.setCaCl2(1); },
      stopperTube3(s) { s.putStopper(); },
      startOneWeekObservation(s) { requireCondition(!s.waiting, '已经进入静置观察'); s.startWait(); },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().reset()); },
  },

  'chemistry.macro.12-solution-mass-fraction': {
    advanceSeconds: 2,
    mapping: { targetMassPercent: 'wTarget', solutionMassG: 'mSol', readingView: 'eye', weightCondition: 'rust', weightPlacement: 'side' },
    locks: {
      targetMassPercent: { when: (s) => s.weighed, code: 'PARAMETER_LOCKED_AFTER_WEIGHING', message: 'NaCl 称量后目标质量分数锁定；请重置。' },
      solutionMassG: { when: (s) => s.weighed, code: 'PARAMETER_LOCKED_AFTER_WEIGHING', message: 'NaCl 称量后溶液总质量锁定；请重置。' },
      weightCondition: { when: (s) => s.weighed, code: 'PARAMETER_LOCKED_AFTER_WEIGHING', message: '砝码状态在称量后锁定；请重置。' },
      weightPlacement: { when: (s) => s.weighed, code: 'PARAMETER_LOCKED_AFTER_WEIGHING', message: '物码位置在称量后锁定；请重置。' },
      readingView: { when: (s) => s.measured, code: 'PARAMETER_LOCKED_AFTER_VOLUME_READING', message: '量取读数后视线方式锁定；请重置。' },
    },
    state(s) {
      return {
        t: round(s.t, 3), params: params(s, this.mapping), targetNaClG: round(s.targetNaCl(), 3), targetWaterG: round(s.targetWater(), 3),
        leveled: s.leveled, weightsOn: s.weightsOn, rider: round(s.rider, 3), solidOnBalanceG: round(s.solid, 3),
        weighed: s.weighed, readNaClG: round(s.readNaCl, 3), cylinderReadML: round(s.cylRead, 3), measured: s.measured,
        beakerSolidG: round(s.beakerSolid, 3), beakerWaterG: round(s.beakerWater, 3), dissolvedFraction: round(s.dissolve, 3),
        actualMassPercent: round(s.wActual(), 4), done: s.done,
      };
    },
    measurements(s) {
      return {
        targetNaClG: measurement(s.targetNaCl(), 'g', 'solutionMass*targetPercent/100', 0.1),
        targetWaterG: measurement(s.targetWater(), 'g', 'solutionMass-targetNaCl', 0.1),
        weighedNaClG: measurement(s.weighed ? s.readNaCl : null, 'g', 'balance_reading_at_successful_weighing', 0.1, 'NACL_NOT_WEIGHED'),
        cylinderReadingML: measurement(s.cylRead, 'mL', 'meniscus_reading_before_pour', 0.1),
        actualWaterVolumeML: measurement(s.measured || s.cylRead > 0 ? s.cylActual() : null, 'mL', 'reading_with_eye_bias', 0.1, 'WATER_NOT_MEASURED'),
        beakerNaClG: measurement(s.beakerSolid, 'g', 'transferred_solid_mass', 0.1),
        beakerWaterG: measurement(s.beakerWater, 'g', 'transferred_water_mass_with_reading_bias', 0.1),
        actualMassPercent: measurement(s.beakerSolid + s.beakerWater > 0.01 ? s.wActual() : null, '%', '100*beakerNaCl/(NaCl+water)', 0.01, 'SOLUTION_NOT_PREPARED'),
        dissolutionFraction: measurement(s.dissolve, 'fraction', 'fixed_stirring_progress', 0.01),
        balanceDifferenceG: measurement(s.delta(), 'g', 'solid-plus-trim-minus-weights-and-rider', 0.01),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
      };
    },
    warnings() { return ['称量、量取、转移和溶解均为页面模型；仰视/俯视、生锈砝码和物码放反会按既定系数影响结果。']; },
    actions: {
      levelBalance(s) { s.setTrim(0.5); requireCondition(s.commitTrim(), '平衡螺母未回到中央容差'); },
      placeWeights(s) { requireCondition(!s.weightsOn, '砝码已经放置'); s.placeWeights(); },
      setPlannedRider(s) { s.setRider(s.plan().r / (window.AF?.G?.riderMax || 5)); },
      confirmRider(s) { requireCondition(s.commitRider(), '游码未对准计划质量或砝码未放置'); },
      scoopSalt(s) { s.scoop(); },
      addSaltSpoonful(s) { requireCondition(s.scooped, '请先用药匙取 NaCl'); s.addScoop(); },
      pourWaterIntoCylinder(s) { for (let i = 0; i < 60 * 8 && s.cylRead < Math.max(0, s.targetWater() - 2); i += 1) s.pourWater(1 / 60); s.stopPour(); },
      addWaterDropsToMark(s) { for (let i = 0; i < 60 * 15 && Math.abs(s.cylRead - s.targetWater()) > 0.01; i += 1) s.addDrops(1 / 60); requireCondition(s.stopDrops(), '未在目标体积容差内，不能确认量取'); },
      transferSaltToBeaker(s) { requireCondition(s.weighed, '请先完成 NaCl 称量'); requireCondition(s.pourSolid(), '没有可转移的 NaCl'); },
      transferWaterToBeaker(s) { requireCondition(s.cylRead > 0.5, '量筒中没有可转移的水'); requireCondition(s.pourCyl(), '水转移失败'); },
      stirToDissolve(s) { for (let i = 0; i < 60 * 6 && s.dissolve < 0.98; i += 1) s.stir(1 / 60); s.stopStir(); },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().app.resetAll(true)); },
  },

  'chemistry.macro.14-acid-base-properties': {
    advanceSeconds: 2,
    mapping: { acidConcentration: 'cAcid', storage: 'open', storageDays: 'tOpen', reagent: 'reagent', temperatureC: 'temp' },
    state(s) {
      return {
        t: round(s.t, 3), params: params(s, this.mapping), naohSample: s.sample(), thermometerTube: s.thermoIn,
        spoonLoaded: s.spoon.loaded, spoonSamplesTaken: s.spoon.taken,
        precipitateCakeMol: round(s.cake, 7), beakerVolumeML: round(s.beaker.vol * 1000, 2),
        tubes: s.tubes.map((t, i) => ({ tube: i + 1, volumeML: round(t.vol * 1000, 3), pH: t.vol > 0 ? round(t.pH(), 2) : null, temperatureC: round(t.T, 2), phenolphthalein: round(t.phenol(), 3), precipitateMol: round(t.ppt(), 7), phenomenon: s.phenomenon(i), color: s.colorText(i) })),
      };
    },
    measurements(s) {
      return {
        naohSampleDeliquescence: measurement(s.sample().wet, 'fraction', 'open_naoh_water_uptake_model', 0.01),
        naohSampleDeterioration: measurement(s.sample().frac, 'fraction', 'naoh_to_na2co3_carbonation_model', 0.01),
        precipitateCakeMol: measurement(s.cake, 'mol', 'filtered_precipitate_cake', 0.000001),
        filtrateVolumeML: measurement(s.beaker.vol * 1000, 'mL', 'filter_receiver_volume', 0.01),
        filtratePH: measurement(acidBasePH(s.beaker), 'pH', 'filtered_naoh_solution_ion_composition', 0.01, 'NO_FILTRATE'),
        filtrateTemperatureC: measurement(s.beaker.vol > 1e-7 ? s.beaker.T : null, 'degC', 'filtrate_temperature', 0.01, 'NO_FILTRATE'),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
        ...acidBaseTubeMeasurements(s),
      };
    },
    warnings() { return ['覆盖酸与铁锈/锌/石灰石、NaOH 中和与放热、敞口 NaOH 潮解变质、BaCl2/Ca(OH)2/HCl 对照和过滤除杂。']; },
    actions: {
      addHclToRustTube(s) { addAcidBaseSolution(s, 0, 'hcl'); },
      addHclToZincTube(s) { addAcidBaseSolution(s, 1, 'hcl'); },
      addHclToMarbleTube(s) { addAcidBaseSolution(s, 2, 'hcl'); },
      addNaohToNeutralizationTube(s) { addAcidBaseSolution(s, 3, 'naoh'); },
      addPhenolphthaleinToNeutralizationTube(s) { addAcidBaseSolution(s, 3, 'pp'); },
      addHclToNeutralizationTube(s) { addAcidBaseSolution(s, 3, 'hcl'); },
      insertThermometerInNeutralizationTube(s) { s.putThermo(3); },
      addRustyNailToAcid(s) { requireCondition(s.tubes[0].vol > 1e-7, '请先向①号管加盐酸'); s.putSolid('nail', 0); },
      addZincToAcid(s) { requireCondition(s.tubes[1].vol > 1e-7, '请先向②号管加盐酸'); s.putSolid('zinc', 1); },
      addMarbleToAcid(s) { requireCondition(s.tubes[2].vol > 1e-7, '请先向③号管加盐酸'); s.putSolid('marble', 2); },
      addWaterToSampleTube(s) { addAcidBaseSolution(s, 4, 'water'); },
      loadDeterioratedNaohSample(s) { requireCondition(!s.spoon.loaded, '药匙已有样品'); s.loadSpoon(); },
      addSampleToSampleTube(s) { requireCondition(s.spoon.loaded, '请先取样'); requireCondition(s.tubes[4].vol > 1e-7, '请先向⑤号管加水'); s.dropSpoon(4); },
      addDeteriorationReagent(s) { addAcidBaseSolution(s, 4, s.P.reagent); },
      addPhenolphthaleinToSampleTube(s) { addAcidBaseSolution(s, 4, 'pp'); },
      settleSamplePrecipitate(s) { for (let i = 0; i < 60 * 5; i += 1) s.step(1 / 60); },
      addWaterToPurificationTube(s) { addAcidBaseSolution(s, 5, 'water'); },
      addSampleToPurificationTube(s) { requireCondition(s.spoon.loaded, '请先取样'); requireCondition(s.tubes[5].vol > 1e-7, '请先向⑥号管加水'); s.dropSpoon(5); },
      addLimeToPurificationTube(s) { addAcidBaseSolution(s, 5, 'lime'); },
      filterPurificationTube(s) { requireCondition(s.tubes[5].vol > 1e-7, '⑥号管没有可过滤液体'); for (let i = 0; i < 60 * 10 && s.tubes[5].vol > 1e-7; i += 1) s.filter(5, 0.02); },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => (api().app || window.AF?.app).resetAll(true)); },
  },

  'chemistry.macro.15-carbonate-test': {
    advanceSeconds: 2,
    mapping: { acidConcentration: 'acidConc', temperatureC: 'temp', sample: 'sample', acidKind: 'acidKind', differentiationReagent: 'reagent' },
    locks: {
      sample: { when: (s) => s.S.n1 > 0 || s.S.n5 > 0, code: 'PARAMETER_LOCKED_AFTER_SAMPLE_ADD', message: '加入样品后种类锁定；请重置。' },
      acidKind: { when: (s) => s.S.a1 > 1e-9 || s.S.a5 > 1e-9, code: 'PARAMETER_LOCKED_AFTER_ACID_ADD', message: '加入酸后种类锁定；请重置。' },
      differentiationReagent: { when: (s) => s.S.r3 > 1e-6 || s.S.r4 > 1e-6, code: 'PARAMETER_LOCKED_AFTER_REAGENT_ADD', message: '加入区分试剂后种类锁定；请重置。' },
    },
    state(s) {
      const x = s.S;
      return {
        t: round(s.t, 3), params: params(s, this.mapping), stopper: x.stopper, lamp: x.lamp, cap: x.cap,
        sample1Mol: round(x.s1, 6), acid1VolumeML: round(x.av1, 2), sample5Mol: round(x.s5, 6), acid5VolumeML: round(x.av5, 2),
        tube5TemperatureC: round(x.T5, 2), dew5: round(x.dew5, 3), reagent3ML: round(x.r3, 2), reagent4ML: round(x.r4, 2),
        precipitate3: round(x.p3, 3), precipitate4: round(x.p4, 3), co2aML: round(s.volCO2a(), 2), co2bML: round(s.volCO2b(), 2),
        limewater2Turbidity: round(x.t2, 3), beakerLimeTurbidity: round(x.tb, 3), escapedCO2Mol: round(x.esc, 6),
      };
    },
    measurements(s) {
      const x = s.S;
      return {
        carbonDioxideTube1ML: measurement(s.volCO2a(), 'mL', 'tube1_reaction_co2', 0.1),
        carbonDioxideTube5ML: measurement(s.volCO2b(), 'mL', 'tube5_reaction_and_decomposition_co2', 0.1),
        escapedCO2Mol: measurement(x.esc, 'mol', 'tube1_without_stopper_gas_loss', 0.000001),
        limewater2Turbidity: measurement(x.t2, 'fraction', 'co2_caco3_turbidity', 0.01),
        beakerLimewaterTurbidity: measurement(x.tb, 'fraction', 'heated_tube_co2_limewater', 0.01),
        tube5TemperatureC: measurement(x.T5, 'degC', 'alcohol_lamp_heating_model', 0.1),
        tube5DewFraction: measurement(x.dew5, 'fraction', 'water_condensation_from_bicarbonate_decomposition', 0.01),
        precipitate3Fraction: measurement(x.p3, 'fraction', 'tube3_carbonate_precipitate', 0.01),
        precipitate4Fraction: measurement(x.p4, 'fraction', 'tube4_carbonate_precipitate', 0.01),
        foam1Index: measurement(x.foam1, 'index', 'tube1_reaction_foam', 0.01),
        foam5Index: measurement(x.foam5, 'index', 'tube5_reaction_foam', 0.01),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
        procedureStep: measurement(procedureStep(s), 'step', 'guided_mode_step_index', 1),
      };
    },
    warnings() { return ['覆盖碳酸盐加酸、CO2 石灰水、Na2CO3/NaHCO3 区分试剂和 NaHCO3 加热分解；稀硫酸与 CaCO3 的覆盖效应由模型保留。']; },
    actions: {
      addSampleToTube1(s) { requireCondition(s.S.n1 < 4, '①号管样品已达最大份数'); s.addSample(1); },
      addSampleToHeatingTube5(s) { requireCondition(s.S.n5 < 4, '⑤号管样品已达最大份数'); s.addSample(5); },
      addAcidToTube1(s) { requireCondition(s.S.av1 < 18 - 1e-6, '①号管酸已达上限'); s.addAcid(1, 6); },
      addAcidToHeatingTube5(s) { requireCondition(s.S.av5 < 18 - 1e-6, '⑤号管酸已达上限'); s.addAcid(5, 6); },
      addDifferentiationReagentToTube3(s) { requireCondition(s.S.r3 < 8 - 1e-6, '③号管试剂已达上限'); s.addReagent(3, 8); },
      addDifferentiationReagentToTube4(s) { requireCondition(s.S.r4 < 8 - 1e-6, '④号管试剂已达上限'); s.addReagent(4, 8); },
      stopperTube1(s) { s.setStopper(true); },
      unstopperTube1(s) { s.setStopper(false); },
      lightAlcoholLamp(s) { s.setLamp(true); },
      capAlcoholLamp(s) { s.setCap(true); },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().reset(true)); },
  },

  'chemistry.macro.16-ion-tests': {
    advanceSeconds: 2,
    mapping: { sample: 'sample', acid: 'acid', reagentOrder: 'order', reagentConcentration: 'conc', acidConcentration: 'cAcid' },
    locks: {
      sample: { when: (s) => s.dosed, code: 'PARAMETER_LOCKED_AFTER_REAGENT', message: '加入检验试剂后样品锁定；请重置。' },
      acid: { when: (s) => s.dosed, code: 'PARAMETER_LOCKED_AFTER_REAGENT', message: '加入检验试剂后酸种类锁定；请重置。' },
      reagentOrder: { when: (s) => s.dosed, code: 'PARAMETER_LOCKED_AFTER_REAGENT', message: '加入试剂后顺序锁定；请重置。' },
      reagentConcentration: { when: (s) => s.dosed, code: 'PARAMETER_LOCKED_AFTER_REAGENT', message: '加入试剂后浓度锁定；请重置。' },
      acidConcentration: { when: (s) => s.dosed, code: 'PARAMETER_LOCKED_AFTER_REAGENT', message: '加入试剂后浓度锁定；请重置。' },
    },
    state(s) {
      return {
        t: round(s.t, 3), params: params(s, this.mapping), dosed: s.dosed, mounted: s.mounted,
        descriptions: s.observe(), evaluation: s.evaluate(),
        tubes: s.tubes.map((t, i) => ({ tube: i + 1, volumeML: round(t.vol, 2), gas: round(t.gas, 7), gasKind: t.gasKind, precipitateMmol: round(s.solid(i) * 1000, 3), turbidity: round(s.turbid(i), 3) })),
      };
    },
    measurements(s) {
      return {
        incomingGasMmol: measurement(s.incoming, 'mmol', 'tube3_to_limewater_gas_transfer', 0.000001),
        gasFlowMmolPerSecond: measurement(s.flow, 'mmol/s', 'current_co2_flow_to_limewater', 0.000001),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
        ...ionTubeMeasurements(s),
      };
    },
    warnings() { return ['固定四管：① Cl⁻ 检验，② SO4²⁻ 及干扰，③ CO3²⁻ 产气，④ 石灰水；试剂为 AgNO3、BaCl2、稀盐酸/硝酸/硫酸。']; },
    actions: {
      addSilverNitrateToChlorideTube(s) { ionReagent(s, 0, 'ag'); },
      addNitricAcidToChlorideTube(s) { ionReagent(s, 0, 'hno3'); },
      addHydrochloricAcidToChlorideTube(s) { ionReagent(s, 0, 'hcl'); },
      addSulfuricAcidToChlorideTube(s) { ionReagent(s, 0, 'h2so4'); },
      addBariumChlorideToSulfateTube(s) { ionReagent(s, 1, 'bacl2'); },
      addConfiguredAcidToSulfateTube(s) { ionReagent(s, 1, s.P.acid); },
      addHydrochloricAcidToCarbonateTube(s) { ionReagent(s, 2, 'hcl'); },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().reset()); },
  },

  'chemistry.macro.17-sodium-properties': {
    advanceSeconds: 2,
    mapping: { sodiumMassG: 'mass', initialWaterTemperatureC: 'temp', cuso4Concentration: 'cuso4', indicator: 'indicator' },
    locks: {
      sodiumMassG: { when: (s) => s.na.taken, code: 'PARAMETER_LOCKED_AFTER_SODIUM_TAKEN', message: '钠块取出后质量锁定；请重置。' },
      initialWaterTemperatureC: { when: (s) => s.bk1.on || s.bk2.on, code: 'PARAMETER_LOCKED_AFTER_REACTION_START', message: '钠投入后水温锁定；请重置。' },
      cuso4Concentration: { when: (s) => s.bk2.on, code: 'PARAMETER_LOCKED_AFTER_REACTION_START', message: '投入硫酸铜烧杯后浓度锁定；请重置。' },
    },
    state(s) {
      return {
        t: round(s.t, 3), phase: s.phase, params: params(s, this.mapping), sodiumLeftG: round(s.naLeft(), 4),
        taken: s.na.taken, blotted: s.na.blotted, placed: s.na.placed, cut: s.na.cut, phenolAdded: s.phenol,
        beaker1: sodiumBeakerState(s.bk1), beaker2: sodiumBeakerState(s.bk2),
      };
    },
    measurements(s) {
      return {
        sodiumLeftG: measurement(s.naLeft(), 'g', 'remaining_sodium_in_block_and_beakers', 0.001),
        reactionProgress: measurement(s.progress(), 'fraction', 'consumed_sodium_fraction', 0.001),
        beaker1PH: measurement(s.bk1.on ? s.bk1.pH : null, 'pH', 'naoh_solution_ph', 0.01, 'SODIUM_NOT_ADDED_TO_BEAKER_1'),
        beaker1TemperatureC: measurement(s.bk1.on ? s.bk1.T : null, 'degC', 'sodium_reaction_heat_balance', 0.01, 'SODIUM_NOT_ADDED_TO_BEAKER_1'),
        beaker1HydrogenML: measurement(s.bk1.H2mL, 'mL', 'sodium_water_h2_volume', 0.1),
        beaker1PhenolphthaleinRed: measurement(s.bk1.red, 'index', 'phenolphthalein_color_response', 0.01),
        beaker2PH: measurement(s.bk2.on ? s.bk2.pH : null, 'pH', 'naoh_and_cuso4_reaction_model', 0.01, 'SODIUM_NOT_ADDED_TO_BEAKER_2'),
        beaker2TemperatureC: measurement(s.bk2.on ? s.bk2.T : null, 'degC', 'sodium_reaction_heat_balance', 0.01, 'SODIUM_NOT_ADDED_TO_BEAKER_2'),
        beaker2HydrogenML: measurement(s.bk2.H2mL, 'mL', 'sodium_water_h2_volume', 0.1),
        copperHydroxidePrecipitateG: measurement(s.bk2.precipG, 'g', 'cu(oh)2_precipitate_mass', 0.001),
        remainingCopperIonMol: measurement(s.bk2.cu, 'mol', 'cuso4_left_after_precipitation', 0.000001),
        elapsedSeconds: measurement(s.t, 's', 'model_simulation_clock', 0.1),
        procedureStep: measurement(procedureStep(s), 'step', 'guided_mode_step_index', 1),
      };
    },
    warnings() { return ['钠与水反应剧烈且可能溅出；所有操作仅在客户端模型中提供，绝不代表真实实验安全步骤。']; },
    actions: {
      takeSodiumFromKerosene(s) { requireCondition(s.takeNa(), '钠块已取出'); },
      blotKeroseneWithFilterPaper(s) { requireCondition(s.blot(), '当前不能吸干煤油'); },
      placeSodiumOnGlassPlate(s) { requireCondition(s.placeOnPlate(), '当前不能放到玻璃片'); },
      cutSodium(s) { requireCondition(s.cut(), '需先将钠块放在玻璃片且尚未切割'); },
      pickSodiumPieceA(s) { requireCondition(s.pick('A'), '钠块 A 不可夹取'); },
      pickSodiumPieceB(s) { requireCondition(s.pick('B'), '钠块 B 不可夹取'); },
      dropSodiumIntoWaterBeaker(s) { requireCondition(s.dropInto(1), '需先夹取钠块且①号烧杯未反应'); },
      dropSodiumIntoCuso4Beaker(s) { requireCondition(s.dropInto(2), '需先夹取钠块且②号烧杯未反应'); },
      addPhenolphthaleinToWaterBeaker(s) { requireCondition(s.P.indicator === 'phenol', '参数已设为不加酚酞'); requireCondition(s.addPhenol(), '酚酞已经加入'); },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().reset()); },
  },

  'chemistry.macro.18-na2o2-water': {
    advanceSeconds: 2,
    mapping: { sodiumPeroxideMassG: 'mass', initialWaterTemperatureC: 'temp', indicator: 'indicator', storage: 'sealed' },
    locks: {
      sodiumPeroxideMassG: { when: (s) => s.powder.taken, code: 'PARAMETER_LOCKED_AFTER_POWDER_TAKEN', message: '过氧化钠取出后用量锁定；请重置。' },
      initialWaterTemperatureC: { when: (s) => s.tube.water, code: 'PARAMETER_LOCKED_AFTER_WATER_ADD', message: '加水后温度锁定；请重置。' },
      storage: { when: (s) => s.powder.inTube || s.tube.water, code: 'PARAMETER_LOCKED_AFTER_SAMPLE_USE', message: '样品装入或反应后保存状态锁定；请重置。' },
    },
    state(s) {
      const b = s.tube;
      return {
        t: round(b.t, 3), phase: s.phase, params: params(s, this.mapping), purity: round(s.purity(), 3),
        bottleOpened: s.bottle.opened, bottleClosed: s.bottle.closed, powderTaken: s.powder.taken, powderInTube: s.powder.inTube,
        waterAdded: b.water, waterFillML: round(b.fill * 1000, 2), temperatureC: round(b.T, 2), pH: round(b.pH, 2),
        oxygenGeneratedML: round(s.o2mL(), 2), oxygenFraction: round(s.o2Frac(), 4), splintTested: s.splint.tested,
        splintRelit: s.splint.relit, phenolAdded: s.phenol, redIndex: round(b.red, 3), bleachCapacity: s.canBleach(),
        reactionProgress: round(s.progress(), 4),
      };
    },
    measurements(s) {
      const b = s.tube;
      return {
        sodiumPeroxideLeftG: measurement(s.na2o2Left(), 'g', 'unreacted_na2o2_mass', 0.001),
        reactionProgress: measurement(s.progress(), 'fraction', 'na2o2_consumed_fraction', 0.001),
        oxygenGeneratedML: measurement(s.o2mL(), 'mL', 'cumulative_o2_at_reference_temperature', 0.1),
        oxygenFraction: measurement(s.o2Frac() * 100, '%', 'tube_headspace_o2_fraction', 0.1),
        peroxideEquivalentMol: measurement(b.ox, 'mol', 'h2o2_intermediate_amount', 0.000001),
        bleachingCapacityFraction: measurement(s.oxLeft(), 'fraction', 'remaining_h2o2_bleaching_equivalent', 0.001),
        temperatureC: measurement(b.water ? b.T : null, 'degC', 'exothermic_reaction_heat_balance', 0.1, 'WATER_NOT_ADDED'),
        pH: measurement(b.water && b.h2o > 0 ? b.pH : null, 'pH', 'naoh_concentration_and_water_autoionization', 0.01, 'WATER_NOT_ADDED'),
        phenolphthaleinRedIndex: measurement(s.phenol ? b.red : null, 'index', 'red_color_then_bleaching', 0.01, 'PHENOLPHTHALEIN_NOT_ADDED'),
        splintRelit: measurement(s.splint.tested ? Boolean(s.splint.relit) : null, 'boolean', 'glowing_splint_relight_test', 1, 'SPLINT_NOT_TESTED'),
        waterVolumeML: measurement(s.liquidL() * 1000, 'mL', 'water_fill_plus_reaction_volume_terms', 0.01),
        elapsedSeconds: measurement(b.t, 's', 'model_simulation_clock', 0.1),
        procedureStep: measurement(procedureStep(s), 'step', 'guided_mode_step_index', 1),
      };
    },
    warnings() { return ['Na2O2 具有强氧化性且反应放热；仅提供客户端仿真，不能作为真实实验操作或许可。']; },
    actions: {
      openReagentBottle(s) { requireCondition(s.openBottle(), '试剂瓶已经打开'); },
      takeSodiumPeroxidePowder(s) { requireCondition(s.takePowder(), '需先打开试剂瓶且尚未取粉'); },
      addPowderToTube(s) { requireCondition(s.addPowder(), '需先取粉且试管中尚无粉末'); },
      addWaterToTube(s) { requireCondition(s.addWater(), '需先加入粉末且尚未加水'); },
      testOxygenWithGlowingSplint(s) { requireCondition(s.testSplint(), '需先加水且尚未进行木条检验'); },
      addPhenolphthalein(s) { requireCondition(s.addPhenol(), '需先加水、尚未加酚酞且参数允许'); },
      closeReagentBottle(s) { requireCondition(s.closeBottle(), '需先打开且尚未盖回瓶塞'); },
    },
    reset() { resetPreservingParams(sim(), this.mapping, () => api().reset()); },
  },
};

function addAcidBaseSolution(s, tubeIndex, sol) {
  const tube = s.tubes[tubeIndex];
  requireCondition(tube && tube.vol < 0.0259, '试管已满或不存在');
  requireCondition(s.pour(tubeIndex, sol), `${sol} 加入失败`);
}

function ionReagent(s, tubeIndex, reagent) {
  requireCondition(s.tubes[tubeIndex], '离子检验试管不存在');
  const before = s.doses[`${reagent}@${tubeIndex}`] || 0;
  requireCondition(before < 5, '该试剂对该试管的加入次数已达上限');
  requireCondition(s.addReagent(tubeIndex, reagent) > 0, '试剂加入失败');
}

function sodiumBeakerState(b) {
  return {
    on: b.on, done: b.done, sodiumLeftMol: round(b.n, 7), pH: round(b.pH, 2), temperatureC: round(b.T, 2),
    hydrogenML: round(b.H2mL, 2), red: round(b.red, 3), precipitateG: round(b.precipG, 4), copperRemainingMol: round(b.cu, 6),
  };
}

async function mount() {
  const script = Array.from(document.scripts).find((item) => (
    item.src && item.src.includes('/assets/lab-bridge/chem-macro.js')
  ));
  const experimentId = script?.dataset.chemExperiment;
  const config = configs[experimentId];
  if (!config) throw new Error(`未知化学宏实验适配器：${experimentId || '(missing data-chem-experiment)'}`);

  const getState = () => config.state(sim());
  const getMeasurements = () => config.measurements(sim());
  const actionHandlers = {
    reset() {
      config.reset();
      return getState();
    },
    advanceTime() {
      const owner = api();
      if (typeof owner.advance !== 'function') fail('ACTION_UNAVAILABLE', '页面未开放固定步进行进');
      owner.advance(config.advanceSeconds);
      syncParams();
      return getState();
    },
  };
  for (const [name, handler] of Object.entries(config.actions || {})) {
    actionHandlers[name] = () => {
      const current = sim();
      handler(current);
      return getState();
    };
  }

  await mountCapabilityRuntime({
    experimentId,
    validateParams(rawParams) {
      const current = sim();
      if (config.routeSwitchResets && rawParams.route && rawParams.route !== current.route) {
        return { ok: true, value: rawParams };
      }
      return checkLocks(current, config.mapping, rawParams, config.locks);
    },
    applyParams(rawParams) {
      applyMappedParams(sim(), rawParams, config.mapping);
    },
    run() {
      const current = sim();
      const state = config.state(current);
      return {
        result: {
          adapterVersion: ADAPTER_VERSION,
          model: experimentId,
          state,
        },
        measurements: config.measurements(current),
        warnings: config.warnings(current),
      };
    },
    getMeasurements() {
      const current = sim();
      return {
        values: config.measurements(current),
        warnings: config.warnings(current),
        revision: window.__vepLabRuntime?.revision,
      };
    },
    actions: actionHandlers,
  });
}

await mount();
