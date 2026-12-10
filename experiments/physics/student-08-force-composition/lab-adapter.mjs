import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-08-force-composition';
const api=()=>window.__vepForceComposition;
const PARAM_FIELDS=["app","mode","step","F1","F2","theta","phi","Fp","phip","scale","ideal"];
function measurements(s){
  return {
    resultantForce: measured(s.resultantForce, 'N', 'vector_sum_or_single_force', 0.001),
    resultantAngle: measured(s.resultantAngle, 'rad', 'geometry_direction', 0.001),
    nodeX: measured(s.nodeX, 'm', 'equilibrium_node_x', 0.001),
    nodeY: measured(s.nodeY, 'm', 'equilibrium_node_y', 0.001),
    recordedF: measured(s.recordedF, 'N', 'recorded_resultant_from_measurements', 0.001, (s.recordedF) == null || !Number.isFinite(s.recordedF) ? 'UNAVAILABLE' : null),
    recordedFp: measured(s.recordedFp, 'N', 'recorded_single_force', 0.001, (s.recordedFp) == null || !Number.isFinite(s.recordedFp) ? 'UNAVAILABLE' : null),
    angleDifference: measured(s.angleDifference, 'degree', 'recorded_direction_difference', 0.001, (s.angleDifference) == null || !Number.isFinite(s.angleDifference) ? 'UNAVAILABLE' : null),
    relativeDeviation: measured(s.relativeDeviation, 'percent', 'recorded_F_vs_Fp', 0.001, (s.relativeDeviation) == null || !Number.isFinite(s.relativeDeviation) ? 'UNAVAILABLE' : null),
    trialCount: measured(s.trialCount, 'count', 'completed_trials', 1)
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
    pause: () => api().pause(),
    resume: () => api().resume(),
    reset: () => api().reset(),
    step: () => api().step(),
    aimAtO: () => api().aimAtO(),
    nextTrial: () => api().nextTrial(),
  }
});
