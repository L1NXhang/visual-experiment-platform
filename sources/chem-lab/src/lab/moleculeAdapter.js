/** molecule-lab 正式 Agent API：严格目录结构 + 原子/轨道 + 已收录反应。 */
import { BY_SYM } from '../elements.js';
import { INORGANIC_REACTIONS as REACTIONS } from '../reactions.js';
import {
  INORGANIC_STRUCTURE_IDS,
  STRUCTURE_DISPLAY_MODES,
  ATOM_DISPLAY_MODES,
  REACTANT_STATES,
  inorganicGeomOf,
} from './catalog.js';
import { buildMoleculeCapability, ORBITAL_ID_LIST } from './capability-specs.js';
import {
  normalizeStructureDocument,
  structureSummary,
  structureMeasurements,
} from './structure.js';
import { mountLabCapability, measurementBundle, defaultsFromCapability } from './mount.js';

const CAPABILITY = buildMoleculeCapability();
const PARAM_NAMES = Object.keys(CAPABILITY.parameters);
const ROUTE_IDS = new Set(REACTIONS.map((route) => route.id));
const ORBITAL_SET = new Set(ORBITAL_ID_LIST);
let currentDocument = null;
let lastParams = defaultsFromCapability(CAPABILITY);
let temperatureExplicit = false;
let mounted = false;

class AdapterError extends Error {
  constructor(code, message, field = null, details = null) {
    super(message);
    this.code = code;
    this.field = field;
    this.details = details;
  }
}

function reactionApi() {
  if (!window.__moleculeReaction) throw new AdapterError('NOT_READY', '反应面板尚未初始化');
  return window.__moleculeReaction;
}

function atomState() {
  const state = window.__state;
  const view = window.__atomView;
  if (!state || !view || !state.element) return null;
  const selected = state.orbital ? `${state.orbital[0]}${'spdf'[state.orbital[1]]}` : 'auto';
  return {
    element: state.element.sym,
    mode: state.mode,
    orbital: selected,
    autoRotate: !!view.autoRotate,
  };
}

function syncAtomControls(state) {
  document.querySelectorAll('#view-mode button').forEach((button) => {
    button.classList.toggle('on', button.dataset.mode === state.mode);
  });
  const rotate = document.querySelector('#rot');
  if (rotate) rotate.checked = !!state.autoRotate;
}

function setAtom(params) {
  if (!window.__state || !window.__atomView) throw new AdapterError('NOT_READY', '原子视图尚未初始化');
  const element = BY_SYM[params.atomElement];
  if (!element) throw new AdapterError('UNSUPPORTED_ATOM', `不支持元素 ${params.atomElement}`, 'atomElement');
  if (params.orbital !== 'auto') {
    const [n, l] = parseOrbital(params.orbital);
    if (!element.config.some(([nn, ll]) => nn === n && ll === l)) {
      throw new AdapterError('UNSUPPORTED_ORBITAL',
        `${element.sym} 的电子排布中不存在亚层 ${params.orbital}`, 'orbital', {
          element: element.sym, orbital: params.orbital,
          available: ['auto', ...element.config.map(([nn, ll]) => `${nn}${'spdf'[ll]}`)],
        });
    }
  }
  if (window.__state.element.sym !== element.sym) {
    window.__state.element = element;
    window.__atomView.setElement(element);
  }
  const parsed = params.orbital === 'auto' ? null : parseOrbital(params.orbital);
  window.__state.orbital = parsed;
  window.__atomView.setOrbital(parsed);
  if (window.__state.mode !== params.atomMode) {
    window.__state.mode = params.atomMode;
    window.__atomView.setMode(params.atomMode);
  }
  window.__atomView.setAutoRotate(params.autoRotate);
  syncAtomControls({ mode: params.atomMode, autoRotate: params.autoRotate });
  window.__refreshAtomUI?.();
  window.__syncAtomControls?.();
}

function parseOrbital(id) {
  const match = /^([1-7])([spdf])$/.exec(id);
  if (!match || !ORBITAL_SET.has(id)) {
    throw new AdapterError('UNSUPPORTED_ORBITAL', `未知亚层 ${id}`, 'orbital', { allowed: [...ORBITAL_SET] });
  }
  return [Number(match[1]), 'spdf'.indexOf(match[2])];
}

function switchWorkspace(workspace) {
  if (workspace === 'atom') window.__switchTab?.('atom');
  else if (workspace === 'reaction') window.__switchTab?.('react');
  else window.__switchTab?.('explore');
}

function normalizeRaw(raw) {
  // 路线 ID 的“目录外”错误必须稳定为 UNSUPPORTED_STRUCTURE，而不是笼统的
  // INVALID_ENUM；在共享 schema 枚举检查之前执行。
  if (raw && raw.reactionId !== undefined && !ROUTE_IDS.has(raw.reactionId)) {
    return { ok: false, errors: [{
      field: 'reactionId', code: 'UNSUPPORTED_STRUCTURE',
      message: `反应路线 ${String(raw.reactionId)} 不在严格支持集合中`,
      details: { requestedId: raw.reactionId, allowedCount: ROUTE_IDS.size },
    }] };
  }
  if (raw && raw.structure !== undefined) {
    normalizeStructureDocument(raw.structure, 'inorganic', {
      allowedIds: INORGANIC_STRUCTURE_IDS,
      displayModes: STRUCTURE_DISPLAY_MODES,
    });
  }
  if (raw && raw.reactantStates !== undefined) validateReactantStates(raw.reactantStates, raw.reactionId);
  return { ok: true };
}

function validateReactantStates(states, reactionId) {
  if (!states || typeof states !== 'object' || Array.isArray(states)) {
    throw new AdapterError('INVALID_PARAMS', 'reactantStates 必须是对象', 'reactantStates');
  }
  if (!reactionId || !ROUTE_IDS.has(reactionId)) return;
  const route = REACTIONS.find((item) => item.id === reactionId);
  for (const [id, state] of Object.entries(states)) {
    if (!route.react.includes(id)) {
      throw new AdapterError('INVALID_REACTANT_REFERENCE',
        `${id} 不是路线 ${reactionId} 的反应物；不能添加悬空物态引用`, 'reactantStates', {
          reactionId, reactantId: id, allowedReactants: [...route.react],
        });
    }
    if (!REACTANT_STATES.includes(state)) {
      throw new AdapterError('UNSUPPORTED_REACTANT_STATE', `不支持物态 ${state}`, 'reactantStates', {
        allowed: [...REACTANT_STATES],
      });
    }
  }
}

function temperatureRange(route) {
  const [lo, hi] = route.cond.temp;
  const min = Math.min(-20, Math.floor(lo / 50) * 50);
  const max = Math.max(1200, Math.ceil(hi / 100) * 100);
  const step = max - min > 2000 ? 10 : 5;
  return { min, max, step };
}

function validateTemperatureForRoute(value, route) {
  const { min, max, step } = temperatureRange(route);
  if (value < min || value > max) {
    return { field: 'temperatureC', code: 'PARAM_OUT_OF_RANGE', min, max, step };
  }
  const quotient = (value - min) / step;
  if (Math.abs(quotient - Math.round(quotient)) > 1e-7) {
    return { field: 'temperatureC', code: 'PARAM_STEP_MISMATCH', min, max, step };
  }
  return null;
}

function validateParams(params, context) {
  const route = REACTIONS.find((item) => item.id === params.reactionId);
  if (!route) throw new AdapterError('UNSUPPORTED_STRUCTURE', `未收录反应 ${params.reactionId}`, 'reactionId');
  if (!temperatureExplicit) {
    const { min, step } = temperatureRange(route);
    params.temperatureC = min + Math.round((25 - min) / step) * step;
  }
  const temperatureError = validateTemperatureForRoute(params.temperatureC, route);
  if (temperatureError) {
    return { ok: false, errors: [{ ...temperatureError, message: '温度超出当前路线滑块范围或不符合步长' }] };
  }
  validateReactantStates(params.reactantStates, route.id);
  if (params.orbital !== 'auto') {
    const element = BY_SYM[params.atomElement];
    const [n, l] = parseOrbital(params.orbital);
    if (!element?.config.some(([nn, ll]) => nn === n && ll === l)) {
      return { ok: false, errors: [{
        field: 'orbital', code: 'UNSUPPORTED_ORBITAL',
        message: `${params.atomElement} 不存在亚层 ${params.orbital}`,
        details: { element: params.atomElement, orbital: params.orbital },
      }] };
    }
  }
  return { ok: true, value: params };
}

function applyParams(params) {
  // 先全部校验，再产生任何视觉副作用；切换路线会重置中立条件。
  const document = normalizeStructureDocument(params.structure, 'inorganic', {
    allowedIds: INORGANIC_STRUCTURE_IDS,
    displayModes: STRUCTURE_DISPLAY_MODES,
  });
  const currentReaction = reactionApi().getState();
  const routeChanged = currentReaction?.reactionId !== params.reactionId;
  if (routeChanged && params.workspace !== 'reaction') reactionApi().select(params.reactionId);
  switchWorkspace(params.workspace);
  if (params.workspace === 'structure') {
    window.__catalogStructureView.show(document);
    window.__catalogStructureView.setMode(params.displayMode);
    window.__catalogStructureView.setAutoRotate(params.autoRotate);
  } else if (params.workspace === 'atom') {
    setAtom(params);
  } else {
    if (routeChanged) reactionApi().select(params.reactionId);
    reactionApi().control('mode', params.displayMode);
    reactionApi().control('speed', params.speed);
    reactionApi().control('autoRotate', params.autoRotate);
  }
  if (params.workspace === 'reaction' || routeChanged) {
    if (routeChanged && params.workspace !== 'reaction') reactionApi().select(params.reactionId);
    reactionApi().setConditions({
      temperatureC: params.temperatureC,
      catalyst: params.catalyst,
      reactantStates: params.reactantStates || {},
    });
  }
  currentDocument = document;
  // 保留规范化请求参数用于 configure ACK 一致性；条件测量直接读取 UI 真实状态。
  lastParams = structuredClone(params);
}

function activeGeometry() {
  if (lastParams.workspace === 'structure') {
    if (currentDocument) return currentDocument;
    return normalizeStructureDocument(lastParams.structure, 'inorganic', {
      allowedIds: INORGANIC_STRUCTURE_IDS,
      displayModes: STRUCTURE_DISPLAY_MODES,
    });
  }
  if (lastParams.workspace === 'reaction') {
    const route = REACTIONS.find((item) => item.id === lastParams.reactionId);
    const id = route?.react?.[0];
    const geometry = id ? inorganicGeomOf(id) : null;
    if (geometry) {
      return normalizeStructureDocument({
        schemaVersion: 1, moleculeId: id,
      }, 'inorganic', { allowedIds: INORGANIC_STRUCTURE_IDS });
    }
  }
  // 原子工作台支持周期表全部元素；它不是“分子结构文档”，因此单独返回
  // 单原子测量，不借道受限分子 ID 集合。
  return null;
}

function emptyStructureMeasurements() {
  return {
    atomCount: 0, bondCount: 0, meanBondLengthPm: null, minBondLengthPm: null,
    maxBondLengthPm: null, maxRadiusAngstrom: 0, bondLengthsPm: [],
  };
}

function snapshot() {
  const reaction = reactionApi().getState();
  const atom = atomState();
  const document = activeGeometry();
  const structural = document ? structureMeasurements(document) : emptyStructureMeasurements();
  const route = REACTIONS.find((item) => item.id === lastParams.reactionId);
  const selectedOrbital = lastParams.orbital !== 'auto' && lastParams.atomMode === 'cloud' && atom
    ? BY_SYM[atom.element]?.config.find(([n, l]) => `${n}${'spdf'[l]}` === atom.orbital)?.[2]
    : null;
  const catalogView = window.__catalogStructureView;
  const activeWorkspace = window.__state?.tab === 'atom' ? 'atom'
    : window.__state?.tab === 'react' ? 'reaction'
      : window.__state?.tab === 'explore' && catalogView?.current ? 'structure' : null;
  return {
    params: structuredClone(lastParams),
    workspace: activeWorkspace,
    configuredWorkspace: lastParams.workspace,
    loadedStructure: currentDocument ? structureSummary(currentDocument) : null,
    displayState: {
      mode: activeWorkspace === 'atom' ? atom?.mode
        : activeWorkspace === 'reaction' ? reaction?.mode
          : catalogView?.mode || null,
      autoRotate: activeWorkspace === 'atom' ? atom?.autoRotate
        : activeWorkspace === 'reaction' ? reaction?.autoRotate
          : catalogView?.autoRotate ?? null,
    },
    structure: document ? structureSummary(document) : {
      schemaVersion: 1, moleculeId: lastParams.atomElement, atomCount: 1, bondCount: 0,
      atomIndices: null, bondIndices: null, atomicWorkspace: true,
    },
    structureMeasurements: structural,
    reaction: reaction ? {
      ...reaction,
      equation: route?.plain || null,
      requiredTemperatureRangeC: route?.cond?.temp || null,
      requiredCatalyst: route?.cond?.cat || null,
      requiredStates: route?.state || {},
      mechanismSteps: route?.micro || [],
    } : null,
    atom,
    selectedOrbitalElectrons: selectedOrbital ?? null,
    supported: {
      structures: INORGANIC_STRUCTURE_IDS.length,
      reactions: REACTIONS.length,
      orbitals: ORBITAL_ID_LIST.length,
    },
  };
}

function measurements() {
  const state = snapshot();
  const structural = state.structureMeasurements;
  const reaction = state.reaction;
  const values = {
    atomCount: lastParams.workspace === 'atom' ? 1 : structural.atomCount,
    bondCount: structural.bondCount,
    meanBondLengthPm: structural.meanBondLengthPm,
    minBondLengthPm: structural.minBondLengthPm,
    maxBondLengthPm: structural.maxBondLengthPm,
    maxRadiusAngstrom: lastParams.workspace === 'atom' ? 0 : structural.maxRadiusAngstrom,
    reactionProgress: reaction?.progress ?? 0,
    reactionTemperatureC: reaction?.temperatureC ?? lastParams.temperatureC,
    reactionConditionSatisfied: reaction ? Number(reaction.conditionSatisfied) : 0,
    selectedOrbitalElectrons: state.selectedOrbitalElectrons,
  };
  return measurementBundle(values, CAPABILITY.measurements, {
    meanBondLengthPm: 'mean(catalog_bond_lengths)',
    minBondLengthPm: 'min(catalog_bond_lengths)',
    maxBondLengthPm: 'max(catalog_bond_lengths)',
    maxRadiusAngstrom: 'max_atom_distance_to_selection_centroid',
    reactionProgress: 'reaction_animation_t_0_to_1_not_conversion',
    reactionConditionSatisfied: 'catalog_condition_predicate',
    selectedOrbitalElectrons: 'element_electron_configuration',
  });
}

async function run() {
  const state = snapshot();
  return {
    result: {
      ok: true,
      ...state,
      boundary: '目录几何与反应动画快照；progress 不是转化率，温度不是动力学参数。',
    },
    measurements: measurements(),
    warnings: ['结构测量来自页面既有教学几何；反应进度来自演示时钟。'],
  };
}

function actionState(commandResult = null) {
  const state = snapshot();
  return {
    ...(commandResult || {}),
    workspace: state.workspace,
    structure: state.structure,
    reaction: state.reaction,
    atom: state.atom,
    params: state.params,
    conditionSatisfied: state.reaction?.conditionSatisfied ?? false,
  };
}

export async function installMoleculeLabApi() {
  if (mounted) return window.__vepLabRuntime;
  mounted = true;
  await mountLabCapability(CAPABILITY, {
    validateRaw: normalizeRaw,
    inspectRaw(raw) {
      temperatureExplicit = Boolean(raw && Object.hasOwn(raw, 'temperatureC'));
    },
    validateParams,
    applyParams,
    run,
    getMeasurements() {
      return { values: measurements(), revision: window.__vepLabRuntime?.revision ?? 0 };
    },
    actions: {
      reset: () => {
        if (lastParams.workspace === 'reaction') reactionApi().control('reset');
        else if (lastParams.workspace === 'atom') setAtom(lastParams);
        else window.__catalogStructureView.show(currentDocument);
        return actionState();
      },
      play: () => {
        if (lastParams.workspace !== 'reaction') {
          throw new AdapterError('ACTION_NOT_AVAILABLE', 'play 仅适用于 reaction 工作台');
        }
        return actionState(reactionApi().control('play'));
      },
      pause: () => actionState(lastParams.workspace === 'reaction' ? reactionApi().control('pause') : {}),
      nextStep: () => {
        if (lastParams.workspace !== 'reaction') {
          throw new AdapterError('ACTION_NOT_AVAILABLE', 'nextStep 仅适用于 reaction 工作台');
        }
        return actionState(reactionApi().control('step'));
      },
      applyRequiredConditions: () => {
        const result = reactionApi().control('required');
        lastParams = {
          ...lastParams,
          temperatureC: result.temperatureC,
          catalyst: result.catalyst,
          reactantStates: { ...result.reactantStates },
        };
        return actionState(result);
      },
      loadStructure: (args) => {
        const document = normalizeStructureDocument(args.document, 'inorganic', {
          allowedIds: INORGANIC_STRUCTURE_IDS,
          displayModes: STRUCTURE_DISPLAY_MODES,
        });
        const next = {
          ...lastParams,
          workspace: 'structure',
          structure: args.document,
          displayMode: args.document.display?.mode || lastParams.displayMode,
        };
        applyParams(next);
        return actionState({ loaded: true, structure: structureSummary(document) });
      },
      selectReaction: (args) => {
        if (!ROUTE_IDS.has(args.reactionId)) {
          throw new AdapterError('UNSUPPORTED_STRUCTURE', `未收录反应 ${args.reactionId}`, 'reactionId', {
            allowedCount: ROUTE_IDS.size,
          });
        }
        const route = REACTIONS.find((item) => item.id === args.reactionId);
        const range = temperatureRange(route);
        const next = {
          ...lastParams,
          workspace: 'reaction',
          reactionId: args.reactionId,
          reactantStates: {},
          temperatureC: range.min + Math.round((25 - range.min) / range.step) * range.step,
        };
        validateReactantStates(next.reactantStates, args.reactionId);
        applyParams(next);
        return actionState({ loaded: true, reactionId: args.reactionId });
      },
      selectAtom: (args) => {
        if (!BY_SYM[args.element]) throw new AdapterError('UNSUPPORTED_ATOM', `未知元素 ${args.element}`);
        if (args.mode !== undefined && !ATOM_DISPLAY_MODES.includes(args.mode)) {
          throw new AdapterError('UNSUPPORTED_DISPLAY_MODE', `不支持原子显示模式 ${args.mode}`, 'mode', {
            allowed: [...ATOM_DISPLAY_MODES],
          });
        }
        if (args.orbital !== undefined && args.orbital !== 'auto') parseOrbital(args.orbital);
        const next = {
          ...lastParams,
          workspace: 'atom',
          atomElement: args.element,
          atomMode: args.mode || lastParams.atomMode,
          orbital: args.orbital || 'auto',
        };
        validateParams(next);
        applyParams(next);
        return actionState({ loaded: true, element: args.element });
      },
    },
  });

  window.__vepMoleculeLab = {
    getState: snapshot,
    getCatalog: () => ({
      structures: [...INORGANIC_STRUCTURE_IDS],
      reactions: REACTIONS.map((route) => route.id),
      elements: Object.keys(BY_SYM),
      orbitals: [...ORBITAL_ID_LIST],
      displayModes: [...STRUCTURE_DISPLAY_MODES],
      atomModes: [...ATOM_DISPLAY_MODES],
      reactantStates: [...REACTANT_STATES],
    }),
    getStructure: (id) => {
      if (!INORGANIC_STRUCTURE_IDS.includes(id)) {
        const error = new AdapterError('UNSUPPORTED_STRUCTURE', `不支持结构 ${id}`, 'moleculeId');
        throw error;
      }
      return inorganicGeomOf(id);
    },
    getRoute: (id) => {
      const route = REACTIONS.find((item) => item.id === id);
      if (!route) throw new AdapterError('UNSUPPORTED_STRUCTURE', `不支持路线 ${id}`);
      return route;
    },
    measure: (document) => {
      const normalized = normalizeStructureDocument(document, 'inorganic', {
        allowedIds: INORGANIC_STRUCTURE_IDS,
        displayModes: STRUCTURE_DISPLAY_MODES,
      });
      return { summary: structureSummary(normalized), measurements: structureMeasurements(normalized) };
    },
    capability: CAPABILITY,
    params: () => structuredClone(lastParams),
  };
}
