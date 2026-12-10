import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-03-cart-velocity';
const api=()=>window.__vepCart;
const PARAM_FIELDS=["mode","hangerMass","theta","cartMass","mu","fric","n","ideal","seed","speed"];
function measurements(s){
  return {
    accelerationModel: measured(s.accelerationModel, 'm/s^2', 'force_model', 0.001, (s.accelerationModel) == null || !Number.isFinite(s.accelerationModel) ? 'UNAVAILABLE' : null),
    accelerationByDifference: measured(s.accelerationByDifference, 'm/s^2', 'successive_differences', 0.001, (s.accelerationByDifference) == null || !Number.isFinite(s.accelerationByDifference) ? 'UNAVAILABLE' : null),
    accelerationByFit: measured(s.accelerationByFit, 'm/s^2', 'velocity_time_fit', 0.001, (s.accelerationByFit) == null || !Number.isFinite(s.accelerationByFit) ? 'UNAVAILABLE' : null),
    position: measured(s.position, 'm', 'current_model_position', 0.001),
    velocity: measured(s.velocity, 'm/s', 'current_model_velocity', 0.001),
    time: measured(s.t, 's', 'simulation_clock', 0.001),
    countingPoints: measured(s.countingPoints, 'count', 'counting_point_selection', 1),
    segments: measured(s.segments, 'count', 'adjacent_point_spacings', 1),
    timeStep: measured(s.timeStep, 's', 'n*0.02', 0.001),
    totalTime: measured(s.totalTime, 's', 'precomputed_tape_duration', 0.001)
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
