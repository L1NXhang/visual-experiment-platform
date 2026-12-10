import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';

const ID = 'physics.student-34-gravity-mass';
const api = () => window.__vepGravity;
const FIELDS = ['mode', 'hookCount', 'gravityAcceleration', 'zeroOffset', 'tilt',
  'viewError', 'frictionError', 'massError', 'speed'];

function measurements(s) {
  return {
    mass: measured(s.mass, 'kg', 'hook_count_times_0_05kg_with_optional_mass_error', 0.001),
    trueGravity: measured(s.trueGravity, 'N', 'm_times_g', 0.01),
    indicatedForce: measured(s.indicatedForce, 'N', 'spring_scale_zero_tilt_friction_view_model', 0.01),
    indicatedRatio: measured(s.ratio, 'N/kg', 'indicated_force_divided_by_actual_mass', 0.01,
      s.mass === 0 ? 'NO_HOOK_MASS' : null),
    trueRatio: measured(s.trueRatio, 'N/kg', 'gravitational_field_strength', 0.01,
      s.mass === 0 ? 'NO_HOOK_MASS' : null),
    zeroOffset: measured(s.zeroOffset, 'N', 'pointer_zero_error', 0.01),
    tilt: measured(s.tilt, 'degree', 'dynamometer_tilt', 1),
    recordCount: measured(s.recordCount, 'count', 'mass_gravity_rows', 1),
    zeroed: measured(s.zeroed ? 1 : 0, 'boolean', 'abs_zero_offset_below_0_03N', 1),
    step: measured(s.step, 'step', 'guided_procedure_step', 1),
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
      warnings: ['trueGravity 是 m g 理论真值，indicatedForce 才是含零点、倾斜、摩擦和视差的测力计读数；质量误差选项会改变实际质量。'],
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
    add_weight: () => api().add_weight(),
    remove_weight: () => api().remove_weight(),
    zero: () => api().zero(),
    record: () => api().record(),
    clear_records: () => api().clear_records(),
  },
});
