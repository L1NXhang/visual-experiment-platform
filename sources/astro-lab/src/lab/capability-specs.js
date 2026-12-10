// Single source of truth for solar-system M1-M9 Agent capabilities.
// The JSON files consumed by the portal registry are generated from these
// definitions; the browser adapter imports the same ranges and enums.

import { MODELS } from '../models/index.js';
import { PRESETS as M2_PRESETS } from '../models/m2.js';
import { SPEED_PRESETS } from '../models/m3.js';
import { R_SYNC } from '../models/m5.js';
import { PRESETS as M7_PRESETS } from '../models/m7.js';
import { BINARY_PARAM_SPECS } from '../physics/binaryOrbit.js';

export const EXPERIMENT_ID = 'physics.solar-system';
export const MODEL_IDS = Object.freeze(MODELS.map((model) => model.id));

const UNITS = Object.freeze({
  'M☉': 'solar_mass',
  'M⊕': 'earth_mass',
  au: 'au',
  km: 'km',
  h: 'h',
  '天': 'day',
  'km/s': 'km/s',
  '': 'dimensionless',
});

// Some legacy slider steps cannot represent the model's own presets/defaults
// (for example R=6371 km with step=100 anchored at 3000). These finer grids
// preserve every existing state value exactly; validation never rounds.
const STEP_OVERRIDES = Object.freeze({
  M2: { r: 1, T: 0.01, R: 1 },
  M3: { v: 0.01 },
  M5: { r: 1 },
  M7: { M: 0.001, R: 1, P: 0.01 },
});

const DESCRIPTIONS = Object.freeze({
  M1: {
    a: '椭圆轨道半长轴，单位 au；决定真实公转周期。',
    e: '离心率，0 为圆轨道；必须小于 1，本模型限制为 0–0.85。',
    dt: '第二定律中用于计算扫掠面积的等时间隔，单位 day。',
  },
  M2: {
    r: '卫星绕中心天体的轨道半径，单位 km，不是中心天体半径。',
    T: '卫星公转周期，单位 h。',
    R: '中心天体自身半径，单位 km；用于平均密度和黄金代换。',
  },
  M3: {
    v: '距地表约 127 km 处的初始切向发射速度，单位 km/s；只接受有限数值和声明网格。',
  },
  M4: {
    r1: '初始低圆轨道半径（距地心），单位 km。',
    r2: '目标高圆轨道半径（距地心），单位 km；必须严格大于 r1。',
  },
  M5: {
    r: '卫星圆轨道半径（距地心），单位 km；同步高度需再减去地球半径。',
    showLeo: '是否显示 300 km 高度的近地卫星对比。',
  },
  M6: {
    m1: '恒星 ① 质量，单位 solar_mass（M☉），不做 kg 隐式换算。',
    m2: '恒星 ② 质量，单位 solar_mass（M☉），不做 kg 隐式换算。',
    distance: '两星中心间距 d=r1+r2，不是任一单星绕质心的轨道半径。',
  },
  M7: {
    M: '行星质量，单位 earth_mass（M⊕）。',
    R: '行星赤道半径，单位 km。',
    P: '行星自转周期，单位 h；赤道离心加速度由该周期计算。',
  },
  M8: {
    b: '速度与光速之比 v/c，必须小于 1；0.99 是本模型上限。',
    M: '恒星质量，单位 solar_mass（M☉）；演化结局阈值沿用原模型：0.5、8、20 M☉。',
  },
  M9: {
    m1: '恒星 ① 质量，单位 solar_mass；line 构型要求三颗星质量完全相等。',
    m2: '恒星 ② 质量，单位 solar_mass；line 构型要求三颗星质量完全相等。',
    m3: '恒星 ③ 质量，单位 solar_mass；line 构型要求三颗星质量完全相等。',
    d: 'tri 为等边三角形边长，line 为相邻恒星间距，chaos 为随机初值尺度；chaos 中改 d 不重置当前积分，只调整视野并用于下一组初值。单位 au。',
    config: 'tri=拉格朗日三角形解；line=等质量等间距直线解；chaos=软化引力 RK4 数值积分。',
    seed: 'chaos 初值的 uint32 随机种子；相同质量、d、seed 产生相同初值。',
    frame: 'chaos 绘制参考系：cm=质心，star1/2/3=跟随指定恒星；不改变物理状态。',
    showForces: '是否显示各星所受引力/合力矢量；不影响积分和测量。',
  },
});

function numberParameter(id, control, variantId) {
  const override = STEP_OVERRIDES[variantId]?.[id];
  const unit = UNITS[control.unit ?? ''] ?? control.unit;
  return {
    type: 'number',
    unit,
    min: control.min,
    max: control.max,
    step: override ?? control.step,
    default: control.value,
    required: false,
    label: control.label,
    description: DESCRIPTIONS[variantId]?.[id]
      ?? `${control.label}；严格校验范围与步长，不做 clamp 或数字字符串转换。`,
  };
}

function commonParameters(model) {
  const parameters = {};
  for (const control of model.controls || []) {
    parameters[control.id] = numberParameter(control.id, control, model.id);
  }
  return parameters;
}

function measurement(unit, description, { nullable = false, precision = 1e-6, valueType = 'number', reasons } = {}) {
  return {
    unit,
    nullable,
    valueType,
    precision,
    description,
    ...(nullable ? { nullReasonCodes: reasons ?? ['NOT_APPLICABLE'] } : {}),
  };
}

function semantic(actionType, label, argsSchema = {}) {
  return { actionType, label, argsSchema };
}

const noArgs = Object.freeze({ type: 'object', additionalProperties: false, properties: {} });

const COMMON_ACTIONS = {
  reset: semantic('reset', '重置运动状态（保留已配置学习参数）', noArgs),
  pause: semantic('pause', '暂停模型动画/积分时钟', noArgs),
  resume: semantic('resume', '继续模型动画/积分时钟', noArgs),
};

function modelActions(variantId) {
  return {
    ...COMMON_ACTIONS,
    select_model: semantic('select', `显式加载并选择 ${variantId}`, {
      type: 'object', requiredKeys: ['model'], additionalProperties: false,
      properties: { model: { type: 'string', enum: [variantId] } },
    }),
  };
}

const UNIT_POLICY_STRICT = Object.freeze({
  objectForm: false,
  unitsObject: false,
  singleUnitObjectAmbiguous: false,
  implicitConversion: false,
  fieldSuffix: null,
});

const BOUNDARIES = {
  M1: {
    summary: '围绕太阳的开普勒椭圆轨道、等时间面积扫掠与 T²–a³ 关系；面积由解析面积速度计算。',
    assumptions: ['使用太阳 GM 与同一套 AU/day 常量。', '忽略行星间引力、相对论和轨道根数长期变化。', '测量不读取动画当前时刻。'],
    notSupported: ['任意中心天体质量或非开普勒扰动', '行星碰撞、卫星轨道或高精度星历', '把画面时间流速当作物理周期'],
  },
  M2: {
    summary: '由卫星圆轨道半径 r、周期 T 和中心天体半径 R 反推 GM、质量、平均密度与表面重力。',
    assumptions: ['卫星质量可忽略且做匀速圆周运动。', '中心天体为球体，R 为用于密度计算的半径。', 'r 是轨道半径而非中心天体半径。'],
    notSupported: ['椭圆轨道、卫星自身质量或潮汐作用', '直接选择任意真实天体数据库', 'km、h 与 SI 之外的自动单位换算'],
  },
  M3: {
    summary: '地球表面附近切向发射的二体数值轨迹与三个宇宙速度；轨迹使用固定 4 s 辛欧拉步长。',
    assumptions: ['发射点约为 1.02 个地球半径，忽略大气、地球自转和太阳引力。', '第三宇宙速度采用原模型的近似合成口径。', '轨道分类使用原模型的 0.02 km/s 近圆/抛物线容差。'],
    notSupported: ['任意发射方向、精确弹道导弹或太阳系星际轨道', '大气阻力、升力、火箭推进和质量变化', '任意数值积分步长选择'],
  },
  M4: {
    summary: '低圆轨道—霍曼式椭圆转移—高圆轨道的两次切向加速；速度、Δv 和转移时间由活力公式计算。',
    assumptions: ['r1、r2 均为距地心的轨道半径且 r2>r1。', '两次点火均为瞬时切向加速，忽略地球自转与大气。', 'burn2 只有在转移段到达远地点后才允许。'],
    notSupported: ['任意轨道倾角、非切向点火或多次变轨', '轨道 rendezvous、燃料质量与有限燃烧时间', 'r2<=r1 时自动交换或截断'],
  },
  M5: {
    summary: '由圆轨道周期公式计算卫星周期、高度、速度及与地球自转的同步条件，并可显示近地卫星对比。',
    assumptions: ['地球自转周期固定为 23.9345 h。', '轨道为圆轨道，地球半径采用 kit 中的 6371 km。', '同步判据沿用原模型：相对恒星日偏差小于 0.2%。'],
    notSupported: ['椭圆轨道、倾角或地面轨迹的精确预报', '任意行星自转参数', '把动画中的相对位置当作真实星下点预报'],
  },
  M6: {
    summary: '两颗恒星绕共同质心做匀速圆周运动；distance 必须是两星中心间距。',
    assumptions: ['忽略双星之外的天体、潮汐、质量交换、相对论与偏心率。', 'r1/r2 为质心轨道半径，r1+r2=distance。', 'period 使用真实物理秒；动画演示周期不参与测量。'],
    notSupported: ['单星轨道半径直接作为两星间距', '三星、椭圆轨道或质量随时间变化', '未声明单位的质量或距离自动换算'],
  },
  M7: {
    summary: '自转行星赤道处的引力加速度、离心加速度与有效重力，并计算两极重力和逃逸速度。',
    assumptions: ['R 为赤道半径，赤道离心项为 ω²R，两极为零。', '使用地球质量基准 ME 和 G；忽略扁率对引力场的高阶修正。', 'P 为正值自转周期。'],
    notSupported: ['任意纬度的离心矢量投影或非球形引力场', '逆向自转的符号差异（周期以正数给定）', '大气、潮汐和相对论修正'],
  },
  M8: {
    summary: '狭义相对论时间膨胀、长度收缩、史瓦西半径，以及按质量阈值给出的恒星演化结局。',
    assumptions: ['b=v/c 且 0≤b≤0.99；γ=1/√(1-b²)。', '史瓦西半径仅作尺度演示，不表示任意质量天体已经是黑洞。', '演化分类沿用原模型的简化质量阈值。'],
    notSupported: ['广义相对论完整轨道、动力学或黑洞吸积', '精确恒星寿命、金属量和质量损失', '把演化路径当作真实年代预测'],
  },
  M9: {
    summary: '三体的两种特殊解析构型（等边三角形、等质量直线）与带 0.08 au 软化长度的混沌 RK4 数值积分。',
    assumptions: ['tri 的 d 为三角形边长；line 为等质量、相邻间距 d 的直线解。', 'chaos 使用 au/M☉/年，初始质心静止，种子确定初值。', 'chaos 能量含软化势；自适应步长与动画速度不改变已完成的积分状态。', 'chaos 中修改 d 保持当前积分连续，仅扩大视野并用于下一组初值；修改质量或 seed 按原模型规则处理。'],
    notSupported: ['任意三星初始位置/速度文档或通用 N 体', 'line 构型下不等质量', '无软化的密近碰撞、相对论与精确长期星历'],
  },
};

function makeCapability(variantId, extra) {
  const model = MODELS.find((item) => item.id === variantId);
  return {
    experimentId: EXPERIMENT_ID,
    variantId,
    title: model.name,
    contractVersion: 1,
    protocolVersion: 1,
    actions: ['configure', 'run', 'getMeasurements'],
    ...extra,
    provenance: {
      kind: 'client_simulation',
      label: '客户端天体物理解析/数值模型',
      authority: 'client_report',
      observationUsesAnimationClock: false,
    },
    modelBoundary: BOUNDARIES[variantId],
  };
}

function buildM1(variantId) {
  return makeCapability('M1', {
    basicParameterFields: ['a', 'e', 'dt'],
    preferredMeasurements: ['periodSeconds', 'semiMinorAxisAu', 'perihelionDistanceAu', 'aphelionDistanceAu', 'perihelionSpeedKmS', 'aphelionSpeedKmS', 'sweptAreaAu2'],
    allowedActionTypes: ['configure_experiment', 'configure_and_run', 'run_experiment', 'select', 'reset', 'pause', 'resume'],
    semanticActions: modelActions(variantId),
    parameters: commonParameters(MODELS[0]),
    measurements: {
      periodSeconds: measurement('s', '由开普勒第三定律得到的真实物理周期。'),
      periodDays: measurement('day', '真实物理周期，单位 day。'),
      semiMinorAxisAu: measurement('au', 'b=a√(1-e²)。'),
      perihelionDistanceAu: measurement('au', '近日点距离 a(1-e)。'),
      aphelionDistanceAu: measurement('au', '远日点距离 a(1+e)。'),
      perihelionSpeedKmS: measurement('km/s', '近日点活力公式速度。'),
      aphelionSpeedKmS: measurement('km/s', '远日点活力公式速度。'),
      keplerThirdRatio: measurement('year2/au3', 'T²/a³，T 用儒略年、a 用 au。'),
      sweptAreaAu2: measurement('au2', '给定 dt 内由面积速度 πab/T 得到的扫掠面积。'),
      arealVelocityAu2PerSecond: measurement('au2/s', 'πab/T。'),
    },
    run: { kind: 'calculation', model: 'kepler_ellipse_and_equal_areas', immediate: true },
    unitPolicy: UNIT_POLICY_STRICT,
  });
}

function buildM2(variantId) {
  const parameters = commonParameters(MODELS[1]);
  return makeCapability('M2', {
    basicParameterFields: ['r', 'T', 'R'],
    preferredMeasurements: ['centralMassKg', 'gm', 'meanDensityKgM3', 'surfaceGravityMS2'],
    allowedActionTypes: ['configure_experiment', 'configure_and_run', 'run_experiment', 'select', 'reset', 'pause', 'resume'],
    semanticActions: modelActions(variantId),
    presets: M2_PRESETS.map(({ id, label, r, T, R }) => ({ id, label, params: { r, T, R } })),
    parameters,
    measurements: {
      centralMassKg: measurement('kg', 'M=4π²r³/(GT²)。', { precision: 1e12 }),
      gm: measurement('m3/s2', 'GM=4π²r³/T²。', { precision: 1e3 }),
      meanDensityKgM3: measurement('kg/m3', 'ρ=3M/(4πR³)。', { precision: 1 }),
      surfaceGravityMS2: measurement('m/s2', 'g=GM/R²。', { precision: 0.01 }),
      goldenGm: measurement('m3/s2', 'gR²，与 GM 相等的黄金代换校验值。', { precision: 1e3 }),
      periodHours: measurement('h', '输入周期 T 的回显。'),
    },
    run: { kind: 'calculation', model: 'central_mass_density_from_orbit', immediate: true },
    unitPolicy: UNIT_POLICY_STRICT,
  });
}

function buildM3(variantId) {
  return makeCapability('M3', {
    basicParameterFields: ['v'],
    preferredMeasurements: ['launchSpeedKmS', 'specificOrbitalEnergyMJKg', 'semiMajorAxisKm', 'maxRadiusKm', 'maxAltitudeKm'],
    allowedActionTypes: ['configure_experiment', 'configure_and_run', 'run_experiment', 'select', 'reset', 'pause', 'resume'],
    semanticActions: modelActions(variantId),
    presets: [
      { id: 'v1', label: '第一宇宙速度', params: { v: Number(SPEED_PRESETS.v1.toFixed(2)) } },
      { id: 'v2', label: '第二宇宙速度', params: { v: Number(SPEED_PRESETS.v2.toFixed(2)) } },
      { id: 'v3', label: '第三宇宙速度（近似）', params: { v: Number(SPEED_PRESETS.v3.toFixed(2)) } },
    ],
    parameters: commonParameters(MODELS[2]),
    measurements: {
      launchSpeedKmS: measurement('km/s', '初始切向速度。', { precision: 0.01 }),
      specificOrbitalEnergyMJKg: measurement('MJ/kg', 'ε=v²/2−GM/R0。', { precision: 0.01 }),
      semiMajorAxisKm: measurement('km', '束缚轨道由 a=−GM/(2ε) 得到；非束缚轨道为 null。', {
        nullable: true, reasons: ['UNBOUND_ORBIT'],
      }),
      maxRadiusKm: measurement('km', '数值轨迹中出现的最大地心距。', { precision: 1 }),
      maxAltitudeKm: measurement('km', '最大地心距减去地球平均半径。', { precision: 1 }),
      firstCosmicSpeedKmS: measurement('km/s', '模型常量 v1。', { precision: 0.01 }),
      secondCosmicSpeedKmS: measurement('km/s', '模型常量 v2。', { precision: 0.01 }),
      thirdCosmicSpeedKmS: measurement('km/s', '模型采用的近似 v3。', { precision: 0.01 }),
    },
    run: { kind: 'deterministic_simulation', model: 'earth_launch_symplectic_euler_snapshot', immediate: true },
    unitPolicy: UNIT_POLICY_STRICT,
  });
}

function buildM4(variantId) {
  return makeCapability('M4', {
    basicParameterFields: ['r1', 'r2'],
    preferredMeasurements: ['lowCircularSpeedMs', 'transferPeriapsisSpeedMs', 'transferApoapsisSpeedMs', 'highCircularSpeedMs', 'deltaV1Ms', 'deltaV2Ms', 'transferTimeSeconds'],
    allowedActionTypes: ['configure_experiment', 'configure_and_run', 'run_experiment', 'select', 'reset', 'pause', 'resume', 'experiment_action'],
    semanticActions: {
      ...modelActions('M4'),
      burn1: semantic('experiment_action', '近地点第一次切向加速（仅 c1 阶段）', noArgs),
      burn2: semantic('experiment_action', '远地点第二次切向圆化（仅转移段到达远地点后）', noArgs),
    },
    parameters: commonParameters(MODELS[3]),
    measurements: {
      lowCircularSpeedMs: measurement('m/s', 'v1=√(GM/r1)。', { precision: 0.001 }),
      highCircularSpeedMs: measurement('m/s', 'v2=√(GM/r2)。', { precision: 0.001 }),
      transferPeriapsisSpeedMs: measurement('m/s', '转移椭圆近地点速度。', { precision: 0.001 }),
      transferApoapsisSpeedMs: measurement('m/s', '转移椭圆远地点速度。', { precision: 0.001 }),
      deltaV1Ms: measurement('m/s', '第一次点火 Δv1=vp−v1。', { precision: 0.001 }),
      deltaV2Ms: measurement('m/s', '第二次点火 Δv2=v2−va。', { precision: 0.001 }),
      transferSemiMajorAxisKm: measurement('km', 'at=(r1+r2)/2。'),
      transferEccentricity: measurement('dimensionless', 'et=(r2−r1)/(r2+r1)。'),
      transferTimeSeconds: measurement('s', '转移椭圆半周期。'),
      currentSpeedMs: measurement('m/s', '当前阶段速度；属于当前数值状态快照（state_snapshot），不是仅由 r1/r2 推出的固定值。'),
    },
    run: { kind: 'calculation', model: 'hohmann_transfer_vis_viva', immediate: true },
    unitPolicy: UNIT_POLICY_STRICT,
  });
}

function buildM5(variantId) {
  const parameters = commonParameters(MODELS[4]);
  parameters.showLeo = {
    type: 'boolean', unit: 'dimensionless', default: true, required: false,
    label: '显示近地卫星对比', description: DESCRIPTIONS.M5.showLeo,
  };
  return makeCapability('M5', {
    basicParameterFields: ['r', 'showLeo'],
    preferredMeasurements: ['periodHours', 'heightKm', 'orbitalSpeedKmS', 'periodToRotationRatio', 'syncRadiusKm'],
    allowedActionTypes: ['configure_experiment', 'configure_and_run', 'run_experiment', 'select', 'reset', 'pause', 'resume'],
    semanticActions: modelActions(variantId),
    presets: [
      { id: 'sync', label: '一键同步轨道', params: { r: Math.round(R_SYNC) } },
    ],
    parameters,
    measurements: {
      periodHours: measurement('h', 'T=2π√(r³/GM)/3600。', { precision: 0.001 }),
      heightKm: measurement('km', 'h=r−R_EARTH/1000。', { precision: 1 }),
      orbitalSpeedKmS: measurement('km/s', 'v=√(GM/r)/1000。', { precision: 0.001 }),
      periodToRotationRatio: measurement('dimensionless', 'T/T_ROT。', { precision: 1e-6 }),
      syncRadiusKm: measurement('km', '由恒星日反解的同步轨道半径。', { precision: 1 }),
      leoPeriodHours: measurement('h', '300 km 高度近地卫星的周期。', { precision: 0.01 }),
      leoSpeedKmS: measurement('km/s', '近地卫星圆轨道速度。', { precision: 0.01 }),
      rotationPeriodHours: measurement('h', '模型固定的地球恒星日 23.9345 h。'),
    },
    run: { kind: 'calculation', model: 'geostationary_circular_orbit', immediate: true },
    unitPolicy: UNIT_POLICY_STRICT,
  });
}

function buildM6(variantId) {
  const parameters = {};
  for (const field of ['m1', 'm2']) {
    const spec = BINARY_PARAM_SPECS[field];
    parameters[field] = {
      type: 'number', unit: spec.unit, min: spec.min, max: spec.max, step: spec.step,
      default: spec.default, required: true, label: field === 'm1' ? '恒星 ① 质量' : '恒星 ② 质量',
      description: DESCRIPTIONS.M6[field],
    };
  }
  const distance = BINARY_PARAM_SPECS.distance;
  parameters.distance = {
    type: 'number', unit: distance.unit, min: distance.min, max: distance.max, step: distance.step,
    default: distance.default, required: true, aliases: ['d'], aliasConflict: 'reject_when_multiple',
    label: '两星中心间距 d', description: DESCRIPTIONS.M6.distance,
    distanceSemantics: {
      roleFields: ['distanceKind', 'distanceSemantics', 'distanceRole'],
      radiusFields: ['r1', 'r2', 'radius1', 'radius2', 'orbitalRadius1', 'orbitalRadius2'],
      allowedRoles: ['distance', 'separation', 'center_distance', 'centre_distance'],
    },
  };
  return makeCapability('M6', {
    basicParameterFields: ['m1', 'm2', 'distance'],
    preferredMeasurements: ['radius1', 'radius2', 'period', 'angularVelocity', 'radiusRatio'],
    allowedActionTypes: ['configure_experiment', 'configure_and_run', 'run_experiment', 'select', 'reset', 'pause', 'resume'],
    semanticActions: modelActions(variantId),
    parameters,
    measurements: {
      radius1: measurement('au', '恒星 ① 到共同质心的轨道半径。', { precision: 1e-9 }),
      radius2: measurement('au', '恒星 ② 到共同质心的轨道半径。', { precision: 1e-9 }),
      period: measurement('s', '双星真实物理周期，不是动画画面周期。', { precision: 0.001 }),
      angularVelocity: measurement('rad/s', '两颗星共同的角速度。', { precision: 1e-15 }),
      radiusRatio: measurement('dimensionless', 'radius1/radius2，等于 m2/m1。', { precision: 1e-9 }),
    },
    run: { kind: 'calculation', model: 'circular_two_body', immediate: true },
    unitPolicy: {
      objectForm: true, unitsObject: true, singleUnitObjectAmbiguous: true,
      implicitConversion: false, fieldSuffix: 'Unit', massFields: ['m1', 'm2'], lengthFields: ['distance'],
    },
  });
}

function buildM7(variantId) {
  return makeCapability('M7', {
    basicParameterFields: ['M', 'R', 'P'],
    preferredMeasurements: ['gravity0MS2', 'centrifugalAccelerationMS2', 'effectiveGravityMS2', 'centrifugalFraction', 'escapeSpeedMs'],
    allowedActionTypes: ['configure_experiment', 'configure_and_run', 'run_experiment', 'select', 'reset', 'pause', 'resume'],
    semanticActions: modelActions(variantId),
    presets: M7_PRESETS.map(({ id, label, M, R, P }) => ({ id, label, params: { M, R, P } })),
    parameters: commonParameters(MODELS[6]),
    measurements: {
      gravity0MS2: measurement('m/s2', '不自转时的 GM/R²。', { precision: 0.001 }),
      centrifugalAccelerationMS2: measurement('m/s2', '赤道离心加速度 ω²R。', { precision: 0.0001 }),
      effectiveGravityMS2: measurement('m/s2', '赤道有效重力 g0−ac。', { precision: 0.001 }),
      polarGravityMS2: measurement('m/s2', '两极有效重力，等于 g0。', { precision: 0.001 }),
      centrifugalFraction: measurement('percent', 'ac/g0×100。', { precision: 0.01 }),
      angularVelocityRadS: measurement('rad/s', 'ω=2π/(P×3600)。', { precision: 1e-12 }),
      escapeSpeedMs: measurement('m/s', '√(2GM/R)。', { precision: 1 }),
    },
    run: { kind: 'calculation', model: 'surface_effective_gravity', immediate: true },
    unitPolicy: UNIT_POLICY_STRICT,
  });
}

function buildM8(variantId) {
  return makeCapability('M8', {
    basicParameterFields: ['b', 'M'],
    preferredMeasurements: ['lorentzFactor', 'timeDilationFactor', 'lengthContractionRatio', 'schwarzschildRadiusKm'],
    allowedActionTypes: ['configure_experiment', 'configure_and_run', 'run_experiment', 'select', 'reset', 'pause', 'resume'],
    semanticActions: modelActions(variantId),
    parameters: commonParameters(MODELS[7]),
    measurements: {
      lorentzFactor: measurement('dimensionless', 'γ=1/√(1−b²)。', { precision: 1e-6 }),
      timeDilationFactor: measurement('dimensionless', '运动钟时间间隔/静止钟时间间隔，等于 γ。'),
      lengthContractionRatio: measurement('dimensionless', 'L/L0=1/γ。'),
      movingClockElapsedPerLabSecond: measurement('s', '静止钟每经过 1 s，运动钟经过 1/γ s。'),
      schwarzschildRadiusM: measurement('m', 'Rs=2GM/c²。', { precision: 1 }),
      schwarzschildRadiusKm: measurement('km', 'Rs/1000。', { precision: 0.01 }),
      stellarEndingCode: measurement('dimensionless', '简化演化结局编码：0=白矮星，1=中子星，2=黑洞。'),
      evolutionStageCount: measurement('count', '原模型演化路径中的阶段数。', { precision: 1 }),
    },
    run: { kind: 'calculation', model: 'special_relativity_and_stellar_thresholds', immediate: true },
    unitPolicy: UNIT_POLICY_STRICT,
  });
}

function buildM9(variantId) {
  const parameters = commonParameters(MODELS[8]);
  Object.assign(parameters, {
    config: {
      type: 'string', unit: 'dimensionless', enum: ['tri', 'line', 'chaos'], default: 'tri', required: false,
      enumLabels: { tri: '三角形解', line: '直线解', chaos: '混沌三体' },
      label: '三体构型', description: DESCRIPTIONS.M9.config,
    },
    seed: {
      type: 'integer', unit: 'uint32', min: 1, max: 4294967295, step: 1,
      default: 20261206, required: false, label: '混沌初值种子', description: DESCRIPTIONS.M9.seed,
    },
    frame: {
      type: 'string', unit: 'dimensionless', enum: ['cm', 'star1', 'star2', 'star3'], default: 'cm', required: false,
      label: '参考系', description: DESCRIPTIONS.M9.frame,
    },
    showForces: {
      type: 'boolean', unit: 'dimensionless', default: false, required: false,
      label: '显示引力矢量', description: DESCRIPTIONS.M9.showForces,
    },
  });
  return makeCapability('M9', {
    basicParameterFields: ['config', 'm1', 'm2', 'm3', 'd', 'seed'],
    preferredMeasurements: ['totalMassSolar', 'maxStarDistanceAu', 'centerOfMassSpeedAuPerYear', 'angularVelocityRadS', 'periodSeconds', 'simulationTimeYears', 'energyRelativeDrift'],
    allowedActionTypes: ['configure_experiment', 'configure_and_run', 'run_experiment', 'select', 'reset', 'pause', 'resume', 'experiment_action'],
    semanticActions: modelActions(variantId),
    parameters,
    measurements: {
      totalMassSolar: measurement('solar_mass', 'm1+m2+m3。'),
      maxStarDistanceAu: measurement('au', '解析构型为最大质心轨道半径；chaos 为当前数值状态中的最远离质心星距（state_snapshot）。'),
      centerOfMassSpeedAuPerYear: measurement('au/year', '质心速度；解析构型为 0，chaos 由当前数值状态计算（state_snapshot）。'),
      angularVelocityRadS: measurement('rad/s', '解析三星共同角速度；chaos 不适用。', {
        nullable: true, reasons: ['NOT_APPLICABLE_IN_CHAOS'],
      }),
      periodSeconds: measurement('s', '解析构型共同周期；chaos 不适用。', {
        nullable: true, reasons: ['NOT_APPLICABLE_IN_CHAOS'], precision: 0.001,
      }),
      star1RadiusAu: measurement('au', '解析构型恒星 ① 的质心轨道半径；chaos 不适用。', {
        nullable: true, reasons: ['NOT_APPLICABLE_IN_CHAOS'],
      }),
      star2RadiusAu: measurement('au', '解析构型恒星 ② 的质心轨道半径；chaos 不适用。', {
        nullable: true, reasons: ['NOT_APPLICABLE_IN_CHAOS'],
      }),
      star3RadiusAu: measurement('au', '解析构型恒星 ③ 的质心轨道半径；chaos 不适用。', {
        nullable: true, reasons: ['NOT_APPLICABLE_IN_CHAOS'],
      }),
      simulationTimeYears: measurement('year', 'chaos 当前积分时刻，属于数值状态快照；解析构型不适用。', {
        nullable: true, reasons: ['NOT_APPLICABLE_IN_ANALYTIC'],
      }),
      totalEnergy: measurement('solar_mass*au2/year2', 'chaos 当前含软化势的总能量，属于数值状态快照；解析构型不适用。', {
        nullable: true, reasons: ['NOT_APPLICABLE_IN_ANALYTIC'],
      }),
      energyRelativeDrift: measurement('dimensionless', 'chaos 相对初始能量的漂移，属于数值状态快照；解析构型不适用。', {
        nullable: true, reasons: ['NOT_APPLICABLE_IN_ANALYTIC'],
      }),
    },
    run: { kind: 'deterministic_simulation', model: 'three_body_analytic_or_rk4_snapshot', immediate: true },
    unitPolicy: UNIT_POLICY_STRICT,
  });
}

const BUILDERS = {
  M1: buildM1, M2: buildM2, M3: buildM3, M4: buildM4, M5: buildM5,
  M6: buildM6, M7: buildM7, M8: buildM8, M9: buildM9,
};

export const CAPABILITIES = Object.freeze(Object.fromEntries(
  MODEL_IDS.map((id) => [id, Object.freeze(BUILDERS[id](id))]),
));

export function getCapabilitySpec(variantId) {
  return CAPABILITIES[variantId] ?? null;
}
