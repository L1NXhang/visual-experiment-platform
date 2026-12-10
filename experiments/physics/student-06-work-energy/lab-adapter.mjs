import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-06-work-energy';
const api=()=>window.__vepWorkEnergy;
const PARAM_FIELDS=["stage","bands","x0","k","mPrime","s","cartMass","theta","mu","fric","n","readMode","ideal","seed","speed"];
function measurements(s){
  return {
    work: measured(s.work, 'J', 'elastic_or_gravity_work', 0.001, (s.work) == null || !Number.isFinite(s.work) ? 'UNAVAILABLE' : null),
    trueWork: measured(s.trueWork, 'J', 'net_force_work', 0.001, (s.trueWork) == null || !Number.isFinite(s.trueWork) ? 'UNAVAILABLE' : null),
    speedAfter: measured(s.speedAfter, 'm/s', 'tape_speed_or_fit_extrapolation', 0.001, (s.speedAfter) == null || !Number.isFinite(s.speedAfter) ? 'UNAVAILABLE' : null),
    speedSquared: measured(s.speedSquared, 'm^2/s^2', 'speed_after_squared', 0.001, (s.speedSquared) == null || !Number.isFinite(s.speedSquared) ? 'UNAVAILABLE' : null),
    kineticEnergy: measured(s.kineticEnergy, 'J', '0.5*m*v^2', 0.001, (s.kineticEnergy) == null || !Number.isFinite(s.kineticEnergy) ? 'UNAVAILABLE' : null),
    workEnergyDeviation: measured(s.workEnergyDeviation, 'percent', 'work_vs_kinetic_energy', 0.001, (s.workEnergyDeviation) == null || !Number.isFinite(s.workEnergyDeviation) ? 'UNAVAILABLE' : null),
    accelerationByFit: measured(s.accelerationByFit, 'm/s^2', 'velocity_time_fit', 0.001, (s.accelerationByFit) == null || !Number.isFinite(s.accelerationByFit) ? 'UNAVAILABLE' : null),
    position: measured(s.position, 'm', 'current_position', 0.001),
    velocity: measured(s.velocity, 'm/s', 'current_velocity', 0.001),
    countingPoints: measured(s.countingPoints, 'count', 'counting_points', 1),
    segments: measured(s.segments, 'count', 'measured_segments', 1)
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
    autoBalance: () => api().autoBalance(),
  }
});
