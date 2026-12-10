import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-37-centripetal-force';
const api=()=>window.__vepCentripetal;
const PARAM_FIELDS=["mode","mA","rA","mB","rB","omega","ideal","speed"];
function measurements(s){
  return {
    forceA: measured(s.forceA, 'N', 'mA*omega2*rA', 0.001),
    forceB: measured(s.forceB, 'N', 'mB*omega2*rB', 0.001),
    measuredA: measured(s.measuredA, 'N', 'scale_reading_with_fluctuation', 0.001),
    measuredB: measured(s.measuredB, 'N', 'scale_reading_with_fluctuation', 0.001),
    speedA: measured(s.speedA, 'm/s', 'omega*rA', 0.001),
    speedB: measured(s.speedB, 'm/s', 'omega*rB', 0.001),
    accelerationA: measured(s.accelerationA, 'm/s^2', 'omega2*rA', 0.001),
    accelerationB: measured(s.accelerationB, 'm/s^2', 'omega2*rB', 0.001),
    fitSlope: measured(s.fitSlope, 'dimensionless', 'current_F_fit_slope', 0.001, (s.fitSlope) == null || !Number.isFinite(s.fitSlope) ? 'UNAVAILABLE' : null)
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
  validateParams(params){ return api().validate(params); },
  applyParams(params){const state=api().setParams(params);verifyReadback(params,state);},
  async run({params}){const state=api().getState();return {result:{params,state},warnings:Array.isArray(state.notes)?state.notes:['读数来自客户端模型；理论量由当前参数直接计算，不要求动画播放完成。']};},
  getMeasurements(){return {values:measurements(api().getState()),revision:window.__vepLabRuntime.revision};},
  actions:{
    reset: () => api().reset(),
    pause: () => api().pause(),
    resume: () => api().resume(),
    step: () => api().step(),
    record: () => api().record(),
  }
});
