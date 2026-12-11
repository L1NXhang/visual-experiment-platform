import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-40-atmospheric-pressure';
const api=()=>window.__vepAtmosphere;
const PARAM_FIELDS=["mode","cupWater","cupCard","cupTilt","cupPump","cupBell","torLiquid","torTilt","torDia","torLen","torLift","torAir","torAlt","torHole","magPump","magRadius","magPull"];
function measurements(s){
  return {
    atmosphericPressure: measured(s.atmosphericPressure, 'Pa', 'standard_atmosphere_or_altitude_or_bell', 1,
      s.atmosphericPressure == null || !Number.isFinite(s.atmosphericPressure) ? 'UNAVAILABLE' : null),
    waterPressure: measured(s.waterPressure, 'Pa', 'rho_water_g_hvertical', 1, (s.waterPressure) == null || !Number.isFinite(s.waterPressure) ? 'UNAVAILABLE' : null),
    requiredPressure: measured(s.requiredPressure, 'Pa', 'p_inside+p_water+p_card', 1, (s.requiredPressure) == null || !Number.isFinite(s.requiredPressure) ? 'UNAVAILABLE' : null),
    cardHeld: measured(Number(s.cardHeld), 'flag', 'pressure_support_check（0/1 数值编码，布尔原值见 result.state）', 1, (Number(s.cardHeld)) == null || !Number.isFinite(Number(s.cardHeld)) ? 'UNAVAILABLE' : null),
    liquidColumnHeight: measured(s.liquidColumnHeight, 'm', 'vertical_height_difference', 0.001, (s.liquidColumnHeight) == null || !Number.isFinite(s.liquidColumnHeight) ? 'UNAVAILABLE' : null),
    liquidColumnLength: measured(s.liquidColumnLength, 'm', 'along_tube_column_length', 0.001, (s.liquidColumnLength) == null || !Number.isFinite(s.liquidColumnLength) ? 'UNAVAILABLE' : null),
    measuredPressure: measured(s.measuredPressure, 'Pa', 'rho_liquid_g_h', 1, (s.measuredPressure) == null || !Number.isFinite(s.measuredPressure) ? 'UNAVAILABLE' : null),
    gasPressure: measured(s.gasPressure, 'Pa', 'trapped_air_pressure', 1, (s.gasPressure) == null || !Number.isFinite(s.gasPressure) ? 'UNAVAILABLE' : null),
    boilingPoint: measured(s.boilingPoint, 'degree_Celsius', 'antoine_equation', 0.001, (s.boilingPoint) == null || !Number.isFinite(s.boilingPoint) ? 'UNAVAILABLE' : null),
    internalPressure: measured(s.internalPressure, 'Pa', 'hemisphere_internal_pressure', 1, (s.internalPressure) == null || !Number.isFinite(s.internalPressure) ? 'UNAVAILABLE' : null),
    maxHoldingForce: measured(s.maxHoldingForce, 'N', '(p0-pin)*pi*R2', 0.001, (s.maxHoldingForce) == null || !Number.isFinite(s.maxHoldingForce) ? 'UNAVAILABLE' : null),
    appliedForce: measured(s.appliedForce, 'N', 'pull_fraction*16000', 0.001, (s.appliedForce) == null || !Number.isFinite(s.appliedForce) ? 'UNAVAILABLE' : null),
    pullsApart: measured(Number(s.pullsApart), 'flag', 'F_exceeds_holding_force（0/1 数值编码，布尔原值见 result.state）', 1, (Number(s.pullsApart)) == null || !Number.isFinite(Number(s.pullsApart)) ? 'UNAVAILABLE' : null)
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
    previous: () => api().previous(),
    record: () => api().record(),
  }
});
