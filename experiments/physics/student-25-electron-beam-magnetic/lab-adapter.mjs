import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-25-electron-beam-magnetic';
const api = () => window.__vepElectronBeam;
const mm = (s) => ({
  electronSpeed: measured(s.speed, 'm/s', 'sqrt_2eU/m', 1e4),
  magneticField: measured(s.magneticField, 'T', 'B=kI_k=5e-4_T/A', 1e-6),
  orbitRadius: measured(s.radius, 'm', 'mv/eB', 0.0001, s.radius == null ? 'ZERO_MAGNETIC_FIELD_STRAIGHT_LINE' : null),
  orbitPeriod: measured(s.period, 's', '2pi_m/eB', 1e-12, s.period == null ? 'ZERO_MAGNETIC_FIELD_NO_CLOSED_ORBIT' : null),
  lorentzForce: measured(s.lorentzForce, 'N', 'evB', 1e-20),
  recordedRows: measured(s.rowCount, 'count', 'recorded_UI_state_rows', 1),
});
await mountCapabilityRuntime({
  experimentId: ID,
  applyParams(p) {
    api().setParams(p); const s = api().getState();
    for (const [k, v] of Object.entries(p)) {
      const key = { mode: 'mode', acceleratingVoltage: 'acceleratingVoltage', excitationCurrent: 'excitationCurrent', currentDirection: 'currentDirection', particle: 'particle' }[k] || k;
      if (s[key] !== v) { const e = new Error(`${k} 回读不一致：期望 ${v}，实际 ${s[key]}`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
    }
  },
  async run() { const s = api().getState(); return { result: { state: s, rows: api().getRows() }, measurements: mm(s), warnings: ['r 与 T 是由 U、I、粒子参数计算的模型轨道量；页面没有荧光屏半径刻度尺测量，因此不提供伪造的尺测半径。'] }; },
  getMeasurements() { const s = api().getState(); return { values: mm(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(), toggle_beam: () => api().toggleBeam(), record_point: () => api().recordPoint(),
    next_guided_step: () => api().nextGuidedStep(), start_auto_scan: () => api().startAutoScan(), stop_auto_scan: () => api().stopAutoScan(),
  },
});
