import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-14-collision-momentum';
const api=()=>window.__vepCollision;
const PARAM_FIELDS=["m1","m2","v1","e","d","tilt","ideal","seed","speed"];
function measurements(s){
  return {
    pBefore: measured(s.pBefore, 'kg*m/s', 'photogate_momentum_before', 0.001, (s.pBefore) == null || !Number.isFinite(s.pBefore) ? 'UNAVAILABLE' : null),
    pAfter: measured(s.pAfter, 'kg*m/s', 'photogate_momentum_after', 0.001, (s.pAfter) == null || !Number.isFinite(s.pAfter) ? 'UNAVAILABLE' : null),
    momentumDeviation: measured(s.momentumDeviation, 'percent', 'momentum_after_vs_before', 0.001, (s.momentumDeviation) == null || !Number.isFinite(s.momentumDeviation) ? 'UNAVAILABLE' : null),
    ekBefore: measured(s.ekBefore, 'J', 'kinetic_energy_before', 0.001, (s.ekBefore) == null || !Number.isFinite(s.ekBefore) ? 'UNAVAILABLE' : null),
    ekAfter: measured(s.ekAfter, 'J', 'kinetic_energy_after', 0.001, (s.ekAfter) == null || !Number.isFinite(s.ekAfter) ? 'UNAVAILABLE' : null),
    kineticEnergyDeviation: measured(s.kineticEnergyDeviation, 'percent', 'kinetic_energy_change', 0.001, (s.kineticEnergyDeviation) == null || !Number.isFinite(s.kineticEnergyDeviation) ? 'UNAVAILABLE' : null),
    v1BeforeModel: measured(s.v1BeforeModel, 'm/s', 'pre_collision_model', 0.001),
    v2BeforeModel: measured(s.v2BeforeModel, 'm/s', 'pre_collision_model', 0.001),
    v1AfterModel: measured(s.v1AfterModel, 'm/s', 'post_collision_model', 0.001),
    v2AfterModel: measured(s.v2AfterModel, 'm/s', 'post_collision_model', 0.001),
    collisionTime: measured(s.collisionTime, 's', 'relative_time_after_air_release', 0.001, (s.collisionTime) == null || !Number.isFinite(s.collisionTime) ? 'UNAVAILABLE' : null),
    gateEventCount: measured(s.gateEvents.length, 'count', 'photogate_events', 1)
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
