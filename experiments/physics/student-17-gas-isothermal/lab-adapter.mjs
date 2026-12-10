import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-17-gas-isothermal';
const api = () => window.__vepGas;
const mm = (s) => ({
  volume: measured(s.volume, 'mL', 'current_gas_column_volume', 0.01),
  pressure: measured(s.pressure * 1e5, 'Pa', 'gas_law_pV_nRT_model', 1000),
  pvProduct: measured(s.pvProduct, '1e5_Pa*mL', 'pressure_scaled_times_volume', 0.001),
  temperatureC: measured(s.temperatureC, 'degree_C', 'gas_temperature_sensor_model', 0.1),
  gasMassFraction: measured(s.gasMass, 'fraction_of_initial_charge', 'gas_mass_fraction', 0.01),
  inverseVolume: measured(1 / s.volume, 'mL^-1', 'reciprocal_volume', 0.001),
  fitSlope: measured(s.fitSlope, '1e5_Pa*mL', 'p_vs_1_over_V_least_squares', 0.001, s.fitSlope == null ? 'INSUFFICIENT_OR_DEGENERATE_DATA' : null),
  fitIntercept: measured(s.fitIntercept, '1e5_Pa', 'p_vs_1_over_V_least_squares', 0.001, s.fitIntercept == null ? 'INSUFFICIENT_OR_DEGENERATE_DATA' : null),
  recordedRows: measured(s.rowCount, 'count', 'explicit_gas_state_records', 1),
});
await mountCapabilityRuntime({
  experimentId: ID,
  validateParams(p) {
    const min = api().volumeLimit(p);
    if (p.targetVolume + 1e-9 < min) return { ok: false, errors: [{ field: 'targetVolume', code: 'TARGET_VOLUME_EXCEEDS_PRESSURE_RANGE', message: `当前温度、手握和死体积条件下体积不得小于 ${min.toFixed(2)} mL；不会自动截断。`, details: { minVolume: min, requested: p.targetVolume } }] };
    return { ok: true, value: p };
  },
  applyParams(p) {
    api().setParams(p); const s = api().getState();
    for (const [k, v] of Object.entries(p)) {
      const key = { targetVolume: 'targetVolume', temperatureC: 'temperatureC', leakEnabled: 'leakEnabled', handWarming: 'handWarming', leakRate: 'leakRate', deadVolume: 'deadVolume', moveRate: 'moveRate', timeScale: 'timeScale' }[k] || k;
      if (s[key] !== v) { const e = new Error(`${k} 回读不一致：期望 ${v}，实际 ${s[key]}`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
    }
  },
  async run() { const s = api().getState(); return { result: { state: s, rows: api().getRows() }, measurements: mm(s), warnings: [s.stable ? '当前柱塞到位且气体与环境基本热平衡。' : '当前尚未达到稳定/热平衡；pV 不必等于等温常量，记录保留 stable=false。'] }; },
  getMeasurements() { const s = api().getState(); return { values: mm(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(), clear_data: () => api().clearData(), record_point: () => api().recordPoint(),
    compress_step: () => api().bumpVolume(-0.1), expand_step: () => api().bumpVolume(0.1),
    stabilize: () => api().stabilize(),
  },
});
