import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';

const ID = 'physics.student-31-plane-mirror';
const api = () => window.__vepMirror;
const FIELDS = ['mode', 'mirror', 'thickness', 'tilt', 'candleBScale', 'environment', 'paper', 'lit',
  'objectX', 'objectDistance', 'candleBX', 'candleBDistance', 'screen', 'flowSpeed'];

function measurements(s) {
  return {
    objectDistance: measured(s.measuredObjectDistance, 'm', 'perpendicular_distance_to_front_reflecting_surface', 0.0001),
    candleBDistance: measured(s.measuredCandleBDistance, 'm', 'B_perpendicular_distance_to_front_surface', 0.0001),
    imageDeviation: measured(s.imageDeviation, 'm', '3D_distance_from_B_to_front_surface_image', 0.0001),
    alignmentLevel: measured(s.alignmentLevel, 'level', '2_exact_1_close_0_not_aligned', 1),
    objectImageLineAngle: measured(s.objectImageAngle, 'degree', 'object_image_line_to_mirror_projected_angle', 0.1),
    imageX: measured(s.imageX, 'm', 'front_surface_reflection_x', 0.0001),
    imageY: measured(s.imageY, 'm', 'front_surface_reflection_y', 0.0001),
    imageZ: measured(s.imageZ, 'm', 'front_surface_reflection_z', 0.0001),
    backImageZ: measured(s.backImageZ, 'm', 'back_surface_reflection_z_for_thick_glass', 0.0001),
    recordCount: measured(s.recordCount, 'count', 'marked_object_image_pairs', 1),
    sizeMatches: measured(s.sizeMatches ? 1 : 0, 'boolean', 'B_scale_equals_A', 1),
    screenPresent: measured(s.screen ? 1 : 0, 'boolean', 'screen_at_image_position', 1),
    flowProgress: measured(s.flowProgress, 's', 'guided_flow_clock', 0.1),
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
      warnings: ['像点由前/后反射面的三维平面反射得到；厚玻璃重影、烛焰亮度和光屏表现是可视化近似。'],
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
    snap_b: () => api().snap_b(),
    mark: () => api().mark(),
    link_records: () => api().link_records(),
    measure_records: () => api().measure_records(),
    measure_angles: () => api().measure_angles(),
    toggle_screen: () => api().toggle_screen(),
    clear_records: () => api().clear_records(),
  },
});
