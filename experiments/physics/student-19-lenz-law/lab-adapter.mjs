import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-19-lenz-law';
const api = () => window.__vepLenz;
const mm = (s) => ({
  magneticFlux: measured(s.fluxMilliWb, 'mWb', 'magnetic_charge_flux_model', 0.001),
  fluxRate: measured(s.fluxRate, 'mWb/s', 'finite_difference_or_primary_circuit_model', 0.01),
  inducedEmf: measured(s.emf, 'V', '-N_dPhi_dt', 0.001),
  inducedCurrent: measured(s.currentMilliA, 'mA', 'coil_and_galvanometer_circuit', 0.001),
  primaryCurrent: measured(s.primaryCurrent, 'A', 'primary_solenoid_circuit', 0.01),
  ringForce: measured(s.ringForce, 'N', 'induced_current_magnet_force_model', 0.0001),
  recordedObservations: measured(s.recordedCount, 'count', 'precomputed_or_manual_semantic_records', 1),
});
await mountCapabilityRuntime({
  experimentId: ID,
  validateParams(p) {
    if (p.mode === 2 && (p.magnetStrength < 150 || p.magnetStrength > 450)) return { ok: false, errors: [{ field: 'magnetStrength', code: 'MAGNET_STRENGTH_OUT_OF_MODE_RANGE', message: '磁铁插入/拔出环节的等效磁荷范围为 150–450 A·m。' }] };
    if (p.mode === 4 && p.magnetStrength < 300) return { ok: false, errors: [{ field: 'magnetStrength', code: 'MAGNET_STRENGTH_OUT_OF_MODE_RANGE', message: '楞次环环节的等效磁荷范围为 300–900 A·m。' }] };
    return { ok: true, value: p };
  },
  applyParams(p) {
    api().setParams(p); const s = api().getState();
    for (const [k, v] of Object.entries(p)) {
      const key = { mode: 'mode', magnetStrength: 'magnetStrength', speed: 'speed' }[k] || k;
      if (s[key] !== v) { const e = new Error(`${k} 回读不一致`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
    }
  },
  async run() { const s = api().getState(); return { result: { state: s, records: api().getRecords() }, measurements: mm(s), warnings: ['方向符号由页面坐标和接线约定定义；应结合 fluxTrend/currentDirection/forceDirection 解释，而不是把正负号当作通用左右。'] }; },
  getMeasurements() { const s = api().getState(); return { values: mm(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(), pause: () => api().pause(), resume: () => api().resume(), step: () => api().step(),
    set_magnet_in: () => api().setMagnetPosition(1), set_magnet_out: () => api().setMagnetPosition(0),
    reverse_pole: () => api().reversePole(), close_switch: () => api().setSwitch(true), open_switch: () => api().setSwitch(false),
    increase_rheostat: () => api().bumpRheostat(-0.1), decrease_rheostat: () => api().bumpRheostat(0.1),
    insert_core: () => api().setCore(true), remove_core: () => api().setCore(false),
    select_closed_ring: () => api().setRing(true), select_open_ring: () => api().setRing(false),
    bring_magnet_near: () => api().setRingPosition(1), move_magnet_away: () => api().setRingPosition(0),
    record_observation: () => api().recordObservation(),
  },
});
