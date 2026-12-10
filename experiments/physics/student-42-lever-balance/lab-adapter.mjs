import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-42-lever-balance';
const api=()=>window.__vepLever;
const PARAM_FIELDS=["mode","xO","dL","dR","nL","kL","nR","kR","springOn","springK","springPhi","springForce","attach"];
function measurements(s){
  return {
    F1: measured(s.F1, 'N', 'nL*0.05*9.8', 0.001),
    F2: measured(s.F2, 'N', 'weights_or_spring_force', 0.001),
    l1: measured(s.l1, 'm', 'left_force_arm', 0.001),
    l2: measured(s.l2, 'm', 'right_force_arm_with_angle', 0.001),
    moment1: measured(s.moment1, 'N*m', 'F1*l1', 0.001),
    moment2: measured(s.moment2, 'N*m', 'F2*l2', 0.001),
    netTorque: measured(s.netTorque, 'N*m', 'full_weight_nut_load_torque', 0.001),
    theta: measured(s.theta, 'degree', 'lever_angle', 0.001),
    springBalanceForce: measured(s.springBalanceForce, 'N', 'force_required_for_level_balance', 0.001),
    balanced: measured(Number(s.balanced), 'flag', 'resting_and_not_at_stop（0/1 数值编码，布尔原值见 result.state）', 1),
    level: measured(Number(s.level), 'flag', 'balanced_within_1p5_degrees（0/1 数值编码，布尔原值见 result.state）', 1)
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
    autoBalance: () => api().autoBalance(),
    record: () => api().record(),
    clearData: () => api().clearData(),
  }
});
