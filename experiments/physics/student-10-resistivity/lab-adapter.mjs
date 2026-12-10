import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';

const ID = 'physics.student-10-resistivity';
const api = () => window.__vepResistivity;

function measurements(s) {
  return {
    current: measured(s.current, 'A', 'simulated_analog_reading', s.currentResolution),
    voltage: measured(s.voltage, 'V', 'simulated_analog_reading', s.voltageResolution),
    wireResistanceModel: measured(s.wireResistance, 'ohm', 'rho_L_over_area_with_temperature', 0.001),
    diameterAverage: measured(s.diameterAverage, 'mm', 'mean_of_three_micrometer_readings', 0.001,
      s.diameterAverage == null ? 'NO_DIAMETER_READINGS' : null),
    lengthMeasured: measured(s.measuredLength, 'm', 'simulated_millimeter_ruler', 0.001,
      s.measuredLength == null ? 'NO_LENGTH_READING' : null),
    resistanceAverage: measured(s.resistanceAverage, 'ohm', 'mean_recorded_U_over_I', 0.001,
      s.resistanceInvalid ? 'INVALID_OR_NONFINITE_RECORDED_RESISTANCE' : 'NO_UI_PAIRS'),
    resistivityMeasured: measured(s.resistivityMeasured, 'ohm*m', 'R_avg*pi*d_avg^2/(4*L_measured)', 1e-9,
      s.resistanceInvalid ? 'INVALID_OR_NONFINITE_RECORDED_RESISTANCE' : 'INCOMPLETE_GEOMETRY_OR_UI_DATA'),
    temperature: measured(s.temperature, 'degree_C', 'joule_heating_thermal_model', 0.1),
    recordedRows: measured(s.rowCount, 'count', 'recorded_UI_rows', 1),
  };
}

await mountCapabilityRuntime({
  experimentId: ID,
  applyParams(params) {
    api().setParams(params);
    const s = api().getState();
    for (const [key, value] of Object.entries(params)) {
      const actual = { material: s.material, diameter: s.diameter, length: s.length, emf: s.emf,
        rheostat: s.rheostat, currentRange: s.currentRange, voltageRange: s.voltageRange,
        connection: s.connection }[key] ?? s[key];
      if (actual !== value) {
        const error = new Error(`${key} 应用后回读不一致：期望 ${value}，实际 ${actual}`);
        error.code = 'PARAM_APPLY_FAILED'; throw error;
      }
    }
  },
  async run() {
    const state = api().getState();
    return { result: { state, rows: api().getRows() }, measurements: measurements(state),
      warnings: ['读数来自客户端电路、热效应和虚拟刻度尺模型；不是真实学生实验数据。'] };
  },
  getMeasurements() {
    const state = api().getState();
    return { values: measurements(state), revision: window.__vepLabRuntime.revision };
  },
  actions: {
    reset: () => api().reset(),
    clear_data: () => api().clearData(),
    connect_circuit: () => api().connectCircuit(),
    close_switch: () => api().closeSwitch(),
    open_switch: () => api().openSwitch(),
    measure_diameter: () => api().measureDiameter(),
    measure_length: () => api().measureLength(),
    record_pair: () => api().recordPair(),
  },
});
