import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-11-emf-internal-resistance';
const api = () => window.__vepEmf;
const mm = (s) => ({
  current: measured(s.current, 'A', 'closed_circuit_solution', 0.001),
  terminalVoltage: measured(s.voltage, 'V', 'voltmeter_branch_solution', 0.001),
  fittedEmf: measured(s.fittedEmf, 'V', 'U_I_least_squares_intercept', 0.01, s.fittedEmf == null ? 'INSUFFICIENT_OR_DEGENERATE_UI_DATA' : null),
  fittedInternalResistance: measured(s.fittedR, 'ohm', 'negative_U_I_slope', 0.01, s.fittedR == null ? 'INSUFFICIENT_OR_DEGENERATE_UI_DATA' : null),
  expectedObservedEmf: measured(s.expectedEmf, 'V', 'voltmeter_shunt_correction_model', 0.001),
  expectedObservedInternalResistance: measured(s.expectedR, 'ohm', 'voltmeter_shunt_correction_model', 0.001),
  shortCircuitCurrent: measured(s.shortCircuitCurrent, 'A', 'E/(r+ammeter_resistance)', 0.01),
  recordedRows: measured(s.rowCount, 'count', 'recorded_UI_rows', 1),
});
await mountCapabilityRuntime({
  experimentId: ID,
  applyParams(p) {
    api().setParams(p);
    const s = api().getState();
    for (const [k, v] of Object.entries(p)) {
      const key = { emf: 'emf', internalResistance: 'internalResistance', resistance: 'resistance', voltmeterResistance: 'voltmeterResistance' }[k] || k;
      if (s[key] !== v) { const e = new Error(`${k} 回读不一致`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
    }
  },
  async run() { const s = api().getState(); return { result: { state: s, rows: api().getRows() }, measurements: mm(s), warnings: ['U-I 拟合只使用已显式记录的数据；电压表分流会造成系统误差。'] }; },
  getMeasurements() { const s = api().getState(); return { values: mm(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(), clear_data: () => api().clearData(),
    close_switch: () => api().setClosed(true), open_switch: () => api().setClosed(false),
    record_pair: () => api().recordPair(),
  },
});
