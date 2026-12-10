import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';

const EXPERIMENT_ID = 'physics.student-02-ticker-timer';
const api = () => window.__vepTicker;

function measurements(state) {
  return {
    accelerationModel: measured(state.accelerationModel, 'm/s^2', 'newton_second_law', 0.001,
      state.accelerationModel == null ? 'NO_MOTION' : null),
    accelerationByDifference: measured(state.accelerationByDifference, 'm/s^2', 'successive_differences', 0.001,
      state.accelerationByDifference == null ? 'INSUFFICIENT_SEGMENTS' : null),
    accelerationByFit: measured(state.accelerationByFit, 'm/s^2', 'velocity_time_least_squares', 0.001,
      state.accelerationByFit == null ? 'INSUFFICIENT_VELOCITY_SAMPLES' : null),
    countingPoints: measured(state.countingPoints, 'count', 'ticker_point_selection', 1),
    segments: measured(state.segments, 'count', 'adjacent_counting_point_spacing', 1),
    timeStep: measured(state.timeStep, 's', 'n*0.02', 0.02),
    currentTime: measured(state.t, 's', 'simulation_clock', 0.001),
    currentPosition: measured(state.position, 'm', 'current_dynamics', 0.001),
    currentVelocity: measured(state.velocity, 'm/s', 'current_dynamics', 0.001),
  };
}

await mountCapabilityRuntime({
  experimentId: EXPERIMENT_ID,
  validateParams(params) {
    if (params.mode === 'uniform' && params.v0 < 0.25) {
      return { ok: false, errors: [{
        field: 'v0', code: 'V0_TOO_LOW_FOR_UNIFORM',
        message: '水平匀速模式要求 v0≥0.25 m/s；请提高初速度，或改用斜面/钩码模式。',
        details: { minV0: 0.25, requested: params.v0, noImplicitClamp: true },
      }] };
    }
    return { ok: true, value: params };
  },
  applyParams(params) {
    api().setParams(params);
    const state = api().getState();
    const actual = {
      mode: state.mode, theta: state.theta, mu: state.mu, cartMass: state.cartMass,
      hangerMass: state.hangerMass, v0: state.v0, fric: state.fric, n: state.n,
      readMode: state.readMode, ideal: state.ideal, seed: state.seed, speed: state.speed,
    };
    for (const [key, value] of Object.entries(params)) {
      if (actual[key] !== value) {
        const error = new Error(`${key} 应用后回读不一致：期望 ${value}，实际 ${actual[key]}`);
        error.code = 'PARAM_APPLY_FAILED';
        throw error;
      }
    }
  },
  async run({ params }) {
    // The page computes the complete tape during applyParams. Returning that
    // deterministic snapshot avoids waiting for the visual animation clock.
    const state = api().getState();
    return {
      result: { params, state, readings: state.readings },
      measurements: measurements(state),
      warnings: state.notes?.length ? state.notes : ['纸带读数为客户端虚拟测量，不是学生真实操作结果。'],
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
    measure_next: () => api().measureNext(),
  },
});
