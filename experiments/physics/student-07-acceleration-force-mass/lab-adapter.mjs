/** Cart bridge adapter. Pure calculation and the existing 3D UI share cart-core. */
import { LabRuntime } from '../../../assets/lab-bridge/runtime.js';
import {
  computeCartRun, validateCartParams, CART_DEFAULTS,
} from './cart-core.mjs';

const EXPERIMENT_ID = 'physics.student-07-acceleration-force-mass';
const number = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;

function measurements(result) {
  const cp = result.countingPoints || {};
  return {
    accelerationModel: { value: number(result.accelerationModel), unit: 'm/s^2', method: 'newton_second_law', precision: 0.001, status: result.accelerationModel == null ? 'unavailable' : 'computed', ...(result.accelerationModel == null ? { reason: 'INVALID_PARAMETERS' } : {}) },
    accelerationByDifference: { value: number(result.accelerationByDifference), unit: 'm/s^2', method: 'successive_differences', precision: 0.001, status: result.accelerationByDifference == null ? 'unavailable' : 'computed', reason: result.accelerationByDifferenceReason || 'MEASURED' },
    accelerationByFit: { value: number(result.accelerationByFit), unit: 'm/s^2', method: 'velocity_time_least_squares', precision: 0.001, status: result.accelerationByFit == null ? 'unavailable' : 'computed', reason: result.accelerationByFitReason || 'MEASURED' },
    countingPoints: { value: cp.count ?? null, unit: 'count', method: 'ticker_tape_selection', precision: 1, status: 'computed', ...(cp.count == null ? { reason: 'INSUFFICIENT_POINTS' } : {}) },
    timeStepSeconds: { value: cp.timeStepSeconds ?? null, unit: 's', method: 'count_interval_times_0.02s', precision: 0.02, status: cp.timeStepSeconds == null ? 'unavailable' : 'computed', ...(cp.timeStepSeconds == null ? { reason: 'INVALID_PARAMETERS' } : {}) },
    stopReason: { value: result.stopReason ? 1 : null, unit: 'state', method: `stop_reason:${result.stopReason || 'unavailable'}`, precision: 1, status: result.stopReason ? 'computed' : 'unavailable', ...(!result.stopReason ? { reason: 'INVALID_PARAMETERS' } : {}) },
    segmentsMeters: { value: Array.isArray(result.segmentsMeters) ? result.segmentsMeters.length : null, unit: 'count', method: 'segment_array_length; values in run.result.segmentsMeters', precision: 1, status: Array.isArray(result.segmentsMeters) ? 'computed' : 'unavailable', ...(!Array.isArray(result.segmentsMeters) ? { reason: 'SEGMENTS_UNAVAILABLE' } : {}) },
  };
}

export function installCartLabAdapter() {
  const lab = window.__lab;
  if (!lab?.currentRun || window.__vepCartRuntime) return window.__vepCartRuntime || null;
  const runtime = new LabRuntime({
    window,
    experimentId: EXPERIMENT_ID,
    variantId: '',
    validateParams(raw) {
      const result = validateCartParams(raw, {
        requireExplicitStudyVariables: false,
        allowAdvancedParameters: false,
      });
      if (!result.ok) return { ok: false, errors: result.errors };
      return { ok: true, value: result.value };
    },
    applyParams(params) {
      const run = lab.currentRun;
      run.stage = params.stage;
      run.m = params.cartMass;
      run.mPrime = params.stage === 'balance' ? 0 : params.hangerMass;
      run.theta = params.rampAngle;
      run.mu = params.frictionCoefficient ?? CART_DEFAULTS.frictionCoefficient;
      run.fric = params.tapeResistance ?? CART_DEFAULTS.tapeResistance;
      run.n = params.n;
      run.seed = params.seed;
      document.querySelectorAll('#stages button').forEach((button) => {
        button.classList.toggle('active', button.dataset.stage === params.stage);
      });
      lab.refresh();
    },
    async run({ params, runId, requestId }) {
      const result = computeCartRun(params, {
        runId,
        measurementMode: params.measurementMode || 'read',
        readMode: params.readMode || 'seg',
        requireExplicitStudyVariables: false,
        allowAdvancedParameters: false,
      });
      if (!result.ok && result.error) {
        const error = new Error(result.error.message || '参数无效');
        error.code = result.error.code || 'INVALID_PARAMS';
        error.details = result.error.details || null;
        throw error;
      }
      // Keep the existing page's run record and visual state in sync without
      // forcing the 3D animation to play to its endpoint.
      const current = lab.currentRun;
      if (current && result.legacy) {
        Object.assign(current, result.legacy, { done: true });
        lab.syncUI?.();
      }
      const payload = { ...result, runId, requestId, provenance: 'client_simulation' };
      return { result: payload, measurements: measurements(result) };
    },
    getMeasurements(run) {
      return run.measurements || measurements(run.result || {});
    },
    actions: {
      reset() {
        lab.resetSim();
        lab.tape.sel = 0;
        return { phase: lab.sim.phase, t: lab.sim.t, playing: lab.sim.playing };
      },
      pause() {
        if (lab.sim.playing) lab.togglePlay();
        return { phase: lab.sim.phase, t: lab.sim.t, playing: lab.sim.playing };
      },
      resume() {
        if (!lab.sim.playing) lab.togglePlay();
        return { phase: lab.sim.phase, t: lab.sim.t, playing: lab.sim.playing };
      },
      step() {
        lab.stepOnce();
        return { phase: lab.sim.phase, t: lab.sim.t, playing: lab.sim.playing };
      },
      measure_next() {
        lab.stepMeasure();
        return { selectedSegment: lab.tape.sel };
      },
    },
  });
  runtime.attach();
  window.__vepCartRuntime = runtime;
  return runtime;
}
