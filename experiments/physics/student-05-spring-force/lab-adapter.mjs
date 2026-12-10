import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-05-spring-force';
const api=()=>window.__vepSpringForce;
const PARAM_FIELDS=["mode","k","massPerWeight","l0","xLimit","k2Ratio","origin","ideal","seed","n","speed"];
function measurements(s){
  return {
    force: measured(s.force, 'N', 'n*m1*g', 0.001),
    length: measured(s.length, 'm', 'equilibrium_spring_length', 0.001),
    extension: measured(s.extension, 'm', 'length_minus_l0', 0.001),
    trueExtension: measured(s.trueExtension, 'm', 'model_extension_relative_true_rest_length', 0.001),
    selfExtension: measured(s.selfExtension, 'm', 'm_spring*g/(2k)', 0.001),
    kFit: measured(s.kFit, 'N/m', 'Fx_least_squares', 0.001, (s.kFit) == null || !Number.isFinite(s.kFit) ? 'UNAVAILABLE' : null),
    bFit: measured(s.bFit, 'N', 'Fx_intercept', 0.001, (s.bFit) == null || !Number.isFinite(s.bFit) ? 'UNAVAILABLE' : null),
    r2: measured(s.r2, 'dimensionless', 'fit_goodness', 0.001, (s.r2) == null || !Number.isFinite(s.r2) ? 'UNAVAILABLE' : null),
    kTwo: measured(s.kTwo, 'N/m', 'two_far_points', 0.001, (s.kTwo) == null || !Number.isFinite(s.kTwo) ? 'UNAVAILABLE' : null),
    rowCount: measured(s.rowCount, 'count', 'recorded_rows', 1),
    overLimit: measured(Number(s.overLimit), 'flag', '当前总伸长是否超过弹性限度。（0/1 数值编码，布尔原值见 result.state）', 1)
  };
}
function verifyReadback(params,state){
  for(const key of PARAM_FIELDS){
    if(!Object.hasOwn(params,key))continue;
    const equal=state[key]===params[key];
    if(!equal){const error=new Error(`${key} 应用后回读不一致：期望 ${params[key]}，实际 ${state[key]}`);error.code='PARAM_APPLY_FAILED';throw error;}
  }
}
await mountCapabilityRuntime({
  experimentId:EXPERIMENT_ID,
  applyParams(params){const state=api().setParams(params);verifyReadback(params,state);},
  async run({params}){const state=api().getState();return {result:{params,state},warnings:Array.isArray(state.notes)?state.notes:['读数来自客户端模型；理论量由当前参数直接计算，不要求动画播放完成。']};},
  getMeasurements(){return {values:measurements(api().getState()),revision:window.__vepLabRuntime.revision};},
  actions:{
    reset: () => api().reset(),
    pause: () => api().pause(),
    resume: () => api().resume(),
    step: () => api().step(),
    addWeight: () => api().addWeight(),
    removeWeight: () => api().removeWeight(),
    record: () => api().record(),
  }
});
