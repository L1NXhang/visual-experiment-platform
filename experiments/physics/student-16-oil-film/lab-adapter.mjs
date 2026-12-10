import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const ID = 'physics.student-16-oil-film';
const api = () => window.__vepOilFilm;
const mm = (s) => ({
  dropSolutionVolume: measured(s.dropSolutionVolume, 'mL', '1/drops_per_mL', 1e-6),
  pureOleicVolume: measured(s.pureOleicVolume, 'm^3', 'concentration*drop_volume', 1e-12),
  modelFilmArea: measured(s.modelFilmArea, 'cm^2', 'seeded_outline_and_tray_clipping', 0.01),
  countedCells: measured(s.countedCells, 'count', 'half_cell_rounding', 1, s.countedCells == null ? 'FILM_NOT_COUNTED' : null),
  countedFilmArea: measured(s.countedFilmArea, 'cm^2', 'counted_cells_times_1cm2', 1, s.countedFilmArea == null ? 'FILM_NOT_COUNTED' : null),
  trialThickness: measured(s.trialThickness, 'm', 'pure_oleic_volume/counted_area', 1e-11, s.trialThickness == null ? 'NO_RECORDED_TRIAL' : null),
  averageThickness: measured(s.averageThickness, 'm', 'mean_recorded_trials', 1e-11, s.averageThickness == null ? 'NO_RECORDED_TRIAL' : null),
  trialCount: measured(s.trialCount, 'count', 'recorded_trials', 1),
});
await mountCapabilityRuntime({
  experimentId: ID,
  applyParams(p) {
    api().setParams(p); const s = api().getState();
    const map = { concentrationPercent: 'concentrationPercent', dropsPerML: 'dropsPerML', depthCm: 'depthCm', powderPercent: 'powderPercent', dropHeightCm: 'dropHeightCm' };
    for (const [k, actualKey] of Object.entries(map)) if (s[actualKey] !== p[k]) { const e = new Error(`${k} 回读不一致`); e.code = 'PARAM_APPLY_FAILED'; throw e; }
  },
  async run() { const s = api().getState(); return { result: { state: s, trials: api().getTrials() }, measurements: mm(s), warnings: ['modelFilmArea 是当前种子和展开条件下的模型参考值；countedFilmArea、trialThickness 与 averageThickness 只来自显式数格/记录。'] }; },
  getMeasurements() { const s = api().getState(); return { values: mm(s), revision: window.__vepLabRuntime.revision }; },
  actions: {
    reset: () => api().reset(), new_trial: () => api().newTrial(),
    pause: () => api().pause(), resume: () => api().resume(),
    count_cells: () => api().countCells(), record_trial: () => api().recordTrial(),
  },
});
