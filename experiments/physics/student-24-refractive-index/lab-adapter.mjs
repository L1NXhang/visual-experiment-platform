import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-24-refractive-index';
const api = () => window.__vepRefraction;
const mm = (s) => ({
  incidentAngleModel: measured(s.incidentAngle, 'degree', 'incident_ray_parameter', 0.1),
  refractedAngleModel: measured(s.refractedAngleModel, 'degree', 'snell_law_arcsin_sin_theta1/n', 0.1),
  refractedAngleFromPins: measured(s.measuredAngle, 'degree', 'P3P4_line_intersection_with_drawn_bb', 0.1, s.measuredIndexDegenerate ? 'DEGENERATE_ZERO_REFRACTED_ANGLE' : 'PINS_OR_CONSTRUCTION_INCOMPLETE'),
  refractiveIndexFromPins: measured(s.measuredIndex, 'ratio', 'sin_theta1/sin_theta2_from_pins', 0.001, s.measuredIndexDegenerate ? 'DEGENERATE_ZERO_REFRACTED_ANGLE' : 'PINS_OR_CONSTRUCTION_INCOMPLETE'),
  refractiveIndexMean: measured(s.recordedIndexMean, 'ratio', 'mean_recorded_experimental_groups', 0.001, s.recordedCount ? 'NONFINITE_RECORDED_INDEX' : 'NO_RECORDED_GROUPS'),
  lateralShiftModel: measured(s.lateralShiftMm, 'mm', 'glass_slab_lateral_displacement', 0.01),
  criticalAngle: measured(s.criticalAngle, 'degree', 'arcsin_1/n', 0.1),
  tirIncidentAngle: measured(s.tirAngle, 'degree', 'glass_to_air_incident_parameter', 0.1),
  recordedGroups: measured(s.recordedCount, 'count', 'recorded_refraction_groups', 1),
});
await mountCapabilityRuntime({
  experimentId: ID,
  applyParams(p) {
    api().setParams(p); const s = api().getState();
    for (const [k, v] of Object.entries(p)) {
      const key = { mode: 'mode', incidentAngle: 'incidentAngle', trueIndex: 'trueIndex', bbOffsetMm: 'bbOffsetMm', p4OffsetMm: 'p4OffsetMm', brickRotationDeg: 'brickRotationDeg', tirAngle: 'tirAngle' }[k] || k;
      if (s[key] !== v) { const e = new Error(`${k} 回读不一致：期望 ${v}，实际 ${s[key]}`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
    }
  },
  async run() { const s = api().getState(); return { result: { state: s, records: api().getRecords() }, measurements: mm(s), warnings: ['真实 Snell 模型角、插针作图反推角和已记录实验组分别返回；error 模式的 bb/P4 偏移会改变测量值。'] }; },
  getMeasurements() { const s = api().getState(); return { values: mm(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(), next_step: () => api().nextStep(),
    place_protractor_o: () => api().placeProtractor('O'), place_protractor_op: () => api().placeProtractor('Op'),
    record_measurement: () => api().recordMeasurement(),
  },
});
