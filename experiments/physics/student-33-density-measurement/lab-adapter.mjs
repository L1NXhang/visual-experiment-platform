import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';

const ID = 'physics.student-33-density-measurement';
const api = () => window.__vepDensity;
const FIELDS = ['mode', 'scenario', 'liquid', 'waxPlan', 'sightHeight', 'speed'];
const INCOMPLETE = 'INCOMPLETE_OR_INVALID_MASS_VOLUME_DATA';
const NO_RECORD = 'NO_COMPLETED_DENSITY_RECORD';

function measurements(s) {
  return {
    balanceReading: measured(s.balanceReading, 'kg', 'weights_plus_rider', 0.0005),
    leftMass: measured(s.leftMass, 'kg', 'object_or_beaker_model_mass', 0.0005),
    balanceAngle: measured(s.balanceAngle, 'degree', 'balance_beam_angle', 0.1),
    balanceBalanced: measured(s.balanceBalanced ? 1 : 0, 'boolean', 'beam_settled_near_center', 1),
    cylinderVolume: measured(s.cylinderVolume, 'm^3', 'actual_liquid_and_submerged_object_volume', 0.0000001),
    cylinderReading: measured(s.cylinderReading, 'm^3', 'virtual_meniscus_reading_with_sight_parallax', 0.0000001),
    recordedMass: measured(s.recordedMass, 'kg', 'current_completed_difference_or_object_mass', 0.000001,
      s.recordedMass == null ? INCOMPLETE : null),
    recordedVolume: measured(s.recordedVolume, 'm^3', 'current_completed_volume_difference', 0.0000001,
      s.recordedVolume == null ? INCOMPLETE : null),
    currentDensity: measured(s.currentDensity, 'kg/m^3', 'recorded_mass_divided_by_recorded_volume', 1,
      s.currentDensity == null ? INCOMPLETE : null),
    trueDensity: measured(s.trueDensity, 'kg/m^3', 'page_material_reference_density', 1),
    relativeErrorPercent: measured(s.relativeErrorPercent, 'percent', 'measured_minus_true_over_true_times_100', 0.1,
      s.relativeErrorPercent == null ? INCOMPLETE : null),
    lastRecordDensity: measured(s.lastRecordDensity, 'kg/m^3', 'last_completed_table_row', 1,
      s.lastRecordDensity == null ? NO_RECORD : null),
    recordCount: measured(s.recordCount, 'count', 'completed_table_rows', 1),
    step: measured(s.step, 'step', 'zero_based_procedure_index', 1),
    stoneSubmerged: measured(s.stoneSubmerged, 'fraction', 'stone_submerged_fraction', 0.01),
    waxSubmerged: measured(s.waxSubmerged, 'fraction', 'wax_submerged_fraction', 0.01),
  };
}

function verify(params, state) {
  for (const key of FIELDS) {
    if (state[key] !== params[key]) {
      const error = new Error(`${key} 应用后回读不一致：期望 ${params[key]}，实际 ${state[key]}`);
      error.code = 'PARAM_APPLY_FAILED';
      throw error;
    }
  }
}

await mountCapabilityRuntime({
  experimentId: ID,
  validateParams(params) {
    if (params.mode === 'error' && params.scenario === 'none') {
      return { ok: false, errors: [{ field: 'scenario', code: 'SCENARIO_REQUIRED', message: '误差模式必须指定 A/B/C/D/E' }] };
    }
    if (params.mode !== 'error' && params.scenario !== 'none') {
      return { ok: false, errors: [{ field: 'scenario', code: 'SCENARIO_ONLY_FOR_ERROR_MODE', message: '非误差模式 scenario 必须为 none' }] };
    }
    return { ok: true, value: params };
  },
  applyParams(params) {
    const state = api().setParams(params);
    verify(params, state);
  },
  async run({ params }) {
    const state = api().getState();
    return {
      result: { params, state, records: state.records },
      measurements: measurements(state),
      warnings: ['密度来自已记录的天平/量筒读数；未完成差减或排水体积时为 null。run_procedure/complete_step 是受控自动操作，不应描述为学生真实手动测量。'],
    };
  },
  getMeasurements() {
    return { values: measurements(api().getState()), revision: window.__vepLabRuntime.revision };
  },
  actions: {
    reset: () => api().reset(),
    pause: () => api().pause(),
    resume: () => api().resume(),
    step: () => api().step(),
    previous_step: () => api().previous_step(),
    complete_step: () => api().complete_step(),
    run_procedure: () => api().run_procedure(),
  },
});
