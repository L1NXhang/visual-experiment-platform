import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-04-free-fall';
const api=()=>window.__vepFreeFall;
const PARAM_FIELDS=["mode","mass","height","g","dragForce","n","readMode","ideal","seed","speed"];
function measurements(s){
  return {
    accelerationModel: measured(s.accelerationModel, 'm/s^2', 'g_minus_F_over_m', 0.001, (s.accelerationModel) == null || !Number.isFinite(s.accelerationModel) ? 'UNAVAILABLE' : null),
    fallTime: measured(s.fallTime, 's', 'sqrt_2H/a', 0.001),
    position: measured(s.position, 'm', 'current_fall_distance', 0.001),
    velocity: measured(s.velocity, 'm/s', 'current_model_velocity', 0.001),
    time: measured(s.t, 's', 'simulation_clock', 0.001),
    accelerationByDifference: measured(s.accelerationByDifference, 'm/s^2', 'successive_differences', 0.001, (s.accelerationByDifference) == null || !Number.isFinite(s.accelerationByDifference) ? 'UNAVAILABLE' : null),
    accelerationByFit: measured(s.accelerationByFit, 'm/s^2', 'velocity_time_fit', 0.001, (s.accelerationByFit) == null || !Number.isFinite(s.accelerationByFit) ? 'UNAVAILABLE' : null),
    countingPoints: measured(s.countingPoints, 'count', 'counting_points', 1),
    segments: measured(s.segments, 'count', 'measured_segments', 1),
    timeStep: measured(s.timeStep, 's', 'n*0.02', 0.001),
    g: measured(s.g, 'm/s^2', '当地重力加速度参数，回读用于核对。', 0.001)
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
    measureNext: () => api().measureNext(),
  }
});
