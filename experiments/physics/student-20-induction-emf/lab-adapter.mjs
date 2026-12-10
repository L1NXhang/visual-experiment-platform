import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-20-induction-emf';
const api = () => window.__vepInduction;
const mm = (s) => ({
  velocity: measured(s.velocity, 'm/s', 'free_fall_kinematics', 0.01),
  magneticFlux: measured(s.fluxMilliWb, 'mWb', 'magnet_coil_flux_model', 0.001),
  fluxRate: measured(s.fluxRate, 'mWb/s', 'motion_induced_flux_derivative', 0.1),
  inducedEmf: measured(s.emf, 'V', '-N_dPhi_dt', 0.001),
  inducedCurrent: measured(s.currentMilliA, 'mA', 'coil_resistance_and_voltmeter_internal_resistance', 0.001),
  entryPeak: measured(s.entryPeak, 'V', 'fixed_step_peak_scan', 0.001, s.entryPeak == null ? 'PEAK_NOT_YET_AVAILABLE' : null),
  exitPeak: measured(s.exitPeak, 'V', 'fixed_step_peak_scan', 0.001, s.exitPeak == null ? 'PEAK_NOT_YET_AVAILABLE' : null),
  predictedEntryPeak: measured(s.predictedEntryPeak, 'V', 'deterministic_trial_scan', 0.001),
  coilSpeedAtCenter: measured(s.coilSpeedAtCenter, 'm/s', 'sqrt_2gh', 0.01),
  recordedRows: measured(s.recordedCount, 'count', 'current_stage_record_rows', 1),
});
await mountCapabilityRuntime({
  experimentId: ID,
  validateParams(p) {
    if (p.mode !== 1 && (p.magnet !== 2 || p.turns !== 400 || Math.abs(p.height - 0.3) > 1e-9)) return { ok: false, errors: [{ field: 'mode', code: 'CONTROLLED_VARIABLES_LOCKED_IN_INQUIRY_MODE', message: '环节2–4由程序控制变量；自定义 magnet/turns/height 仅适用于环节1。' }] };
    return { ok: true, value: p };
  },
  applyParams(p) {
    api().setParams(p); const s = api().getState();
    for (const [k, v] of Object.entries(p)) {
      const key = { mode: 'mode', magnet: 'magnet', turns: 'turns', height: 'height', speed: 'speed' }[k] || k;
      if (s[key] !== v) { const e = new Error(`${k} 回读不一致`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
    }
  },
  async run() { const s = api().getState(); return { result: { state: s, records: api().getRecords() }, measurements: mm(s), warnings: ['predictedEntryPeak 是当前 h/N/磁铁条件的固定步长扫描值；entryPeak/exitPeak 是当前演示已观察到的峰值，两者来源分开。'] }; },
  getMeasurements() { const s = api().getState(); return { values: mm(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(), pause: () => api().pause(), resume: () => api().resume(), step: () => api().step(),
    record_peaks: () => api().recordPeaks(),
  },
});
