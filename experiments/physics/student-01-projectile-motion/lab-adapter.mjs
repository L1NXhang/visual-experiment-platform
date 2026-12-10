import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';

const EXPERIMENT_ID = 'physics.student-01-projectile-motion';
const api = () => window.__vepProjectile;

function measurements(state) {
  return {
    flightTime: measured(state.flightTime, 's', 'sqrt_2h/g', 0.001),
    range: measured(state.range, 'm', 'v0*T', 0.001),
    positionX: measured(state.x, 'm', 'current_simulation_clock', 0.001),
    height: measured(state.y, 'm', 'h-gt^2/2', 0.001),
    velocityX: measured(state.vx, 'm/s', 'constant_horizontal_velocity', 0.01),
    velocityY: measured(state.vy, 'm/s', 'g*t', 0.01),
    strobeCount: measured(state.strobeCount, 'count', 'equal_time_positions', 1),
  };
}

await mountCapabilityRuntime({
  experimentId: EXPERIMENT_ID,
  validateParams(params) {
    const state = api().getState();
    const factor = params.mode === 'multi' ? 1.4 : 1;
    const cap = Math.min(3.5, Math.floor(1.75 / (Math.sqrt(2 * params.h / params.g) * factor) * 20) / 20);
    if (params.v0 > cap + 1e-9) {
      return { ok: false, errors: [{
        field: 'v0', code: 'V0_EXCEEDS_BOARD_RANGE',
        message: `当前条件下初速度不得超过 ${cap.toFixed(2)} m/s；请降低 v0、增大 h 或增大 g。`,
        details: { maxV0: cap, requested: params.v0, currentV0Cap: state.v0Cap },
      }] };
    }
    return { ok: true, value: params };
  },
  applyParams(params) {
    api().setParams(params);
    const state = api().getState();
    for (const key of ['mode', 'v0', 'h', 'g', 'dt', 'speed']) {
      if (state[key] !== params[key]) {
        const error = new Error(`${key} 应用后回读不一致`);
        error.code = 'PARAM_APPLY_FAILED';
        throw error;
      }
    }
  },
  async run({ params }) {
    const state = api().getState();
    return {
      result: { params, state, flightTime: state.flightTime, range: state.range },
      measurements: measurements(state),
      warnings: ['读数来自客户端理想物理模型；动画时钟不代表真实实验计时。'],
    };
  },
  getMeasurements() {
    const state = api().getState();
    return { values: measurements(state), revision: window.__vepLabRuntime.revision };
  },
  actions: {
    reset: () => api().reset(),
    pause: () => api().pause(),
    resume: () => api().resume(),
    step: () => api().step(),
  },
});
