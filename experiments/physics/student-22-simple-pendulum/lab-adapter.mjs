import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-22-simple-pendulum';
const api = () => window.__vepPendulum;
const mm = (s) => ({
  stringLengthMeasured: measured(s.stringLengthMeasured, 'm', 'simulated_millimeter_ruler', 0.0001, s.stringLengthMeasured == null ? 'LENGTH_NOT_MEASURED' : null),
  ballDiameterMeasured: measured(s.ballDiameterMeasured, 'm', 'simulated_vernier_caliper', 0.00005, s.ballDiameterMeasured == null ? 'DIAMETER_NOT_MEASURED' : null),
  pendulumLengthMeasured: measured(s.pendulumLengthMeasured, 'm', 'l_plus_d_over_2_from_records', 0.0001, s.pendulumLengthMeasured == null ? 'INCOMPLETE_LENGTH_RECORDS' : null),
  elapsedFullCyclesTime: measured(s.averageCycleTime, 's', 'mean_recorded_N_cycle_times', 0.02, s.averageCycleTime == null ? 'NO_CYCLE_TIME_RECORD' : null),
  periodMeasured: measured(s.periodMeasured, 's', 'average_N_cycle_time_divided_by_N', 0.001, s.periodMeasured == null ? 'NO_CYCLE_TIME_RECORD' : null),
  gravityMeasured: measured(s.gravityMeasured, 'm/s^2', '4_pi^2_L_measured/T_measured^2', 0.01, s.gravityMeasured == null ? 'INCOMPLETE_LENGTH_OR_TIME_RECORDS' : null),
  periodModel: measured(s.periodModel, 's', 'finite_amplitude_or_conical_pendulum_model', 0.001),
  currentAngle: measured(s.currentAngleDeg, 'degree', 'current_analytic_motion_state', 0.1, s.currentAngleDeg == null ? 'MOTION_NOT_STARTED' : null),
  recordedTimeTrials: measured(s.timeTrialCount, 'count', 'recorded_cycle_time_trials', 1),
});
await mountCapabilityRuntime({
  experimentId: ID,
  applyParams(p) {
    api().setParams(p); const s = api().getState();
    for (const [k, v] of Object.entries(p)) {
      const key = { stringLengthCm: 'stringLengthCm', ballDiameterCm: 'ballDiameterCm', material: 'material', angleDeg: 'angleDeg', cycleCount: 'cycleCount', gravity: 'gravity', timing: 'timing', conical: 'conical', ideal: 'ideal', speed: 'speed' }[k] || k;
      if (s[key] !== v) { const e = new Error(`${k} 回读不一致：期望 ${v}，实际 ${s[key]}`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
    }
  },
  async run() { const s = api().getState(); return { result: { state: s, times: api().getTimes() }, measurements: mm(s), warnings: ['gravityMeasured 只使用已测摆长和已记录 N 次全振动时间；periodModel 是理论模型，不代替测量。'] }; },
  getMeasurements() { const s = api().getState(); return { values: mm(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(), measure_length: () => api().measureLength(), measure_diameter: () => api().measureDiameter(),
    pause: () => api().pause(), resume: () => api().resume(), step: () => api().step(),
    complete_automatic_timing: () => api().completeAutomaticTiming(),
    start_stopwatch: () => api().startStopwatch(), stop_stopwatch: () => api().stopStopwatch(),
  },
});
