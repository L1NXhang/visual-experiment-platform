/**
 * 两个微观门户的能力规格。
 * scripts/gen-lab-capabilities.mjs 把本对象写成门户旁的 capabilities.v1.json；
 * 浏览器适配器直接使用同一对象，因此枚举不会与源码模型库漂移。
 */
import { ELEMENTS } from '../elements.js';
import { SUBSTANCES, INORGANIC_REACTIONS as REACTIONS } from '../reactions.js';
import { ORG_SUBSTANCES } from '../reactions-org.js';
import {
  INORGANIC_STRUCTURE_IDS,
  ORGANIC_MOLECULE_IDS,
  ORGANIC_ROUTE_IDS,
  STRUCTURE_DISPLAY_MODES,
  ORGANIC_DISPLAY_MODES,
  ATOM_DISPLAY_MODES,
  REACTANT_STATES,
  organicRouteOf,
} from './catalog.js';

const ORBITAL_IDS = [...new Set(ELEMENTS.flatMap((element) => (
  element.config.map(([n, l]) => `${n}${'spdf'[l]}`)
)))].sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b));

const action = (actionType, label, argsSchema = {}) => ({
  actionType, label, argsSchema,
});

const noArgs = {
  type: 'object', additionalProperties: false, properties: {},
};

function structureSchema(ids, modes, maxAtoms, maxBonds) {
  return {
    type: 'object',
    unit: 'dimensionless',
    requiredKeys: ['schemaVersion', 'moleculeId'],
    additionalProperties: false,
    maxProperties: 5,
    maxDepth: 5,
    maxJsonLength: 20000,
    properties: {
      schemaVersion: { type: 'integer', enum: [1] },
      moleculeId: { type: 'string', enum: [...ids] },
      atomIndices: {
        type: 'array', maxItems: maxAtoms,
        description: '可选的 0-based 原子下标；用于结构检查与测量，不删除原子、不改几何。',
        items: { type: 'integer', min: 0, max: maxAtoms - 1 },
      },
      bondIndices: {
        type: 'array', maxItems: maxBonds,
        description: '可选的 0-based 键下标；用于结构检查与测量，不新增或修改键。',
        items: { type: 'integer', min: 0, max: maxBonds - 1 },
      },
      display: {
        type: 'object', additionalProperties: false, maxProperties: 1,
        properties: { mode: { type: 'string', enum: [...modes] } },
      },
    },
  };
}

function structureParameter(ids, modes, defaults, maxAtoms, maxBonds) {
  return {
    ...structureSchema(ids, modes, maxAtoms, maxBonds),
    default: defaults,
    label: '受支持结构文档',
    description: '只能引用目录内 moleculeId 及该几何已有原子/键下标；不接受 atoms、bonds、坐标、元素替换或任意化学式。',
  };
}

const measurement = (unit, description, extra = {}) => ({
  unit,
  nullable: false,
  valueType: 'number',
  description,
  ...extra,
});

const noBondMeasurement = (description) => measurement('pm', description, {
  nullable: true,
  nullReasonCodes: ['NO_BONDS_IN_SELECTION'],
});

const commonBoundary = {
  assumptions: [
    '结构坐标来自页面既有文献键长/VSEPR 或教学近似几何，单位为 Å；测量按这些既有坐标计算。',
    '原子/键下标均为 0-based，选择下标只规定检查与测量范围，不修改结构。',
    '离子化合物、盐、混合物和聚合物条目按页面既有结构单元或重复单元解释，不把它们都当作独立共价分子。',
  ],
  notSupported: [
    '任意化学式、SMILES、坐标、元素替换、原子/键新增、键级修改或自定义分子构建',
    '目录外分子、自由探索中的临时推测结构、任意晶体结构或真实构象搜索',
    '任意 DOM/JavaScript/URL/selector 指令与自定义动画时长',
  ],
};

export function buildMoleculeCapability() {
  const elementIds = ELEMENTS.map((element) => element.sym);
  const elementLabels = Object.fromEntries(ELEMENTS.map((element) => [
    element.sym, `${element.sym} · ${element.zh}`,
  ]));
  const moleculeLabels = Object.fromEntries(INORGANIC_STRUCTURE_IDS.map((id) => {
    const substance = SUBSTANCES[id];
    return [id, substance ? `${substance.name} (${substance.formula})` : id];
  }));
  const reactionLabels = Object.fromEntries(REACTIONS.map((route) => [route.id, route.plain]));
  const document = structureSchema(INORGANIC_STRUCTURE_IDS, STRUCTURE_DISPLAY_MODES, 250, 300);

  return {
    experimentId: 'chemistry.micro.molecule-lab',
    title: '无机分子实验室',
    contractVersion: 1,
    protocolVersion: 1,
    actions: ['configure', 'run', 'getMeasurements'],
    allowedActionTypes: ['reset', 'resume', 'pause', 'step', 'experiment_action', 'select', 'apply_document'],
    basicParameterFields: ['workspace', 'structure', 'atomElement', 'atomMode', 'orbital', 'reactionId', 'temperatureC', 'catalyst', 'reactantStates', 'displayMode'],
    preferredMeasurements: ['atomCount', 'bondCount', 'meanBondLengthPm', 'maxBondLengthPm', 'maxRadiusAngstrom', 'reactionProgress'],
    parameters: {
      workspace: {
        type: 'string', unit: 'dimensionless', enum: ['structure', 'atom', 'reaction'], default: 'structure',
        label: '观察工作台',
        enumLabels: { structure: '分子结构', atom: '原子与轨道', reaction: '反应微观过程' },
      },
      structure: structureParameter(
        INORGANIC_STRUCTURE_IDS, STRUCTURE_DISPLAY_MODES,
        { schemaVersion: 1, moleculeId: 'H2O', display: { mode: 'ball' } }, 38, 37,
      ),
      atomElement: {
        type: 'string', unit: 'dimensionless',
        // 原子视图本身支持全部 118 元素；结构目录只含其中可检查几何的子集。
        // 这里仍开放全部元素，因为原子/轨道模式不依赖分子几何目录。
        enum: elementIds, default: 'C',
        label: '原子元素', enumLabels: elementLabels,
      },
      atomMode: {
        type: 'string', unit: 'dimensionless', enum: [...ATOM_DISPLAY_MODES], default: 'cloud',
        label: '原子显示模式',
        enumLabels: { cloud: '电子云', shell: '电子层', ball: '球棍/原子球' },
      },
      orbital: {
        type: 'string', unit: 'dimensionless', enum: ['auto', ...ORBITAL_IDS], default: 'auto',
        label: '亚层轨道',
        enumLabels: { auto: '最外层全部轨道' },
        description: '只接受该元素电子排布中实际存在的亚层；auto 表示最外层。',
      },
      reactionId: {
        type: 'string', unit: 'dimensionless', enum: REACTIONS.map((route) => route.id),
        default: REACTIONS[0].id, label: '已收录反应路线', enumLabels: reactionLabels,
        description: '仅加载既有反应库；不接受任意反应物、产物、方程式或条件。',
      },
      temperatureC: {
        type: 'number', unit: 'degC', min: -200, max: 5000, step: 5, default: 25,
        label: '反应演示温度',
        description: '全局覆盖既有反应滑块范围；具体路线是否满足由该路线登记区间判定，不会自动改成所需温度。',
      },
      catalyst: {
        type: 'boolean', unit: 'dimensionless', default: false,
        label: '是否加入当前路线登记的催化剂',
      },
      reactantStates: {
        type: 'object', unit: 'dimensionless', default: {}, maxProperties: 2, maxDepth: 2, maxJsonLength: 4000,
        additionalProperties: false,
        properties: Object.fromEntries([...new Set(REACTIONS.flatMap((route) => route.react))].map((id) => [
          id, { type: 'string', enum: [...REACTANT_STATES] },
        ])),
        label: '反应物物态映射',
        description: '只允许当前路线的反应物 ID；省略项沿用该路线标准物态。切换路线会恢复中立条件。',
      },
      displayMode: {
        type: 'string', unit: 'dimensionless', enum: [...STRUCTURE_DISPLAY_MODES], default: 'ball',
        label: '分子显示模式', enumLabels: { ball: '球棍', space: '空间填充' },
      },
      speed: {
        type: 'number', unit: 'x', min: 0.2, max: 3, step: 0.1, default: 1,
        label: '动画速度', description: '只影响演示播放，不影响结构测量。',
      },
      autoRotate: {
        type: 'boolean', unit: 'dimensionless', default: false, label: '自动旋转',
      },
    },
    semanticActions: {
      reset: action('reset', '重置当前视图或反应进度', noArgs),
      play: action('resume', '播放/继续反应动画', noArgs),
      pause: action('pause', '暂停反应动画', noArgs),
      nextStep: action('step', '前进到下一个教学阶段', noArgs),
      applyRequiredConditions: action('experiment_action', '按当前反应已登记条件配置温度、催化剂和物态', noArgs),
      loadStructure: action('apply_document', '加载目录内结构文档', {
        type: 'object', requiredKeys: ['document'], additionalProperties: false,
        properties: { document },
      }),
      selectReaction: action('select', '加载已收录反应路线', {
        type: 'object', requiredKeys: ['reactionId'], additionalProperties: false,
        properties: { reactionId: { type: 'string', enum: REACTIONS.map((route) => route.id) } },
      }),
      selectAtom: action('select', '选择元素、原子显示模式与亚层', {
        type: 'object', requiredKeys: ['element'], additionalProperties: false,
        properties: {
          element: { type: 'string', enum: elementIds },
          mode: { type: 'string', enum: [...ATOM_DISPLAY_MODES] },
          orbital: { type: 'string', enum: ['auto', ...ORBITAL_IDS] },
        },
      }),
    },
    measurements: {
      atomCount: measurement('count', '当前结构检查选择中的原子数。'),
      bondCount: measurement('count', '当前结构检查选择中的键数。'),
      meanBondLengthPm: noBondMeasurement('所选键的模型键长平均值，四舍五入到 0.1 pm。'),
      minBondLengthPm: noBondMeasurement('所选键的最短模型键长。'),
      maxBondLengthPm: noBondMeasurement('所选键的最长模型键长。'),
      maxRadiusAngstrom: measurement('angstrom', '所选原子相对其几何质心的最大距离。'),
      reactionProgress: measurement('dimensionless', '当前反应动画进度 0..1；不是反应转化率。'),
      reactionTemperatureC: measurement('degC', '当前反应演示温度；只影响热运动与条件判定。'),
      reactionConditionSatisfied: measurement('dimensionless', '当前温度、催化剂和反应物物态是否满足登记条件；1=满足，0=不满足。'),
      selectedOrbitalElectrons: measurement('electron', '显式选择且属于当前元素的亚层电子数；auto/非电子云模式下为空。', {
        nullable: true, nullReasonCodes: ['ORBITAL_NOT_EXPLICITLY_SELECTED'],
      }),
    },
    run: { kind: 'current_model_snapshot', model: 'catalog_structure_and_reaction_snapshot', immediate: true },
    provenance: {
      kind: 'client_simulation', label: '客户端目录几何与反应动画快照',
      authority: 'client_report', observationUsesAnimationClock: true,
      note: '结构测量来自目录坐标；反应进度和温度是演示状态，不是真实反应动力学或转化率。',
    },
    modelBoundary: {
      summary: '仅支持 239 个既有结构 ID、118 种元素的既有电子排布、19 个既有亚层和当前无机反应面板实际加载的 289 条已配平反应。',
      assumptions: commonBoundary.assumptions,
      notSupported: [
        ...commonBoundary.notSupported,
        '由 Agent 指定任意温度区间、目录外催化剂/物态字段或新路线；只能选择既有路线并在既有全局温度范围内调整条件。',
        '把反应动画进度、宏观现象或温度当作真实动力学、产率、转化率或实验测量。',
      ],
    },
    catalog: {
      structureIds: [...INORGANIC_STRUCTURE_IDS],
      reactionIds: REACTIONS.map((route) => route.id),
      atomElements: elementIds,
      orbitals: ['auto', ...ORBITAL_IDS],
      displayModes: [...STRUCTURE_DISPLAY_MODES],
      atomDisplayModes: [...ATOM_DISPLAY_MODES],
      structureDocument: 'schemaVersion=1 + moleculeId；可选 atomIndices/bondIndices/display.mode。',
    },
  };
}

export function buildOrganicCapability() {
  const moleculeLabels = Object.fromEntries(ORGANIC_MOLECULE_IDS.map((id) => {
    const meta = ORG_SUBSTANCES[id];
    return [id, meta ? `${meta.name} (${meta.formula})` : id];
  }));
  const routeLabels = Object.fromEntries(ORGANIC_ROUTE_IDS.map((id) => {
    const route = organicRouteOf(id);
    return [id, route ? route.plain : id];
  }));
  const reactantIds = [...new Set(ORGANIC_ROUTE_IDS.flatMap((id) => organicRouteOf(id).react))];
  const stateProperties = Object.fromEntries(reactantIds.map((id) => [
    id, { type: 'string', enum: [...REACTANT_STATES] },
  ]));
  const document = structureSchema(ORGANIC_MOLECULE_IDS, ORGANIC_DISPLAY_MODES, 250, 300);

  return {
    experimentId: 'chemistry.micro.organic-chemistry',
    title: '有机分子实验室',
    contractVersion: 1,
    protocolVersion: 1,
    actions: ['configure', 'run', 'getMeasurements'],
    allowedActionTypes: ['reset', 'resume', 'pause', 'step', 'experiment_action', 'select', 'apply_document'],
    basicParameterFields: ['workspace', 'structure', 'routeId', 'temperatureC', 'catalyst', 'reactantStates', 'displayMode'],
    preferredMeasurements: ['atomCount', 'bondCount', 'meanBondLengthPm', 'reactionProgress', 'conditionSatisfied', 'brokenBondCount', 'formedBondCount'],
    parameters: {
      workspace: {
        type: 'string', unit: 'dimensionless', enum: ['molecule', 'route'], default: 'molecule',
        label: '观察工作台', enumLabels: { molecule: '有机分子', route: '反应路线与机理' },
      },
      structure: structureParameter(
        ORGANIC_MOLECULE_IDS, ORGANIC_DISPLAY_MODES,
        { schemaVersion: 1, moleculeId: 'C2H6O', display: { mode: 'ball' } }, 38, 37,
      ),
      routeId: {
        type: 'string', unit: 'dimensionless', enum: [...ORGANIC_ROUTE_IDS], default: ORGANIC_ROUTE_IDS[0],
        label: '已支持反应路线', enumLabels: routeLabels,
        description: '仅 44 条教材反应；每条路线的反应物、产物、系数、条件与机理步骤均来自反应库。',
      },
      temperatureC: {
        type: 'number', unit: 'degC', min: -20, max: 1200, step: 5, default: 25,
        label: '演示温度',
        description: '全局声明基础范围；实际合法上下限与步长随当前路线滑块变化（最高 1200 ℃，大跨度时步长 10），由适配器按 routeId 精确校验。是否满足路线由登记温度区间判定。',
      },
      catalyst: {
        type: 'boolean', unit: 'dimensionless', default: false,
        label: '是否加入当前路线登记的催化剂',
        description: '路线不需要催化剂时该值不影响条件判定；不能指定目录外催化剂。',
      },
      reactantStates: {
        type: 'object', unit: 'dimensionless', default: {}, maxProperties: 2, maxDepth: 2, maxJsonLength: 4000,
        additionalProperties: false, properties: stateProperties,
        label: '反应物物态映射',
        description: '只允许当前路线的反应物 ID；值为 solid/liquid/gas/aq。省略的反应物沿用当前/标准物态，切换路线时先恢复该路线标准物态。',
      },
      displayMode: {
        type: 'string', unit: 'dimensionless', enum: [...ORGANIC_DISPLAY_MODES], default: 'ball',
        label: '显示模式', enumLabels: { ball: '球棍', space: '空间填充', skeleton: '骨架' },
      },
      speed: {
        type: 'number', unit: 'x', min: 0.2, max: 3, step: 0.1, default: 1,
        label: '动画速度', description: '只控制播放速度，不是反应速率常数。',
      },
      autoRotate: { type: 'boolean', unit: 'dimensionless', default: false, label: '自动旋转' },
    },
    semanticActions: {
      reset: action('reset', '重置当前分子视角或反应进度', noArgs),
      play: action('resume', '在条件满足且机理可推导时播放/继续', noArgs),
      pause: action('pause', '暂停机理动画', noArgs),
      nextStep: action('step', '前进到下一个机理/教学阶段', noArgs),
      applyRequiredConditions: action('experiment_action', '按当前路线登记条件配置温度、催化剂和物态', noArgs),
      loadStructure: action('apply_document', '加载目录内有机分子/重复单元文档', {
        type: 'object', requiredKeys: ['document'], additionalProperties: false,
        properties: { document },
      }),
      selectRoute: action('select', '加载已支持反应路线', {
        type: 'object', requiredKeys: ['routeId'], additionalProperties: false,
        properties: { routeId: { type: 'string', enum: [...ORGANIC_ROUTE_IDS] } },
      }),
    },
    measurements: {
      atomCount: measurement('count', '当前检查结构（选中分子，或路线的第一个反应物）的原子数。'),
      bondCount: measurement('count', '当前检查结构的键数。'),
      meanBondLengthPm: noBondMeasurement('当前检查结构的模型键长平均值。'),
      minBondLengthPm: noBondMeasurement('当前检查结构的最短键长。'),
      maxBondLengthPm: noBondMeasurement('当前检查结构的最长键长。'),
      maxRadiusAngstrom: measurement('angstrom', '当前检查结构原子相对质心的最大距离。'),
      reactionProgress: measurement('dimensionless', '机理动画进度 0..1，不是转化率。'),
      reactionTemperatureC: measurement('degC', '当前路线条件面板温度；分子工作台返回最近路线配置温度。'),
      conditionSatisfied: measurement('dimensionless', '温度、催化剂和物态是否满足当前路线；1=满足，0=不满足。'),
      mechanismStepIndex: measurement('step', '当前微观教学阶段索引：0 idle、1 approach、2 break、3 form、4 product。'),
      brokenBondCount: measurement('bond', '原子映射推导的断键事件数；未选择路线时为 0。'),
      formedBondCount: measurement('bond', '原子映射推导的成键事件数；未选择路线时为 0。'),
      bondOrderChangeCount: measurement('bond', '原子映射推导的键级变化数，不含苯环凯库勒画法差异。'),
      atomMappingComplete: measurement('dimensionless', '当前路线原子映射是否完整且守恒；1=是，0=否。'),
    },
    run: { kind: 'current_model_snapshot', model: 'catalog_organic_route_mechanism_snapshot', immediate: true },
    provenance: {
      kind: 'client_simulation', label: '客户端有机结构与教材路线机理动画',
      authority: 'client_report', observationUsesAnimationClock: true,
      note: '断键/成键来自目录几何与原子映射；自动映射不替代完整量子化学或真实反应动力学。',
    },
    modelBoundary: {
      summary: '仅支持 64 个有机分子/聚合物重复单元和 44 条既有路线；路线条件、三步文字说明与原子映射均有限枚举。',
      assumptions: [
        ...commonBoundary.assumptions,
        '机理步骤是教材级阶段说明；断键/成键由显式关键原子映射及同元素环境匹配推导。',
        '聚合物条目是带开放化合价的重复单元，不表示具有确定分子量的一条完整高分子链。',
      ],
      notSupported: [
        ...commonBoundary.notSupported,
        '任意有机合成、逆合成、路线组合、新反应物/产物/系数、自定义催化剂或给定题目中的新反应',
        '任意温度、压强、浓度、投料比、产率、反应速率、平衡或真实实验安全评估',
        '把自动原子映射当作唯一真实机理；不支持立体选择性、中间体全枚举或量子化学计算',
      ],
    },
    catalog: {
      moleculeIds: [...ORGANIC_MOLECULE_IDS],
      routeIds: [...ORGANIC_ROUTE_IDS],
      reactantStates: [...REACTANT_STATES],
      displayModes: [...ORGANIC_DISPLAY_MODES],
      routes: ORGANIC_ROUTE_IDS.map((id) => {
        const route = organicRouteOf(id);
        return {
          id,
          type: route.type,
          plain: route.plain,
          reactants: [...route.react],
          products: [...route.prod],
          coefficients: route.coef,
          condition: route.cond,
          requiredStates: route.state || {},
          mechanismSteps: [...(route.micro || [])],
          mechanismNote: route.mechNote || '',
          source: route.src || '',
        };
      }),
    },
  };
}

export const ORBITAL_ID_LIST = ORBITAL_IDS;
