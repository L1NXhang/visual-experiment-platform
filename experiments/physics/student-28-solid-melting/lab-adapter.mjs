import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';

const ID = 'physics.student-28-solid-melting';
const api = () => window.__vepMelting;
const FIELDS = ['mode', 'material', 'power', 'packing', 'bulbPosition', 'autoRecord', 'speed'];

function measurements(s) {
  return {
    time: measured(s.time, 's', 'timed_experimental_clock', 0.1),
    temperature: measured(s.temperature, 'degree_Celsius', 'sample_lumped_thermal_model', 0.01),
    thermometerReading: measured(s.thermometerReading, 'degree_Celsius', 'bulb_position_biased_reading', 0.1),
    waterTemperature: measured(s.waterTemperature, 'degree_Celsius', 'water_bath_heat_balance', 0.01),
    meltedFraction: measured(s.meltedFraction, 'fraction', 'phase_conversion_or_softening_fraction', 0.001),
    meltingPoint: measured(s.meltingPoint, 'degree_Celsius', 'crystal_material_constant', 1,
      s.meltingPoint == null ? 'AMORPHOUS_NO_FIXED_MELTING_POINT' : null),
    softeningStart: measured(s.softeningStart, 'degree_Celsius', 'amorphous_softening_range', 1,
      s.softeningStart == null ? 'CRYSTAL_NO_SOFTENING_RANGE' : null),
    softeningEnd: measured(s.softeningEnd, 'degree_Celsius', 'amorphous_softening_range', 1,
      s.softeningEnd == null ? 'CRYSTAL_NO_SOFTENING_RANGE' : null),
    recordCount: measured(s.recordCount, 'count', 'temperature_state_rows', 1),
    stepNumber: measured(s.stepNumber, 'step', 'guided_procedure_step', 1),
    lampLit: measured(s.lit ? 1 : 0, 'boolean', 'lamp_state', 1),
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
      warnings: ['样品温度、水浴温度和玻璃泡示值来自简化集中参数模型；未完成组装步骤时也可用 step 推进热模型，这不等同于规范实验操作。'],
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
    start_timer: () => api().start_timer(),
    stop_timer: () => api().stop_timer(),
    record: () => api().record(),
    next_step: () => api().next_step(),
  },
});
