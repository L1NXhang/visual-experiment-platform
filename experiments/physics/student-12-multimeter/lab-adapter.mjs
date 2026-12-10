import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-12-multimeter';
const api = () => window.__vepMultimeter;
function values(s) {
  const unavailable = s.readingStatus !== 'valid';
  const reason = s.readingStatus === 'over' ? 'METER_OVER_RANGE'
    : s.readingStatus === 'infinite' ? 'OPEN_CIRCUIT_OR_INFINITE_RESISTANCE'
      : 'NO_VALID_PROBE_RANGE_OR_CIRCUIT';
  return {
    dcVoltage: measured(s.dcVoltage, 'V', 'probe_circuit_model_dial_conversion', s.precision, s.voltageSelected && !unavailable ? null : reason),
    dcCurrent: measured(s.dcCurrent, 'mA', 'probe_circuit_model_dial_conversion', s.precision, s.currentSelected && !unavailable ? null : reason),
    resistance: measured(s.resistance, 'ohm', 'ohm_circuit_nonlinear_scale_conversion', s.precision, s.resistanceSelected && !unavailable ? null : reason),
    dialDeflection: measured(s.dialDeflection, 'ratio', 'model_pointer_fraction', 0.001, unavailable ? reason : null),
    resistanceSource: measured(s.rxOhms, 'ohm', 'rx_logarithmic_dial_model', 0.1),
    recordedTrials: measured(s.trialCount, 'count', 'explicit_successful_trial_records', 1),
  };
}
await mountCapabilityRuntime({
  experimentId: ID,
  applyParams(p) {
    api().setParams(p);
    const s = api().getState();
    for (const [k, v] of Object.entries(p)) {
      const key = { redProbe: 'redProbe', blackProbe: 'blackProbe', ohmZero: 'ohmZero', rheostat: 'rheostat', rx: 'rxPosition' }[k] || k;
      const actual = s[key] ?? (k === 'switchClosed' ? s.switchClosed : k === 'jumperInstalled' ? s.jumperInstalled : s[key]);
      if (actual !== v) { const e = new Error(`${k} 回读不一致：期望 ${v}，实际 ${actual}`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
    }
  },
  async run() { const s = api().getState(); return { result: { state: s, trials: api().getTrials() }, measurements: values(s), warnings: ['多用电表读数由表笔位置、档位、调零和被测电路共同决定；未形成有效测量条件时返回 unavailable。'] }; },
  getMeasurements() { const s = api().getState(); return { values: values(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(),
    mechanical_zero: () => api().mechanicalZero(),
    ohm_zero: () => api().ohmZero(),
    connect_step_probes: () => api().connectStepProbes(),
    close_switch: () => api().setSwitch(true), open_switch: () => api().setSwitch(false),
    install_jumper: () => api().setJumper(true), remove_jumper: () => api().setJumper(false),
    record_trial: () => api().recordTrial(),
  },
});
