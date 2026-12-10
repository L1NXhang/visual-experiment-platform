import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-23-double-slit';
const api = () => window.__vepDoubleSlit;
const mm = (s) => ({
  headPosition: measured(s.head, 'mm', 'measurement_head_model_position', 0.01),
  headReading: measured(s.headReading, 'mm', 'head_position_with_optional_reading_error', 0.01),
  fringeSpacingTheory: measured(s.fringeSpacingTheory, 'mm', 'lambda_L/d', 0.001, s.fringeSpacingTheory == null ? 'WHITE_LIGHT_NO_SINGLE_WAVELENGTH' : null),
  fringeSpacingMeasured: measured(s.latestSpacing, 'mm', 'abs(a2-a1)/n_recorded_pair', 0.001, s.latestSpacing == null ? 'NO_COMPLETED_A1_A2_PAIR' : null),
  wavelengthMeasured: measured(s.wavelengthMean, 'nm', 'mean_dx*d/L*1e6_over_recorded_rows', 0.1, s.wavelengthMean == null ? 'NO_COMPLETED_A1_A2_PAIR' : null),
  wavelengthFit: measured(s.wavelengthFit, 'nm', 'dx_L_slope_times_d', 0.1, s.wavelengthFit == null ? 'INSUFFICIENT_OR_DEGENERATE_DX_L_DATA' : null),
  fitSlope: measured(s.fitSlope, 'mm/mm', 'dx_vs_L_least_squares', 1e-6, s.fitSlope == null ? 'INSUFFICIENT_OR_DEGENERATE_DX_L_DATA' : null),
  recordedPairs: measured(s.rowCount, 'count', 'completed_a1_a2_pairs', 1),
});
await mountCapabilityRuntime({
  experimentId: ID,
  applyParams(p) {
    api().setParams(p); const s = api().getState();
    for (const [k, v] of Object.entries(p)) {
      const key = { wavelengthNm: 'wavelengthNm', slitDistance: 'slitDistance', singleSlitWidth: 'singleSlitWidth', screenDistance: 'screenDistance', intervalCount: 'intervalCount', ideal: 'ideal', brightness: 'brightness', head: 'head' }[k] || k;
      if (s[key] !== v) { const e = new Error(`${k} 回读不一致：期望 ${v}，实际 ${s[key]}`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
    }
  },
  async run() { const s = api().getState(); return { result: { state: s, rows: api().getRows() }, measurements: mm(s), warnings: ['wavelengthMeasured 来自显式 a1/a2 读数；白光不能使用单色 λL/d 理论间距。'] }; },
  getMeasurements() { const s = api().getState(); return { values: mm(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(), clear_data: () => api().clearData(), toggle_light: () => api().toggleLight(),
    next_fringe: () => api().stepFringe(1), previous_fringe: () => api().stepFringe(-1),
    record_a1: () => api().recordA(1), record_a2: () => api().recordA(2),
  },
});
