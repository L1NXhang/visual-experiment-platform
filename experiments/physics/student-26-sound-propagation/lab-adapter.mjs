import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';

const ID = 'physics.student-26-sound-propagation';
const api = () => window.__vepSound;
const FIELDS = ['stage', 'forkFrequency', 'hit', 'speakerFrequency', 'pressureFraction', 'medium'];

function measurements(s) {
  return {
    forkFrequency: measured(s.forkFrequency, 'Hz', 'selected_tuning_fork', 1),
    forkPeriod: measured(1 / s.forkFrequency, 's', '1/f', 0.000001),
    speakerFrequency: measured(s.speakerFrequency, 'Hz', 'selected_speaker_tone', 1),
    pressureFraction: measured(s.pressureFraction, 'fraction', 'relative_air_pressure', 0.01),
    sourceAmplitude: measured(s.sourceAmplitude, 'dimensionless', 'current_vibration_amplitude', 0.001),
    relativeLoudness: measured(s.loudness, 'fraction', 'medium_attenuation_model', 0.001),
    soundSpeed: measured(s.soundSpeed, 'm/s', 'medium_lookup_air_or_water', 1),
    active: measured(s.active ? 1 : 0, 'boolean', 'source_vibration_or_power_state', 1),
    ballAngle: measured(s.ballAngle, 'radian', 'pendulum_response_angle', 0.001),
    logCount: measured(s.logCount, 'count', 'recorded_observations', 1),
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
      result: { params, state },
      measurements: measurements(state),
      warnings: ['声速与响度是页面简化模型；气压—响度直线用于科学推理，不是真实声学测量。'],
    };
  },
  getMeasurements() {
    return { values: measurements(api().getState()), revision: window.__vepLabRuntime.revision };
  },
  actions: {
    reset: () => api().reset(),
    excite: () => api().excite(),
  },
});
