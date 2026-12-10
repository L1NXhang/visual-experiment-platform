import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-21-transformer';
const api = () => window.__vepTransformer;
const mm = (s) => ({
  primaryVoltage: measured(s.primaryVoltage, 'V', 'primary_meter_rms', 0.01),
  secondaryVoltage: measured(s.secondaryVoltage, 'V', 'transformer_load_and_loss_model_rms', 0.001),
  secondaryMeterReading: measured(s.secondaryMeterReading, 'V', 'range_quantization_and_deterministic_error', s.secondaryResolution, s.secondaryOverRange ? 'SECONDARY_METER_OVER_RANGE' : 'POWER_OFF_OR_ZERO_READING'),
  primaryCurrent: measured(s.primaryCurrent, 'A', 'loaded_transformer_equivalent_model', 0.001),
  secondaryCurrent: measured(s.secondaryCurrent, 'A', 'secondary_load_model', 0.001),
  turnsRatio: measured(s.turnsRatio, 'ratio', 'n1/n2', 0.01),
  voltageRatio: measured(s.voltageRatio, 'ratio', 'U1/U2_meter_reading', 0.01, s.voltageRatio == null ? 'NO_VALID_SECONDARY_VOLTAGE' : null),
  idealSecondaryVoltage: measured(s.idealSecondaryVoltage, 'V', 'n2/n1*U1', 0.01),
  recordedRows: measured(s.rowCount, 'count', 'explicit_transformer_records', 1),
});
await mountCapabilityRuntime({
  experimentId: ID,
  validateParams(p) {
    if (p.mode !== 'core' && (p.source !== 'ac' || p.core !== 'closed')) return { ok: false, errors: [{ field: 'mode', code: 'CORE_SOURCE_LOCKED_IN_COMPARISON_MODE', message: 'n2/n1/u1 控制变量环节固定交流和闭合铁芯；仅 core 环节可改电源与铁芯。' }] };
    return { ok: true, value: p };
  },
  applyParams(p) {
    api().setParams(p); const s = api().getState();
    for (const [k, v] of Object.entries(p)) {
      const key = { n1: 'primaryTurns', n2: 'secondaryTurns', U1: 'inputVoltage', source: 'source', core: 'core', load: 'load', ideal: 'ideal', swapped: 'swapped', range: 'range' }[k] || k;
      if (s[key] !== v) { const e = new Error(`${k} 回读不一致：期望 ${v}，实际 ${s[key]}`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
    }
  },
  async run() { const s = api().getState(); return { result: { state: s, rows: api().getRows() }, measurements: mm(s), warnings: [s.source === 'dc' ? '直流稳态副线圈电压为 0；接通瞬态不作为交流 RMS 测量。' : 'U2 为当前模型 RMS，secondaryMeterReading 含量程量化与固定读数误差。'] }; },
  getMeasurements() { const s = api().getState(); return { values: mm(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(), power_on: () => api().setPower(true), power_off: () => api().setPower(false),
    pause: () => api().pause(), resume: () => api().resume(), step: () => api().step(),
    record_reading: () => api().recordReading(),
  },
});
