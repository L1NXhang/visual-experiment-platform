import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-09-mechanical-energy';
const api=()=>window.__vepMechanicalEnergy;
const PARAM_FIELDS=["mode","mass","fric","hMax","n","ideal","seed","speed"];
function measurements(s){
  return {
    acceleration: measured(s.acceleration, 'm/s^2', 'G_minus_f/m', 0.001),
    fallTime: measured(s.fallTime, 's', 'sqrt_2h/a', 0.001),
    position: measured(s.position, 'm', 'current_drop', 0.001),
    velocity: measured(s.velocity, 'm/s', 'current_velocity', 0.001),
    fitSlope: measured(s.fitSlope, 'm^2/s^2/m', 'v2_h_fit_slope', 0.001, (s.fitSlope) == null || !Number.isFinite(s.fitSlope) ? 'UNAVAILABLE' : null),
    fitIntercept: measured(s.fitIntercept, 'm^2/s^2', 'v2_h_fit_intercept', 0.001, (s.fitIntercept) == null || !Number.isFinite(s.fitIntercept) ? 'UNAVAILABLE' : null),
    r2: measured(s.r2, 'dimensionless', 'fit_goodness', 0.001, (s.r2) == null || !Number.isFinite(s.r2) ? 'UNAVAILABLE' : null),
    energyLoss: measured(s.energyLoss, 'J', 'last_sample_dEp_minus_dEk', 0.001, (s.energyLoss) == null || !Number.isFinite(s.energyLoss) ? 'UNAVAILABLE' : null),
    countingPoints: measured(s.countingPoints, 'count', 'counting_points', 1)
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
  }
});
