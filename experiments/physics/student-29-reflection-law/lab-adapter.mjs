import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';

const ID = 'physics.student-29-reflection-law';
const api = () => window.__vepReflection;
const FIELDS = ['incidentAngle', 'foldAngle', 'foldDirection', 'boardTilt', 'incidentSide', 'laser', 'laserColor', 'room', 'speed'];

function measurements(s) {
  return {
    incidentAngle: measured(s.incidentAngle, 'degree', 'selected_incident_angle', 0.1),
    reflectionAngle: measured(s.reflectedAngle, 'degree', 'law_of_reflection_model', 0.1),
    foldAngle: measured(s.foldAngle, 'degree', 'right_board_fold', 1),
    boardTilt: measured(s.boardTilt, 'degree', 'board_to_mirror_angle', 1),
    guideTime: measured(s.guideTime, 's', 'guided_timeline', 0.1),
    recordCount: measured(s.recordCount, 'count', 'marked_light_paths', 1),
    averageAbsDifference: measured(s.averageAbsDifference, 'degree', 'mean_abs_measured_r_minus_i', 0.01,
      s.recordCount === 0 ? 'NO_RECORDS' : null),
    reflectedTraceVisible: measured(s.reflectedTraceVisible ? 1 : 0, 'boolean', 'current_right_board_trace', 1),
    laserOn: measured(s.laser ? 1 : 0, 'boolean', 'laser_state', 1),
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
      warnings: ['反射角由理想反射模型直接给出；记录中的 iMeas/rMeas 含页面虚拟量角器误差，不代表真实光学实验。'],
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
    record: () => api().record(),
    clear_records: () => api().clear_records(),
    toggle_protractor: () => api().toggle_protractor(),
  },
});
