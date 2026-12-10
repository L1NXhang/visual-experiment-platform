/** Formal circuit-netlist adapter over the existing Zustand model commands. */
import { LabRuntime } from '../../../assets/lab-bridge/runtime.js';
import { measured } from '../../../assets/lab-bridge/capability-runtime.js';
import { ProtocolError, ERROR_CODES } from '../../../assets/lab-bridge/protocol.js';
import {
  normalizeNetlist,
  validateConfiguration,
  validateComponentUpdate,
  validateSwitchArgs,
  validateStepArgs,
  toModelCircuit,
  equivalentFromSource,
  seriesResistance,
  parallelResistance,
  createSampleDocument,
} from './circuit-core.mjs';
import { cloneJson } from '../../../assets/lab-bridge/protocol.js';

const EXPERIMENT_ID = 'physics.circuit-lab';
const API_VERSION = 1;
let document = null;
let initialDocument = null;

const store = () => window.__lab;

function fail(result) {
  const first = result.errors?.[0];
  throw new ProtocolError(first?.code || ERROR_CODES.INVALID_PARAMS,
    first?.message || '电路文档校验失败', {
      field: first?.field ?? null,
      details: first?.details ?? null,
      errors: result.errors,
    });
}

function assertNoArgs(args, action) {
  if (args && Object.keys(args).length) {
    throw new ProtocolError('INVALID_ACTION_ARGS', `${action} 不接受参数`);
  }
}

function requireDocument() {
  if (!document) {
    throw new ProtocolError('NO_CIRCUIT_DOCUMENT', '请先通过 document 参数或 load_sample 动作加载版本化电路');
  }
  return document;
}

function readModel() {
  const current = store()?.getState();
  if (!current?.circuit) {
    throw new ProtocolError('MODEL_NOT_READY', '电路模型尚未就绪');
  }
  // live.solution is newer than throttled React state after tick(); prefer it
  // for measurement while keeping Zustand as the command/topology source.
  const liveSolution = window.__vepCircuitModel?.getSolution?.();
  if (liveSolution && current.solution && (liveSolution.time ?? 0) >= (current.solution.time ?? 0)) {
    return { ...current, solution: liveSolution };
  }
  if (!current.solution) {
    throw new ProtocolError('MODEL_NOT_READY', '电路求解结果尚未就绪');
  }
  return current;
}

function syncDocumentFromModel() {
  if (!document) return null;
  const current = readModel();
  document = {
    ...document,
    components: document.components.map((declared) => {
      const actual = current.circuit.components.find((item) => item.id === declared.id);
      if (!actual) return declared;
      const params = { ...declared.params };
      const state = { ...declared.state };
      for (const key of Object.keys(params)) {
        if (Object.hasOwn(actual.params, key)) params[key] = actual.params[key];
      }
      for (const key of Object.keys(state)) {
        if (Object.hasOwn(actual.state, key)) state[key] = actual.state[key];
        else if (['closed', 'blown', 'tripped', 'damaged', 'dead'].includes(key)) state[key] = false;
      }
      return { ...declared, params, state };
    }),
  };
  return document;
}

function preflight(normalizedDocument) {
  const modelApi = window.__vepCircuitModel;
  if (typeof modelApi?.Simulator !== 'function') {
    throw new ProtocolError('MODEL_NOT_READY', '电路求解器只读预检接口不可用');
  }
  const nativeCircuit = toModelCircuit(normalizedDocument);
  let solution;
  try {
    // The simulator owns this detached circuit. Diode/gate iteration may edit
    // its internal switch state, but cannot touch the live Zustand store.
    solution = new modelApi.Simulator(nativeCircuit).preview();
  } catch (error) {
    throw new ProtocolError('NUMERICALLY_INVALID_CIRCUIT', `候选电路预检失败：${error.message}`);
  }
  const finite = (value) => typeof value === 'number' && Number.isFinite(value);
  const nodeValues = Object.values(solution.nodeV || {});
  const deviceValues = Object.values(solution.devices || {});
  if (solution.ok === false || nodeValues.some((value) => !finite(value))
      || deviceValues.some((row) => !finite(row.I) || !finite(row.U) || !finite(row.P))) {
    throw new ProtocolError('NUMERICALLY_SINGULAR_CIRCUIT',
      '候选电路无有限直流解；可能存在理想电压源环路、悬空内部节点或非法连接', {
        faults: solution.faults || [],
        shortPaths: solution.shortPaths || [],
      });
  }
  return solution;
}

function loadDocument(nextDocument) {
  const model = store();
  if (typeof model?.getState !== 'function' || typeof model?.setState !== 'function') {
    throw new ProtocolError('MODEL_NOT_READY', 'window.__lab 模型命令不可用');
  }
  const normalized = normalizeNetlist(nextDocument);
  if (!normalized.ok) fail(normalized);
  preflight(normalized.value);

  // The public graph is already fully validated and numerically preflighted.
  // Convert it to the model's native representation, then use its load command.
  const nativeCircuit = toModelCircuit(normalized.value);
  try {
    model.getState().loadCircuit(nativeCircuit);
  } catch (error) {
    throw new ProtocolError('MODEL_LOAD_FAILED', `现有电路模型拒绝加载：${error.message}`);
  }
  const actual = model.getState().circuit;
  if (actual.components.length !== normalized.value.components.length
      || store().getState().circuit.wires.length !== nativeCircuit.wires.length) {
    throw new ProtocolError('MODEL_READBACK_MISMATCH', '电路加载后元件或连线数量不一致');
  }
  document = normalized.value;
  initialDocument = cloneJson(normalized.value);
  syncDocumentFromModel();
  return readback();
}

function applyPatch(nextDocument) {
  // Validate and solve the complete detached candidate before touching store.
  preflight(nextDocument);
  const current = readModel();
  try {
    // One complete candidate commit; preserve task/records on patch updates.
    current.loadCircuit(toModelCircuit(nextDocument), current.layout2d, { preserveSession: true });
  } catch (error) {
    throw new ProtocolError('MODEL_COMMAND_FAILED', `元件更新失败：${error.message}`);
  }
  const actualCircuit = store().getState().circuit;
  for (const component of nextDocument.components) {
    const actual = actualCircuit.components.find((item) => item.id === component.id);
    if (!actual || actual.type !== component.type) {
      throw new ProtocolError('MODEL_READBACK_MISMATCH', `元件 ${component.id} 未完整提交`);
    }
    for (const [key, value] of Object.entries(component.params)) {
      if (actual.params[key] !== value) {
        throw new ProtocolError('MODEL_READBACK_MISMATCH', `元件 ${component.id}.params.${key} 回读不一致`);
      }
    }
    for (const [key, value] of Object.entries(component.state)) {
      if (actual.state[key] !== value) {
        throw new ProtocolError('MODEL_READBACK_MISMATCH', `元件 ${component.id}.state.${key} 回读不一致`);
      }
    }
  }
  document = nextDocument;
  syncDocumentFromModel();
  return readback();
}

function publicNodeVoltages(current, solution, doc) {
  if (!doc) return {};
  const raw = solution.nodeV || {};
  const terminalKey = (nodeId) => {
    const component = doc.components.find((item) => item.nodes.includes(nodeId));
    if (!component) return null;
    const terminal = component.nodes.indexOf(nodeId);
    return `t:${component.id}:${terminal}`;
  };
  const referenceKey = terminalKey(doc.reference);
  const referenceVoltage = raw[referenceKey] ?? 0;
  return Object.fromEntries(doc.nodes.map((node) => {
    const key = terminalKey(node.id);
    const value = key ? raw[key] : null;
    return [node.id, finiteOrNull(value) !== null ? value - referenceVoltage : null];
  }));
}

function readback() {
  const current = readModel();
  const solution = current.solution;
  const topology = {
    schemaVersion: API_VERSION,
    document,
    components: document?.components.map((component) => {
      const actual = current.circuit.components.find((item) => item.id === component.id);
      return {
        id: component.id,
        type: component.type,
        nodes: [...component.nodes],
        params: actual ? { ...actual.params } : { ...component.params },
        state: actual ? { ...actual.state } : { ...component.state },
        terminals: actual?.type === 'rheostat' ? ['A', 'B', 'C', 'D'] : ['0', '1'],
      };
    }) || [],
    edges: document?.edges || [],
    reference: document?.reference || null,
    nodeVoltages: publicNodeVoltages(current, solution, document),
  };
  return {
    apiVersion: API_VERSION,
    topology,
    solutionOk: solution.ok !== false,
    faults: solution.faults || [],
    shortPaths: solution.shortPaths || [],
    time: current.solution.time ?? 0,
    simulationTime: current.solution.time ?? 0,
    revision: window.__vepLabRuntime?.revision ?? 0,
  };
}

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function deviceRows() {
  const current = readModel();
  return current.circuit.components.map((component) => {
    const result = current.solution?.devices?.[component.id] || {};
    const resistance = Number.isFinite(result.extra?.R) ? result.extra.R
      : component.type === 'resistor' ? component.params.R : null;
    return {
      id: component.id,
      type: component.type,
      current: { value: finiteOrNull(result.I), unit: 'A' },
      voltage: { value: finiteOrNull(result.U), unit: 'V' },
      power: { value: finiteOrNull(result.P), unit: 'W' },
      resistance: { value: finiteOrNull(resistance), unit: 'ohm' },
      reading: {
        value: finiteOrNull(result.reading ?? result.extra?.reading),
        unit: component.type === 'voltmeter' ? 'V' : 'A',
      },
      flags: Array.isArray(result.flags) ? [...result.flags] : [],
      extra: result.extra && typeof result.extra === 'object' ? result.extra : {},
    };
  });
}

function firstMeter(kind) {
  const current = readModel();
  const component = current.circuit.components.find((item) => item.type === kind);
  if (!component) return { component: null, result: null };
  return { component, result: current.solution?.devices?.[component.id] };
}

function standardMeterMeasurements() {
  const out = {};
  for (const [prefix, kind] of [['ammeter', 'ammeter'], ['voltmeter', 'voltmeter'],
    ['galvanometer', 'galvanometer']]) {
    const { component, result } = firstMeter(kind);
    const isVoltage = kind === 'voltmeter';
    const exists = Boolean(component);
    const value = exists ? result?.extra?.reading : null;
    const range = component
      ? kind === 'galvanometer' ? component.params.Ig : component.state.range
      : null;
    const reason = !exists ? 'METER_NOT_PRESENT'
      : result?.flags?.includes('damaged') ? 'METER_DAMAGED' : null;
    out[`${prefix}Reading`] = measured(value, isVoltage ? 'V' : 'A',
      isVoltage ? 'mna_voltmeter_branch_voltage' : 'mna_meter_branch_current',
      kind === 'galvanometer' ? 0.000001 : isVoltage ? 0.01 : 0.001, reason);
    out[`${prefix}Range`] = measured(range, isVoltage ? 'V' : 'A',
      'declared_meter_range', 0.01, exists ? null : 'METER_NOT_PRESENT');
    out[`${prefix}Overrange`] = measured(exists
      ? result?.flags?.includes('overRange') ? 1 : 0 : null,
      'boolean', 'model_meter_overrange_flag', 1, exists ? null : 'METER_NOT_PRESENT');
  }
  return out;
}

function passiveRows(rows) {
  return rows.filter((row) => ['resistor', 'resistorBox', 'bulb', 'rheostat',
    'thermistor', 'photoresistor', 'motor', 'diode', 'led', 'capacitor', 'fuse'].includes(row.type));
}

function computeSummary(rows) {
  const current = readModel();
  const doc = requireDocument();
  const sources = rows.filter((row) => ['battery', 'powerSupply'].includes(row.type));
  const source = sources[0];
  const probeId = doc.probeComponent || null;
  const probe = rows.find((row) => row.id === probeId) || null;
  const loads = passiveRows(rows);
  const activeLoads = loads.filter((row) => row.current.value !== null
    && Math.abs(row.current.value) > 1e-7);
  const sourceCurrent = source ? Math.abs(finiteOrNull(source.extra.Iout) ?? source.current.value) : null;
  const sourceVoltage = source?.voltage.value ?? null;
  const equivalent = equivalentFromSource(sourceVoltage, sourceCurrent, {
    solverOk: current.solution?.ok !== false,
    sourcePresent: Boolean(source),
  });
  const resistances = activeLoads.map((row) => Math.abs(row.voltage.value / row.current.value))
    .filter((value) => Number.isFinite(value) && value > 0);
  const series = resistances.length ? seriesResistance(resistances) : null;
  const parallel = resistances.length ? parallelResistance(resistances) : null;
  const faults = current.solution?.faults || [];
  const shortPaths = current.solution?.shortPaths || [];
  const openSwitchCount = current.circuit.components.filter((component) =>
    component.type === 'switch' && component.state.closed !== true).length;
  return {
    sourceEmfV: source?.type === 'powerSupply' ? source.extra?.emf ?? sourceVoltage
      : current.circuit.components.find((item) => item.id === source?.id)?.params?.emf ?? null,
    sourceTerminalVoltageV: sourceVoltage,
    sourceCurrentA: sourceCurrent,
    equivalentResistanceOhm: equivalent.value,
    equivalentResistanceReason: equivalent.reason,
    probeId,
    probeCurrentA: probe?.current.value ?? null,
    probeVoltageV: probe?.voltage.value ?? null,
    probeResistanceOhm: probe
      ? Math.abs(probe.current.value) > 1e-9
        ? Math.abs(probe.voltage.value / probe.current.value)
        : finiteOrNull(probe.resistance.value)
      : null,
    seriesLoadResistanceOhm: series,
    parallelLoadResistanceOhm: parallel,
    faultCount: faults.length,
    shortCircuit: shortPaths?.length ? 1 : 0,
    openSwitchCount,
    solverOk: current.solution?.ok === false ? 0 : 1,
    simulationTimeS: current.solution?.time ?? 0,
  };
}

function summaryMeasurements(summary) {
  const definitions = {
    sourceVoltage: ['sourceTerminalVoltageV', 'V', 0.01, 'mna_source_terminal_voltage'],
    sourceCurrent: ['sourceCurrentA', 'A', 0.001, 'mna_source_output_current'],
    equivalentResistance: ['equivalentResistanceOhm', 'ohm', 0.01, 'terminal_U_over_abs_I'],
    probeCurrent: ['probeCurrentA', 'A', 0.001, 'mna_probe_component_current'],
    probeVoltage: ['probeVoltageV', 'V', 0.01, 'mna_probe_component_voltage'],
    probeResistance: ['probeResistanceOhm', 'ohm', 0.01, 'abs_probe_U_over_I'],
    seriesLoadResistance: ['seriesLoadResistanceOhm', 'ohm', 0.01, 'sum_active_load_abs_U_over_I; topology-independent diagnostic'],
    parallelLoadResistance: ['parallelLoadResistanceOhm', 'ohm', 0.01, 'reciprocal_sum_active_load_conductance; diagnostic'],
    faultCount: ['faultCount', 'count', 1, 'model_fault_summary', false],
    shortCircuit: ['shortCircuit', 'boolean', 1, 'model_short_path_detection', false],
    openSwitchCount: ['openSwitchCount', 'count', 1, 'document_switch_states', false],
    solverOk: ['solverOk', 'boolean', 1, 'mna_solver_status', false],
    simulationTime: ['simulationTimeS', 's', 0.001, 'existing_model_clock; preview does not advance', false],
  };
  const out = {};
  for (const [name, [key, unit, precision, method, nullable = true]] of Object.entries(definitions)) {
    let value = summary[key];
    let reason = null;
    if (!nullable && (value === null || value === undefined)) value = 0;
    if (name === 'equivalentResistance' && value === null) reason = summary.equivalentResistanceReason;
    if (['seriesLoadResistance', 'parallelLoadResistance'].includes(name) && value === null) {
      reason = summary.solverOk ? 'NO_ACTIVE_LOAD' : 'SOLVER_FAILED';
    }
    if (name === 'probeResistance' && value === null) reason = probeUnavailableReason(summary);
    if (['probeCurrent', 'probeVoltage', 'probeResistance'].includes(name) && value === null) {
      reason = probeUnavailableReason(summary);
    }
    out[name] = measured(value, unit, method, precision, reason);
  }
  for (const [name, value, unit, method, precision] of [
    ['componentCount', document?.components.length ?? 0, 'count', 'document_component_count', 1],
    ['nodeCount', document?.nodes.length ?? 0, 'count', 'document_node_count', 1],
    ['edgeCount', document?.edges.length ?? 0, 'count', 'document_edge_count', 1],
  ]) {
    out[name] = {
      value, unit, method, precision,
      status: 'computed',
    };
  }
  return out;
}

function probeUnavailableReason(summary) {
  if (!summary.probeId) return 'NO_PROBE_COMPONENT';
  if (!summary.solverOk) return 'SOLVER_FAILED';
  return 'PROBE_OPEN_OR_ZERO_CURRENT';
}

function snapshot() {
  const rows = deviceRows();
  const summary = computeSummary(rows);
  return { rows, summary, readback: readback() };
}

function actionResult(extra = {}) {
  return { ...readback(), ...extra };
}

const runtime = new LabRuntime({
  window,
  experimentId: EXPERIMENT_ID,
  variantId: '',
  validateParams(raw) {
    return validateConfiguration(raw);
  },
  applyParams(params) {
    if (Object.hasOwn(params, 'document') && params.document) loadDocument(params.document);
  },
  async run() {
    const result = snapshot();
    return {
      result: {
        ...result.readback,
        topologyName: document?.name || 'custom',
        devices: result.rows,
        summary: result.summary,
      },
      measurements: { ...summaryMeasurements(result.summary), ...standardMeterMeasurements() },
      warnings: [
        '读数来自页面现有直流 MNA/器件模型；导线、开关和电流表使用非零小电阻。',
        'seriesLoadResistance 与 parallelLoadResistance 是当前有效负载的诊断量，不自动判别任意桥式拓扑。',
      ],
    };
  },
  getMeasurements() {
    const result = snapshot();
    return { values: { ...summaryMeasurements(result.summary), ...standardMeterMeasurements() } };
  },
  actions: {
    apply_document(args) {
      if (!args || Object.keys(args).some((key) => key !== 'document')) {
        throw new ProtocolError('UNKNOWN_ACTION_ARGUMENT', 'apply_document 只接受 document');
      }
      const candidate = args.document;
      if (!candidate) {
        throw new ProtocolError('MISSING_DOCUMENT', 'apply_document 需要 document 参数');
      }
      loadDocument(candidate);
      return actionResult({ applied: 'document' });
    },
    update_component(args) {
      const current = requireDocument();
      const result = validateComponentUpdate(current, args);
      if (!result.ok) fail(result);
      const kind = Object.hasOwn(args, 'params') ? 'params' : 'state';
      const entries = Object.entries(args[kind]);
      // Submit the complete normalized candidate once. loadCircuit preserves
      // existing IDs/layout and provides one coherent model update.
      applyPatch(result.value);
      const actualComponent = document.components.find((item) => item.id === args.id);
      for (const [key, value] of entries) {
        if (actualComponent?.[kind]?.[key] !== value) {
          throw new ProtocolError('MODEL_READBACK_MISMATCH', `元件字段 ${key} 回读不一致`);
        }
      }
      return actionResult({ applied: 'component', id: args.id, keys: entries.map(([key]) => key) });
    },
    set_switch(args) {
      const current = requireDocument();
      const result = validateSwitchArgs(current, args);
      if (!result.ok) fail(result);
      if (result.changed !== false) {
        const component = current.components.find((item) => item.id === args.id);
        if (component && component.state.closed !== args.closed) {
          applyPatch(result.value);
        }
      }
      return actionResult({ applied: 'switch', id: args.id, closed: args.closed });
    },
    reset(args) {
      assertNoArgs(args, 'reset');
      requireDocument();
      store().getState().resetAll();
      syncDocumentFromModel();
      return actionResult({ applied: 'reset_protection' });
    },
    reset_document(args) {
      assertNoArgs(args, 'reset_document');
      requireDocument();
      if (!initialDocument) throw new ProtocolError('NO_INITIAL_DOCUMENT', '缺少本次加载的初始网表');
      const fresh = normalizeNetlist(cloneJson(initialDocument));
      if (!fresh.ok) fail(fresh);
      applyPatch(fresh.value);
      store().getState().resetAll();
      syncDocumentFromModel();
      return actionResult({ applied: 'document_initial_state' });
    },
    step(args) {
      const checked = validateStepArgs(args);
      if (!checked.ok) fail(checked);
      store().getState().tick(checked.seconds);
      return actionResult({ applied: 'step', seconds: checked.seconds });
    },
    clear_records(args) {
      assertNoArgs(args, 'clear_records');
      store().getState().clearRecords();
      return actionResult({ applied: 'records_cleared' });
    },
    load_sample(args) {
      const kind = args?.kind;
      if (!['series', 'parallel', 'short'].includes(kind)) {
        throw new ProtocolError('INVALID_SAMPLE', 'kind 只允许 series、parallel 或 short');
      }
      if (Object.keys(args).some((key) => !['kind', 'r1', 'r2', 'emf', 'closed'].includes(key))) {
        throw new ProtocolError('UNKNOWN_ACTION_ARGUMENT', 'load_sample 含未声明参数');
      }
      let sample;
      if (kind === 'short') {
        // Protected, unambiguous source short with an explicit fault opt-in.
        sample = {
          schemaVersion: 1,
          name: '允许的电源短路故障（含保险丝）',
          nodes: [{ id: 'n0' }, { id: 'n1' }, { id: 'n2' }],
          components: [
            { id: 'bat', type: 'battery', nodes: ['n0', 'n2'], params: { emf: 3, r: 0.5 } },
            { id: 'fu', type: 'fuse', nodes: ['n0', 'n1'], params: { maxI: 2, r: 0.05 } },
            { id: 'sw', type: 'switch', nodes: ['n1', 'n2'], state: { closed: args.closed !== false } },
          ],
          edges: [], reference: 'n2', allowShortCircuit: true,
        };
      } else {
        sample = createSampleDocument(kind, {
          r1: args.r1, r2: args.r2, emf: args.emf, switchClosed: args.closed,
        });
      }
      loadDocument(sample);
      return actionResult({ applied: 'sample', kind });
    },
  },
});

// mountCapabilityRuntime also loads the JSON schema. Construct explicitly here
// because circuit actions carry typed JSON args rather than empty action args.
try {
  const response = await fetch(new URL('./capabilities.v1.json', window.location.href), { cache: 'no-store' });
  if (!response.ok) throw new Error(`能力清单加载失败：${response.status}`);
  const capability = await response.json();
  if (capability.experimentId !== EXPERIMENT_ID) throw new Error('能力清单 experimentId 不匹配');
  window.__vepLabCapability = capability;
} catch (error) {
  console.error('VEP circuit capability load failed', error);
}

runtime.attach();
window.__vepLabRuntime = runtime;
window.__vepCircuit = Object.freeze({
  apiVersion: API_VERSION,
  getDocument: () => document ? cloneJson(document) : null,
  getState: readback,
  getMeasurements: snapshot,
  loadDocument,
  validate: normalizeNetlist,
});
