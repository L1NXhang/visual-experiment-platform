import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-13-bulb-iv-curve';
const api = () => window.__vepBulb;
const mm = (s) => ({
  voltage: measured(s.voltage, 'V', 'circuit_solution', 0.001),
  current: measured(s.current, 'A', 'circuit_solution', 0.001),
  elementResistance: measured(s.elementResistance, 'ohm', 'U/I_model_operating_point', 0.01, s.elementResistance == null ? 'OPEN_CIRCUIT_OR_NONFINITE_RESISTANCE' : null),
  filamentTemperature: measured(s.temperature, 'degree_C', 'thermal_model', 1),
  recordedRows: measured(s.rowCount, 'count', 'recorded_UI_rows', 1),
});
await mountCapabilityRuntime({
  experimentId: ID,
  validateParams(p) {
    const allowed = p.mode === 'diode' ? [0.06, 0.6] : [0.6, 3];
    if (!allowed.includes(p.currentRange)) return { ok: false, errors: [{ field: 'currentRange', code: 'CURRENT_RANGE_NOT_AVAILABLE_IN_MODE', message: `${p.mode} 模式可用电流量程为 ${allowed.join('、')} A。` }] };
    return { ok: true, value: p };
  },
  applyParams(p) {
    api().setParams(p); const s = api().getState();
    for (const [k, v] of Object.entries(p)) {
      const key = { emf: 'emf', rheostat: 'rheostat', currentRange: 'currentRange', voltageRange: 'voltageRange', connection: 'connection', polar: 'polarity' }[k] || k;
      if (s[key] !== v) { const e = new Error(`${k} 回读不一致`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
    }
  },
  async run() { const s = api().getState(); return { result: { state: s, rows: api().getRows() }, measurements: mm(s), warnings: ['灯泡灯丝电阻随温度变化；二极管使用页面非线性模型。当前值与已记录 UI 数据分开返回。'] }; },
  getMeasurements() { const s = api().getState(); return { values: mm(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(), clear_data: () => api().clearData(), connect_circuit: () => api().connectCircuit(),
    close_switch: () => api().setOn(true), open_switch: () => api().setOn(false),
    set_slider_zero: () => api().setSliderZero(), record_pair: () => api().recordPair(),
    start_auto_scan: () => api().startAutoScan(), stop_auto_scan: () => api().stopAutoScan(),
  },
});
