/** M6 adapter: same-origin, versioned VEP bridge over the pure orbit model. */
import { LabRuntime } from '../../../assets/lab-bridge/runtime.js';
import {
  computeBinaryOrbit, validateBinaryParams,
} from './physics/binaryOrbit.js';

const EXPERIMENT_ID = 'physics.solar-system';
const VARIANT_ID = 'M6';

export function installBinaryLabAdapter() {
  const astro = window.__astro;
  if (!astro?.shell || !astro?.binaryOrbit || window.__vepBinaryRuntime) {
    return window.__vepBinaryRuntime || null;
  }
  const shell = astro.shell;
  const runtime = new LabRuntime({
    window,
    experimentId: EXPERIMENT_ID,
    variantId: VARIANT_ID,
    validateParams(raw) {
      const result = validateBinaryParams(raw, { applyDefaults: true });
      if (!result.ok) return { ok: false, errors: result.errors };
      return { ok: true, value: result.params || result.value };
    },
    applyParams(params) {
      if (!shell.isOpen?.() || shell.current?.id !== VARIANT_ID) {
        astro.showModels(VARIANT_ID);
      }
      shell.set?.('m1', params.m1);
      shell.set?.('m2', params.m2);
      shell.set?.('d', params.distance);
      shell.refreshReadouts?.();
    },
    async run({ params, runId, revision }) {
      const orbit = computeBinaryOrbit(params);
      shell.refreshReadouts?.();
      const measurements = {
        radius1: { value: orbit.radius1, unit: 'au', status: 'computed', method: 'center_of_mass', precision: 1e-9 },
        radius2: { value: orbit.radius2, unit: 'au', status: 'computed', method: 'center_of_mass', precision: 1e-9 },
        period: { value: orbit.period, unit: 's', status: 'computed', method: 'kepler_third_law', precision: 0.001 },
        angularVelocity: { value: orbit.angularVelocity, unit: 'rad/s', status: 'computed', method: 'common_angular_velocity', precision: 1e-15 },
        radiusRatio: { value: orbit.radiusRatio, unit: '1', status: 'computed', method: 'mass_ratio', precision: 1e-9 },
      };
      return {
        result: { ...orbit, runId, revision, provenance: 'client_simulation' },
        measurements,
      };
    },
    getMeasurements(run) {
      if (run.measurements && Object.keys(run.measurements).length) return run.measurements;
      const orbit = run.result || {};
      const item = (value, method) => ({ value, unit: method === 'period' ? 's' : 'au', method, precision: 1e-9, status: 'computed' });
      return {
        radius1: item(orbit.radius1 ?? orbit.radius1Au, 'center_of_mass'),
        radius2: item(orbit.radius2 ?? orbit.radius2Au, 'center_of_mass'),
        period: { value: orbit.period, unit: 's', method: 'kepler_third_law', precision: 0.001, status: 'computed' },
        angularVelocity: { value: orbit.angularVelocity, unit: 'rad/s', method: 'common_angular_velocity', precision: 1e-15, status: 'computed' },
        radiusRatio: { value: orbit.radiusRatio, unit: '1', method: 'mass_ratio', precision: 1e-9, status: 'computed' },
      };
    },
  });
  runtime.attach();
  window.__vepBinaryRuntime = runtime;
  return runtime;
}
