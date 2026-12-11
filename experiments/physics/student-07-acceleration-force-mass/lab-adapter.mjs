/** Cart bridge adapter. Pure calculation and the existing 3D UI share cart-core. */
import { LabRuntime } from '../../../assets/lab-bridge/runtime.js';
import {
  computeCartRun, validateCartParams, CART_DEFAULTS,
} from './cart-core.mjs';

const EXPERIMENT_ID = 'physics.student-07-acceleration-force-mass';
const number = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;

function measurements(result) {
  const cp = result.countingPoints || {};
  const segments = Array.isArray(result.measurements?.segmentsMeters)
    ? result.measurements.segmentsMeters
    : Array.isArray(result.segmentsMeters) ? result.segmentsMeters : null;
  const stopReason = typeof result.stopReason === 'string' && result.stopReason
    ? result.stopReason : null;
  return {
    accelerationModel: { value: number(result.accelerationModel), unit: 'm/s^2', method: 'newton_second_law', precision: 0.001, status: result.accelerationModel == null ? 'unavailable' : 'computed', ...(result.accelerationModel == null ? { reason: 'INVALID_PARAMETERS' } : {}) },
    accelerationByDifference: { value: number(result.accelerationByDifference), unit: 'm/s^2', method: 'successive_differences', precision: 0.001, status: result.accelerationByDifference == null ? 'unavailable' : 'computed', reason: result.accelerationByDifferenceReason || 'MEASURED' },
    accelerationByFit: { value: number(result.accelerationByFit), unit: 'm/s^2', method: 'velocity_time_least_squares', precision: 0.001, status: result.accelerationByFit == null ? 'unavailable' : 'computed', reason: result.accelerationByFitReason || 'MEASURED' },
    countingPoints: { value: Number.isInteger(cp.count) ? cp : null, unit: 'count', method: 'counting_point_indices_intervals_and_time_step', precision: 1, status: Number.isInteger(cp.count) ? 'computed' : 'unavailable', ...(!Number.isInteger(cp.count) ? { reason: 'INSUFFICIENT_POINTS' } : {}) },
    timeStepSeconds: { value: cp.timeStepSeconds ?? null, unit: 's', method: 'count_interval_times_0.02s', precision: 0.02, status: cp.timeStepSeconds == null ? 'unavailable' : 'computed', ...(cp.timeStepSeconds == null ? { reason: 'INVALID_PARAMETERS' } : {}) },
    stopReason: { value: stopReason, unit: 'dimensionless', method: 'simulation_stop_reason', precision: 0, status: stopReason ? 'state_snapshot' : 'unavailable', ...(!stopReason ? { reason: 'INVALID_PARAMETERS' } : {}) },
    segmentsMeters: { value: Array.isArray(segments) ? segments : null, unit: 'm', method: 'counting_point_segment_displacements', precision: 0.001, status: Array.isArray(segments) ? 'computed' : 'unavailable', ...(!Array.isArray(segments) ? { reason: 'SEGMENTS_UNAVAILABLE' } : {}) },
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
        allowAdvancedParameters: true,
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
      run.n = params.n ?? params.countInterval;
      run.seed = params.seed;
      lab.meas.read = params.readMode ?? lab.meas.read;
      lab.meas.ideal = params.measurementMode
        ? params.measurementMode === 'ideal' : lab.meas.ideal;
      const readSelect = document.getElementById('p-read');
      const idealCheckbox = document.getElementById('p-ideal');
      if (readSelect) readSelect.value = lab.meas.read;
      if (idealCheckbox) idealCheckbox.checked = lab.meas.ideal;
      document.querySelectorAll('#stages button').forEach((button) => {
        button.classList.toggle('active', button.dataset.stage === params.stage);
      });
      lab.refresh();
    },
    async run({ params, runId, requestId }) {
      // Normalize aliases once.  The public capability calls the counting
      // interval `n`; cart-core's formal result uses `countInterval`.
      const normalized = { ...params };
      if (params.n !== undefined) normalized.countInterval = params.n;
      delete normalized.n;
      const result = computeCartRun(normalized, {
        runId,
        measurementMode: params.measurementMode || 'read',
        readMode: params.readMode || 'seg',
        requireExplicitStudyVariables: false,
        // These are declared learning parameters and the existing 3D panel
        // allows editing them.  Core type/range/step validation remains in
        // force; only the former external-call fixed-condition lock is off.
        allowAdvancedParameters: true,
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
      if (result.ok && result.params && result.params.countInterval !== undefined) {
        // Keep the capability's public parameter name in the formal run
        // snapshot while retaining cart-core's canonical countInterval.
        result.params.n = result.params.countInterval;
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
