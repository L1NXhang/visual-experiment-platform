import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-38-friction-factors';
const api=()=>window.__vepFriction;
const PARAM_FIELDS=["mode","surf","nW","orient","vPull","ideal"];
function measurements(s){
  return {
    springForce: measured(s.springForce, 'N', 'dynamic_spring_force', 0.001),
    friction: measured(s.friction, 'N', 'kinetic_or_static_friction_magnitude', 0.001),
    normalForce: measured(s.normalForce, 'N', '(0.2+nW*0.05)*9.8', 0.001),
    frictionModel: measured(s.frictionModel, 'N', 'mu*N', 0.001),
    maxStaticFriction: measured(s.maxStaticFriction, 'N', 'mu_s*N', 0.001),
    mass: measured(s.mass, 'kg', 'block_plus_weights', 0.001),
    mu: measured(s.mu, 'dimensionless', 'surface_mu', 0.001),
    contactArea: measured(s.contactArea, 'cm^2', 'orientation_contact_area', 1),
    steady: measured(Number(s.steady), 'flag', 'uniform_pull_and_stable_force', 0.001),
    velocity: measured(s.vBlock, 'm/s', 'block_velocity', 0.001)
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
    record: () => api().record(),
  }
});
