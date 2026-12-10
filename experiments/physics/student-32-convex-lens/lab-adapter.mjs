import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';

const ID = 'physics.student-32-convex-lens';
const api = () => window.__vepLens;
const FIELDS = ['mode', 'station', 'focalLength', 'objectDistance', 'screenDistance', 'lensPosition', 'candleHeight',
  'lit', 'block', 'glass', 'room', 'speed'];

function measurements(s) {
  const atFocus = s.atFocus;
  const nullReason = atFocus ? 'OBJECT_AT_FOCUS_IMAGE_AT_INFINITY' : null;
  return {
    focalLength: measured(s.focalLength, 'm', 'selected_lens_focal_length', 0.0005),
    effectiveFocalLength: measured(s.effectiveFocalLength, 'm', 'lens_and_close_glasses_combination', 0.0005),
    objectDistance: measured(s.objectDistance, 'm', 'abs_lens_minus_candle_position', 0.0001),
    screenDistance: measured(s.screenDistance, 'm', 'abs_screen_minus_lens_position', 0.0001),
    imageDistance: measured(s.signedImageDistance, 'm', 'uf_over_u_minus_f_signed', 0.0001, nullReason),
    magnification: measured(s.signedMagnification, 'ratio', 'negative_v_over_u', 0.001, nullReason),
    imageHeight: measured(s.imageHeight, 'm', 'abs_m_times_flame_height', 0.0001, nullReason),
    blurRadius: measured(s.blurRadius, 'm', 'aperture_times_abs_1_minus_d_over_v', 0.00001),
    sharp: measured(s.sharp ? 1 : 0, 'boolean', 'real_image_and_blur_radius_below_1_5mm', 1),
    outOfRail: measured(s.outOfRail ? 1 : 0, 'boolean', 'theoretical_image_beyond_screen_reach', 1),
    offScreen: measured(s.offScreen ? 1 : 0, 'boolean', 'image_extent_exceeds_screen', 1),
    recordCount: measured(s.recordCount, 'count', 'lens_data_rows', 1),
    candleBurn: measured(s.burn, 'fraction', 'candle_height_burn_progress', 0.001),
  };
}

function verify(params, state) {
  for (const key of FIELDS) {
    const expected = params[key], actual = state[key];
    const numericGeometry = ['focalLength', 'objectDistance', 'screenDistance', 'lensPosition', 'candleHeight'].includes(key);
    const matches = numericGeometry && typeof expected === 'number' && typeof actual === 'number'
      ? Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected))
      : actual === expected;
    if (!matches) {
      const error = new Error(`${key} 应用后回读不一致：期望 ${expected}，实际 ${actual}`);
      error.code = 'PARAM_APPLY_FAILED';
      throw error;
    }
  }
}

await mountCapabilityRuntime({
  experimentId: ID,
  validateParams(params) {
    if (params.mode === 'station' && params.station > 0) {
      const expected = params.station * params.focalLength;
      if (Math.abs(params.objectDistance - expected) > 1e-9) {
        return { ok: false, errors: [{
          field: 'objectDistance', code: 'STATION_DISTANCE_MISMATCH',
          message: `逐站模式要求 u=station*f=${expected} m；请同步修改 objectDistance，或把 station 设为 0。`,
          details: { expectedObjectDistance: expected, requested: params.objectDistance, noImplicitClamp: true },
        }] };
      }
    }
    if (params.mode !== 'station' && params.station !== 0) {
      return { ok: false, errors: [{ field: 'station', code: 'STATION_REQUIRES_STATION_MODE', message: '只有 mode=station 时才能选择非零 station。' }] };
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
      warnings: ['像距和放大率来自薄透镜近轴模型；屏上清晰度由面光源、孔径和弥散圆近似决定，outOfRail 表示光具座无法到达理论像位。'],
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
    autofocus: () => api().autofocus(),
    swap_object_screen: () => api().swap_object_screen(),
    record: () => api().record(),
    clear_records: () => api().clear_records(),
    reset_burn: () => api().reset_burn(),
  },
});
