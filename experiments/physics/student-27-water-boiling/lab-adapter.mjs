import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';

const ID = 'physics.student-27-water-boiling';
const api = () => window.__vepBoiling;
const FIELDS = ['mode', 'power', 'initialMass', 'pressure', 'initialTemperature', 'cover', 'autoRecord', 'ideal', 'seed', 'speed'];

function measurements(s) {
  return {
    time: measured(s.time, 's', 'experimental_clock', 0.1),
    temperature: measured(s.temperature, 'degree_Celsius', 'heat_balance_model', 0.01),
    thermometerReading: measured(s.thermometerReading, 'degree_Celsius', 'virtual_thermometer_reading_with_estimation_error', 0.1),
    boilingPoint: measured(s.boilingPoint, 'degree_Celsius', 'clapeyron_pressure_relation', 0.01),
    mass: measured(s.mass, 'kg', 'remaining_liquid_water', 0.0001),
    vaporizedMass: measured(s.vaporizedMass, 'kg', 'initial_minus_remaining_mass', 0.0001),
    netPower: measured(s.netPower, 'W', 'P_minus_h_T_minus_environment', 0.1),
    heatingRate: measured(s.heatingRate, 'degree_Celsius/s', 'net_power_divided_by_mc', 0.0001),
    boiling: measured(s.phase === 'boil' ? 1 : 0, 'boolean', 'phase_state', 1),
    lampLit: measured(s.lamp ? 1 : 0, 'boolean', 'lamp_state', 1),
    boilTime: measured(s.boilTime, 's', 'cumulative_boiling_time', 0.1),
    recordCount: measured(s.recordCount, 'count', 'temperature_rows', 1),
  };
}

function verify(params, state) {
  for (const key of FIELDS) {
    if (state[key] !== params[key]) {
      const error = new Error(`${key} 应用后回读不一致：期望 ${params[key]}，实际 ${state[key]}`);
      error.code = 'PARAM_APPLY_FAILED';
      throw error;
    }
  }
}

await mountCapabilityRuntime({
  experimentId: ID,
  applyParams(params) {
    const state = api().setParams(params);
    verify(params, state);
  },
  async run({ params }) {
    const state = api().getState();
    return {
      result: { params, state, records: state.records },
      measurements: measurements(state),
      warnings: ['温度模型为集中热容与简化散热模型；温度计读数含可复现估读误差，不等于真实实验测量。'],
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
    ignite: () => api().ignite(),
    extinguish: () => api().extinguish(),
    record: () => api().record(),
    clear_records: () => api().clear_records(),
  },
});
