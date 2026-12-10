import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-18-photoelectric-effect';
const api = () => window.__vepPhotoelectric;
const mm = (s) => ({
  voltage: measured(s.voltage, 'V', 'current_scan_voltage', 0.001),
  photocurrent: measured(s.photocurrent, 'uA', 'photon_energy_intensity_and_collection_probability', 0.0001),
  photonEnergy: measured(s.photonEnergy, 'eV', 'hc/lambda', 0.001),
  workFunction: measured(s.workFunction, 'eV', 'cathode_material_model', 0.001),
  stoppingVoltageModel: measured(s.stoppingVoltageModel, 'V', 'max(hc/lambda-W0,0)/e', 0.001, s.stoppingVoltageModel == null ? 'PHOTON_BELOW_WORK_FUNCTION' : null),
  saturationCurrentModel: measured(s.saturationCurrentModel, 'uA', 'quantum_efficiency_times_intensity', 0.001),
  stoppingVoltageDetected: measured(s.stoppingVoltageDetected, 'V', 'sqrt_I_extrapolation_or_threshold_fit_from_scan', 0.001, s.stoppingVoltageDetected == null ? 'SCAN_INCOMPLETE_OR_UNDETECTABLE' : null),
  planckConstantMeasured: measured(s.planckH, 'J*s', 'Uc_vs_nu_least_squares_slope_times_e', 1e-37, s.planckH == null ? 'INSUFFICIENT_COMPLETED_FREQUENCY_CURVES' : null),
  planckWorkFunctionFit: measured(s.planckW0, 'eV', 'Uc_nu_fit_intercept', 0.01, s.planckW0 == null ? 'INSUFFICIENT_COMPLETED_FREQUENCY_CURVES' : null),
  scanPoints: measured(s.scanPointCount, 'count', 'current_curve_recorded_points', 1),
});
await mountCapabilityRuntime({
  experimentId: ID,
  validateParams(p) {
    if (p.mode === 'planck' && p.scanRange !== 'fine') return { ok: false, errors: [{ field: 'scanRange', code: 'PLANCK_MODE_REQUIRES_FINE_SCAN', message: '普朗克常量测定环节使用 −2.5～+2.5 V 细扫。' }] };
    const maxVoltage = p.scanRange === 'fine' ? 2.5 : p.scanRange === 'full' ? 25 : 10;
    if (p.voltage < -2.5 || p.voltage > maxVoltage) return { ok: false, errors: [{ field: 'voltage', code: 'VOLTAGE_OUT_OF_SELECTED_SCAN_RANGE', message: `当前扫描范围要求电压位于 −2.5～+${maxVoltage} V；不会自动截断。`, details: { minVoltage: -2.5, maxVoltage, requested: p.voltage } }] };
    return { ok: true, value: p };
  },
  applyParams(p) {
    api().setParams(p); const s = api().getState();
    for (const [k, v] of Object.entries(p)) {
      const key = { nm: 'baseWavelength', inten: 'baseIntensity', cath: 'baseCathode', voltage: 'voltage' }[k] || k;
      if (s[key] !== v) { const e = new Error(`${k} 回读不一致：期望 ${v}，实际 ${s[key]}`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
    }
  },
  async run() { const s = api().getState(); return { result: { state: s, curves: api().getCurves() }, measurements: mm(s), warnings: ['光电流为客户端光电发射与收集概率模型；检测遏止电压和 h 只来自已生成扫描数据。'] }; },
  getMeasurements() { const s = api().getState(); return { values: mm(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(), record_point: () => api().recordPoint(),
    pause: () => api().pause(), resume: () => api().resume(), step: () => api().step(),
    complete_sweep: () => api().completeSweep(), fit_planck: () => api().fitPlanck(),
  },
});
