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
  const value = typeof owner.sim === 'function' ? owner.sim() : owner.sim;
  if (!value || !value.P) fail(ERROR_CODES.NOT_READY, '化学实验仿真状态尚未就绪');
  return value;
}

function round(value, digits = 4) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Number(value.toFixed(digits))
    : null;
}

function measurement(value, unit, method, precision, reason = null) {
  const finite = typeof value === 'number' && Number.isFinite(value);
  return measured(
    finite ? value : null,
    unit,
    method,
    precision,
    finite ? null : (reason || 'VALUE_UNAVAILABLE'),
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
  const app = owner.app;
  if (!app || typeof app.act !== 'function') fail('ACTION_UNAVAILABLE', '页面未开放实验动作');
  if (app.busy) fail('ACTION_BUSY', '上一个实验操作尚未完成，请先推进仿真时间');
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
        actChem13('phpaper');
      },
      testWithLitmus(s) {
        if (s.V() < 0.5) fail('ACTION_PRECONDITION_FAILED', '烧杯中尚无溶液，无法蘸取');
        actChem13('litmus');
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
};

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
