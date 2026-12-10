/** organic-chemistry 正式 Agent API：有限分子/路线、条件、机理步骤与测量。 */
import { ORG_REACTIONS } from '../reactions-org.js';
import { ORG_ALL_SUBSTANCES } from '../organicMech.js';
import {
  ORGANIC_MOLECULE_IDS,
  ORGANIC_ROUTE_IDS,
  ORGANIC_DISPLAY_MODES,
  REACTANT_STATES,
  organicStructureGeometry,
  organicRouteOf,
} from './catalog.js';
import { buildOrganicCapability } from './capability-specs.js';
import {
  normalizeStructureDocument,
  structureSummary,
  structureMeasurements,
} from './structure.js';
import { mountLabCapability, measurementBundle, defaultsFromCapability } from './mount.js';
import {
  routeConditionState,
  neutralStatesForRoute,
  mechanismSnapshot,
  routeDocument,
} from './organicModel.js';

const CAPABILITY = buildOrganicCapability();
const ROUTE_SET = new Set(ORGANIC_ROUTE_IDS);
let lastParams = defaultsFromCapability(CAPABILITY);
let currentDocument = null;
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

function model() {
  if (!window.__organicModel) throw new AdapterError('NOT_READY', '有机视图尚未挂载');
  return window.__organicModel;
}

function validateStates(states, routeId) {
  if (!states || typeof states !== 'object' || Array.isArray(states)) {
    throw new AdapterError('INVALID_PARAMS', 'reactantStates 必须是对象', 'reactantStates');
  }
  const route = routeId ? organicRouteOf(routeId) : null;
  for (const [id, state] of Object.entries(states)) {
    if (route && !route.react.includes(id)) {
      throw new AdapterError('INVALID_REACTANT_REFERENCE',
        `${id} 不是路线 ${routeId} 的反应物；拒绝悬空物态引用`, 'reactantStates', {
          routeId, reactantId: id, allowedReactants: [...route.react],
        });
    }
    if (!REACTANT_STATES.includes(state)) {
      throw new AdapterError('UNSUPPORTED_REACTANT_STATE', `不支持物态 ${state}`, 'reactantStates', {
        allowed: [...REACTANT_STATES],
      });
    }
  }
}

function normalizeRaw(raw) {
  if (raw && raw.routeId !== undefined && !ROUTE_SET.has(raw.routeId)) {
    return { ok: false, errors: [{
      field: 'routeId', code: 'UNSUPPORTED_STRUCTURE',
      message: `有机路线 ${String(raw.routeId)} 不在严格支持集合中；不虚构任意合成`,
      details: { requestedId: raw.routeId, allowedCount: ROUTE_SET.size },
    }] };
  }
  if (raw?.structure !== undefined) {
    normalizeStructureDocument(raw.structure, 'organic', {
      allowedIds: ORGANIC_MOLECULE_IDS,
      displayModes: ORGANIC_DISPLAY_MODES,
    });
  }
  if (raw?.reactantStates !== undefined) validateStates(raw.reactantStates, raw.routeId);
  return { ok: true };
}

function routeTemperatureRange(route) {
  const [lo, hi] = route.cond.temp;
  const min = Math.min(-20, Math.floor(lo / 50) * 50);
  const max = Math.max(1200, Math.ceil(hi / 100) * 100);
  const step = max - min > 2000 ? 10 : 5;
  return { min, max, step };
}

function validateParams(params) {
  if (!ROUTE_SET.has(params.routeId)) {
    return { ok: false, errors: [{
      field: 'routeId', code: 'UNSUPPORTED_STRUCTURE',
      message: `未收录路线 ${params.routeId}；不生成任意合成路线`,
      details: { requestedId: params.routeId, allowedCount: ROUTE_SET.size },
    }] };
  }
  const route = organicRouteOf(params.routeId);
  const range = routeTemperatureRange(route);
  if (!temperatureExplicit) {
    params.temperatureC = range.min + Math.round((25 - range.min) / range.step) * range.step;
  }
  if (params.temperatureC < range.min || params.temperatureC > range.max) {
    return { ok: false, errors: [{
      field: 'temperatureC', code: 'PARAM_OUT_OF_RANGE',
      message: `温度必须在当前路线滑块范围 ${range.min}..${range.max} ℃ 内`, details: range,
    }] };
  }
  const quotient = (params.temperatureC - range.min) / range.step;
  if (Math.abs(quotient - Math.round(quotient)) > 1e-7) {
    return { ok: false, errors: [{
      field: 'temperatureC', code: 'PARAM_STEP_MISMATCH', details: range,
    }] };
  }
  validateStates(params.reactantStates, params.routeId);
  return { ok: true, value: params };
}

function applyParams(params) {
  const document = normalizeStructureDocument(params.structure, 'organic', {
    allowedIds: ORGANIC_MOLECULE_IDS,
    displayModes: ORGANIC_DISPLAY_MODES,
  });
  const previousRoute = model().getState()?.selectedRoute;
  if (params.workspace === 'molecule') {
    model().selectMolecule(params.structure.moleculeId);
  } else {
    if (previousRoute !== params.routeId) model().selectRoute(params.routeId);
    // 无论是否切换路线，都以该路线标准物态为底，再覆盖本次显式值。
    // 不能在切路线时清空 params.reactantStates，否则调用方参数会丢失。
    model().setConditions({
      temperatureC: params.temperatureC,
      catalyst: params.catalyst,
      reactantStates: {
        ...neutralStatesForRoute(organicRouteOf(params.routeId)),
        ...(params.reactantStates || {}),
      },
    });
  }
  model().control('mode', params.displayMode);
  model().control('speed', params.speed);
  model().control('autoRotate', params.autoRotate);
  currentDocument = document;
  lastParams = structuredClone(params);
}

function inspectionDocument() {
  if (lastParams.workspace === 'molecule') {
    if (currentDocument) return currentDocument;
    return normalizeStructureDocument(lastParams.structure, 'organic', {
      allowedIds: ORGANIC_MOLECULE_IDS,
      displayModes: ORGANIC_DISPLAY_MODES,
    });
  }
  const route = organicRouteOf(lastParams.routeId);
  const firstReactant = route?.react?.[0];
  if (firstReactant && organicStructureGeometry(firstReactant)) {
    return normalizeStructureDocument({ schemaVersion: 1, moleculeId: firstReactant }, 'organic', {
      allowedIds: ORGANIC_MOLECULE_IDS,
      displayModes: ORGANIC_DISPLAY_MODES,
    });
  }
  // 无机反应物（如 NaOH、Br2）不属于有机分子目录；用当前目录中第一条
  // 有机反应物作为结构测量对象，并在 result.measurementTarget 明确标注。
  const organicReactant = route?.react?.find((id) => organicStructureGeometry(id));
  if (organicReactant) {
    return normalizeStructureDocument({ schemaVersion: 1, moleculeId: organicReactant }, 'organic', {
      allowedIds: ORGANIC_MOLECULE_IDS,
      displayModes: ORGANIC_DISPLAY_MODES,
    });
  }
  return currentDocument;
}

function snapshot() {
  const state = model().getState();
  const route = organicRouteOf(lastParams.routeId);
  const document = inspectionDocument();
  const structural = document
    ? structureMeasurements(document)
    : { atomCount: 0, bondCount: 0, meanBondLengthPm: null, minBondLengthPm: null, maxBondLengthPm: null, maxRadiusAngstrom: 0 };
  const routeLoaded = lastParams.workspace === 'route' && Boolean(state?.selectedRoute);
  const condition = routeConditionState(routeLoaded ? route : null, {
    temperatureC: state?.condition?.temperatureC ?? lastParams.temperatureC,
    catalyst: state?.condition?.catalyst ?? lastParams.catalyst,
    reactantStates: state?.condition?.reactantStates || lastParams.reactantStates,
  });
  const mech = routeLoaded
    ? mechanismSnapshot(model().mechanism() || state?.mechanism)
    : mechanismSnapshot(null);
  const stageIndex = { idle: 0, approach: 1, break: 2, form: 3, product: 4 }[state?.stage || 'idle'] ?? 0;
  return {
    params: structuredClone(lastParams),
    workspace: state?.pane === 'rx' ? 'route' : state?.pane === 'mol' ? 'molecule' : null,
    configuredWorkspace: lastParams.workspace,
    loadedStructure: lastParams.workspace === 'molecule' && currentDocument
      ? structureSummary(currentDocument) : null,
    measurementTarget: document?.moleculeId || null,
    structure: document ? structureSummary(document) : null,
    structureMeasurements: structural,
    route: routeDocument(route),
    condition,
    state,
    mechanism: mech,
    mechanismStepIndex: stageIndex,
    measurements: {
      atomCount: structural.atomCount,
      bondCount: structural.bondCount,
      meanBondLengthPm: structural.meanBondLengthPm,
      minBondLengthPm: structural.minBondLengthPm,
      maxBondLengthPm: structural.maxBondLengthPm,
      maxRadiusAngstrom: structural.maxRadiusAngstrom,
      reactionProgress: state?.progress || 0,
      reactionTemperatureC: state?.condition?.temperatureC ?? lastParams.temperatureC,
      conditionSatisfied: Number(state?.condition?.satisfied ?? condition.satisfied),
      mechanismStepIndex: stageIndex,
      brokenBondCount: mech.counts.broken,
      formedBondCount: mech.counts.formed,
      bondOrderChangeCount: mech.counts.changed,
      atomMappingComplete: Number(mech.ok && mech.balanced),
    },
  };
}

function measurements() {
  const state = snapshot();
  return measurementBundle(state.measurements, CAPABILITY.measurements, {
    meanBondLengthPm: 'mean(catalog_bond_lengths_of_measurement_target)',
    minBondLengthPm: 'min(catalog_bond_lengths_of_measurement_target)',
    maxBondLengthPm: 'max(catalog_bond_lengths_of_measurement_target)',
    maxRadiusAngstrom: 'max_atom_distance_to_centroid',
    reactionProgress: 'mechanism_animation_t_0_to_1_not_conversion',
    conditionSatisfied: 'route_condition_predicate',
    mechanismStepIndex: 'idle0_approach1_break2_form3_product4',
    atomMappingComplete: 'mechanism_mapping_and_balance',
  });
}

async function run() {
  const state = snapshot();
  return {
    result: {
      ok: true,
      ...state,
      boundary: '仅目录分子与教材路线；mechanism 为原子映射/断键成键证据，不是任意合成能力。',
    },
    measurements: measurements(),
    warnings: ['机理动画进度不是反应转化率；自动原子映射不代表唯一真实反应路径。'],
  };
}

function actionState(extra = {}) {
  const state = snapshot();
  return {
    ...extra,
    workspace: state.workspace,
    measurementTarget: state.measurementTarget,
    structure: state.structure,
    condition: state.condition,
    state: state.state,
    mechanism: state.mechanism,
  };
}

export async function installOrganicLabApi() {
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
        model().control('reset');
        return actionState();
      },
      play: () => {
        if (lastParams.workspace !== 'route') {
          throw new AdapterError('ACTION_NOT_AVAILABLE', 'play 仅适用于 route 工作台');
        }
        return actionState(model().control('play'));
      },
      pause: () => actionState(lastParams.workspace === 'route' ? model().control('pause') : {}),
      nextStep: () => {
        if (lastParams.workspace !== 'route') {
          throw new AdapterError('ACTION_NOT_AVAILABLE', 'nextStep 仅适用于 route 工作台');
        }
        return actionState(model().control('step'));
      },
      applyRequiredConditions: () => {
        if (lastParams.workspace !== 'route') {
          const next = { ...lastParams, workspace: 'route' };
          applyParams(next);
          lastParams = next;
        }
        const result = model().control('required');
        lastParams = {
          ...lastParams,
          temperatureC: result.condition.temperatureC,
          catalyst: result.condition.catalyst,
          reactantStates: { ...result.condition.reactantStates },
        };
        return actionState(result);
      },
      loadStructure: (args) => {
        const document = normalizeStructureDocument(args.document, 'organic', {
          allowedIds: ORGANIC_MOLECULE_IDS,
          displayModes: ORGANIC_DISPLAY_MODES,
        });
        const next = {
          ...lastParams,
          workspace: 'molecule',
          structure: args.document,
          displayMode: args.document.display?.mode || lastParams.displayMode,
        };
        applyParams(next);
        return actionState({ loaded: true, structure: structureSummary(document) });
      },
      selectRoute: (args) => {
        if (!ROUTE_SET.has(args.routeId)) {
          throw new AdapterError('UNSUPPORTED_STRUCTURE',
            `路线 ${args.routeId} 不在支持集合；不虚构任意合成`, 'routeId', {
              requestedId: args.routeId, allowedCount: ROUTE_SET.size,
            });
        }
        const range = routeTemperatureRange(organicRouteOf(args.routeId));
        const next = {
          ...lastParams,
          workspace: 'route',
          routeId: args.routeId,
          reactantStates: {},
          temperatureC: range.min + Math.round((25 - range.min) / range.step) * range.step,
        };
        applyParams(next);
        return actionState({ loaded: true, route: routeDocument(organicRouteOf(args.routeId)) });
      },
    },
  });

  window.__vepOrganicLab = {
    getState: snapshot,
    getCatalog: () => ({
      molecules: [...ORGANIC_MOLECULE_IDS],
      routes: ORGANIC_ROUTE_IDS.map((id) => routeDocument(organicRouteOf(id))),
      reactantStates: [...REACTANT_STATES],
      displayModes: [...ORGANIC_DISPLAY_MODES],
    }),
    getMolecule: (id) => {
      if (!ORGANIC_MOLECULE_IDS.includes(id)) {
        throw new AdapterError('UNSUPPORTED_STRUCTURE', `不支持有机结构 ${id}`, 'moleculeId');
      }
      return organicStructureGeometry(id);
    },
    getRoute: (id) => {
      const route = organicRouteOf(id);
      if (!route) throw new AdapterError('UNSUPPORTED_STRUCTURE', `不支持路线 ${id}`, 'routeId');
      return routeDocument(route);
    },
    measure: (document) => {
      const normalized = normalizeStructureDocument(document, 'organic', {
        allowedIds: ORGANIC_MOLECULE_IDS,
        displayModes: ORGANIC_DISPLAY_MODES,
      });
      return { summary: structureSummary(normalized), measurements: structureMeasurements(normalized) };
    },
    capability: CAPABILITY,
    params: () => structuredClone(lastParams),
    substance: (id) => ORG_ALL_SUBSTANCES[id] || null,
  };
}
