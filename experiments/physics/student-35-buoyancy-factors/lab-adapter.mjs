import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-35-buoyancy-factors';
const api=()=>window.__vepBuoyancy;
const PARAM_FIELDS=["mode","liquid","obj","shape","zeroed","attached","yb","speed"];
function measurements(s){
  return {
    force: measured(s.force, 'N', 'spring_scale_reading', 0.001),
    buoyancy: measured(s.buoyancy, 'N', 'G_minus_F_reading', 0.001),
    trueBuoyancy: measured(s.trueBuoyancy, 'N', 'rho_liquid_g_Vsub', 0.001),
    gravity: measured(s.gravity, 'N', 'rho_object_V_g', 0.001),
    depth: measured(s.depth, 'm', 'immersion_depth', 0.001),
    liquidHeight: measured(s.liquidHeight, 'm', 'displaced_volume_corrected_level', 0.001),
    displacedVolume: measured(s.displacedVolume, 'm^3', 'submerged_volume', 1e-8),
    submergedFraction: measured(s.submergedFraction, 'dimensionless', 'Vsub/Vobject', 0.001),
    steady: measured(Number(s.steady), 'flag', 'dynamics_settled（0/1 数值编码，布尔原值见 result.state）', 1),
    recordCount: measured(Object.values(s.records).reduce((a,b)=>a+b,0), 'count', 'current_mode_records', 1)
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
    refill: () => api().refill(),
  }
});
