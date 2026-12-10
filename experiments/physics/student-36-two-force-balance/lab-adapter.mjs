import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-36-two-force-balance';
const api=()=>window.__vepTwoForce;
const PARAM_FIELDS=["mode","nL","nR","theta","cut","held"];
function measurements(s){
  return {
    forceLeft: measured(s.forceLeft, 'N', 'nL*0.05*9.8', 0.001),
    forceRight: measured(s.forceRight, 'N', 'nR*0.05*9.8', 0.001),
    netForce: measured(s.netForce, 'N', 'Fleft_minus_Fright', 0.001),
    acceleration: measured(s.acceleration, 'm/s^2', 'two_mass_card_model', 0.001),
    theta: measured(s.theta, 'degree', 'card_angle', 0.001),
    position: measured(s.x, 'm', 'card_horizontal_displacement', 0.001),
    balanced: measured(Number(s.balanced), 'flag', 'same_body_equal_opposite_collinear_at_rest（0/1 数值编码，布尔原值见 result.state）', 1)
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
    release: () => api().release(),
    record: () => api().record(),
  }
});
