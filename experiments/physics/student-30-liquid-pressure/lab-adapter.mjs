import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';

const ID = 'physics.student-30-liquid-pressure';
const api = () => window.__vepPressure;
const FIELDS = ['depth', 'orientation', 'liquid', 'leak', 'initialLevelDifference', 'speed'];

function measurements(s) {
  return {
    depth: measured(s.depth, 'm', 'probe_depth_positive_below_surface', 0.0005),
    liquidDensity: measured(s.density, 'kg/m^3', 'liquid_density_lookup', 1),
    gaugePressure: measured(s.gaugePressure, 'Pa', 'rho_liquid_g_max_h_0', 1),
    membranePressure: measured(s.totalMembranePressure, 'Pa', 'liquid_gauge_plus_external_test_pressure', 1),
    equilibriumHeightDifference: measured(s.equilibriumHeightDifference, 'm', 'p_total_divided_by_rho_U_g_with_leak_factor', 0.0001),
    currentHeightDifference: measured(s.measuredHeightDifference, 'm', 'current_manometer_level_difference', 0.0001),
    stable: measured(s.stable ? 1 : 0, 'boolean', 'manometer_dynamics_settled', 1),
    submerged: measured(s.submerged ? 1 : 0, 'boolean', 'depth_greater_than_zero', 1),
    recordCount: measured(s.recordCount, 'count', 'pressure_rows', 1),
    guideTime: measured(s.guideTime, 's', 'guided_timeline', 0.1),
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
  applyParams(params) {
    const state = api().setParams(params);
    verify(params, state);
  },
  async run({ params }) {
    const state = api().getState();
    return {
      result: { params, state, records: state.records },
      measurements: measurements(state),
      warnings: ['液体压强只计正的浸没深度；压强计动力学、漏气系数和读数估读均为页面简化模型。'],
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
    settle: () => api().settle(),
    record: () => api().record(),
    clear_records: () => api().clear_records(),
    fix_apparatus: () => api().fix_apparatus(),
    press_membrane: () => api().press_membrane(),
    release_membrane: () => api().release_membrane(),
  },
});
