import { mountCapabilityRuntime, measured } from '../../../assets/lab-bridge/capability-runtime.js';
const EXPERIMENT_ID='physics.student-15-spring-oscillator';
const api=()=>window.__vepOscillator;
const PARAM_FIELDS=["mode","A","m","k","b","g","springMass","strobe","vec","speed"];
function measurements(s){
  return {
    period: measured(s.period, 's', '2pi/sqrt(k/m_eff-gamma2)', 0.001),
    omega: measured(s.omega, 'rad/s', 'sqrt(k/m_eff)', 0.001),
    gamma: measured(s.gamma, '1/s', 'b/(2m_eff)', 0.001),
    effectiveMass: measured(s.effectiveMass, 'kg', 'm+spring_mass/3', 0.001),
    equilibriumExtension: measured(s.equilibriumExtension, 'm', 'mg/k', 0.001),
    displacement: measured(s.displacement, 'm', 'damped_cosine_at_clock', 0.001),
    velocity: measured(s.velocity, 'm/s', 'analytic_velocity', 0.001),
    kineticEnergy: measured(s.kineticEnergy, 'J', '0.5m_eff*v2', 0.001),
    springPotential: measured(s.springPotential, 'J', 'relative_spring_potential', 0.001),
    rowCount: measured(s.rowCount, 'count', 'recorded_period_rows', 1)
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
    clearData: () => api().clearData(),
    startAutoMeasure: () => api().startAutoMeasure(),
  }
});
