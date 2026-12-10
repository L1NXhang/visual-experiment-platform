import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-39-resistance-motion';
const api=()=>window.__vepResistance;
const PARAM_FIELDS=["stage","mat","theta","mass","ideal","block","speed"];
function measurements(s){
  return {
    rampAcceleration: measured(s.rampAcceleration, 'm/s^2', 'g(sin_theta-mu_ramp_cos_theta)', 0.001),
    initialFlatSpeed: measured(s.initialFlatSpeed, 'm/s', 'sqrt(2a1L)', 0.001),
    horizontalDeceleration: measured(s.horizontalDeceleration, 'm/s^2', 'mu2*g', 0.001),
    stoppingDistance: measured(s.stoppingDistance, 'm', 'v0^2/(2a2)_or_board_limit', 0.001),
    frictionForce: measured(s.frictionForce, 'N', 'mu2*m*g', 0.001),
    endSpeed: measured(s.endSpeed, 'm/s', 'speed_at_board_or_stop', 0.001),
    blockDistance: measured(s.blockDistance, 'm', 'inertia_block_slide_after_impact', 0.001),
    position: measured(s.position, 'm', 'current_ramp_or_flat_distance', 0.001),
    velocity: measured(s.velocity, 'm/s', 'current_velocity', 0.001),
    hitsBoard: measured(Number(s.hitsBoard), 'flag', 'reaches_stop（0/1 数值编码，布尔原值见 result.state）', 1)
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
