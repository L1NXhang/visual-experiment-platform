import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-41-archimedes-principle';
const api=()=>window.__vepArchimedes;
const PARAM_FIELDS=["loweringDistance","obj","liquid","notFull","wet","residue","speed"];
function measurements(s){
  return {
    objectGravity: measured(s.objectGravity, 'N', 'rho_object_V_g', 0.001),
    measuredObjectGravity: measured(s.measuredObjectGravity, 'N', 'G_plus_water_error', 0.001),
    bucketGravity: measured(s.bucketGravity, 'N', '0.40N_plus_residue_error', 0.001),
    forceA: measured(s.forceA, 'N', 'Gtrue_minus_buoyancy', 0.001),
    forceB: measured(s.forceB, 'N', 'bucket_plus_displaced_water', 0.001),
    buoyancy: measured(s.buoyancy, 'N', 'Gmeasured_minus_FA', 0.001),
    displacedWaterGravity: measured(s.displacedWaterGravity, 'N', 'FB_minus_bucket_weight', 0.001),
    theoreticalBuoyancy: measured(s.theoreticalBuoyancy, 'N', 'rho_liquid_g_V', 0.001),
    displacedVolume: measured(s.displacedVolume, 'm^3', 'solved_immersed_volume', 1e-8),
    immersionDepth: measured(s.immersionDepth, 'm', 'level_minus_object_bottom', 0.001),
    overflowVolume: measured(s.overflowVolume, 'm^3', 'collected_overflow_volume', 1e-8),
    cupShortfall: measured(s.cupShortfall, 'm', 'spout_minus_current_level', 0.001),
    pressureUp: measured(s.pressureUp, 'N', 'liquid_pressure_on_lower_surface', 0.001),
    pressureDown: measured(s.pressureDown, 'N', 'liquid_pressure_on_upper_surface', 0.001)
  };
}
function verifyReadback(params,state){
  for(const key of PARAM_FIELDS){
    if(!Object.hasOwn(params,key))continue;
    const equal=key==='loweringDistance'?Math.abs(state[key]-params[key])<=1e-9:state[key]===params[key];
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
    refill: () => api().refill(),
  }
});
