/**
 * Versioned circuit-netlist validation and pure DC arithmetic.
 *
 * Document semantics:
 * - nodes are physical terminal/junction anchors;
 * - component.nodes[t] attaches terminal t to a node;
 * - edges are ideal wires between two distinct node anchors.
 *
 * This module has no DOM, React, storage, network or eval access. The adapter
 * passes only normalized JSON data to the existing circuit model commands.
 */

export const NETLIST_SCHEMA_VERSION = 1;
export const LIMITS = Object.freeze({
  maxJsonLength: 48_000,
  maxDepth: 10,
  maxNodes: 24,
  maxComponents: 24,
  maxEdges: 48,
  maxComponentParams: 12,
  maxComponentState: 12,
  maxIdLength: 96,
});

export const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isPlainObject = (value) => {
  if (!isObject(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

// Object literal `__proto__` mutates the prototype rather than creating an own
// key, so tests construct it via defineProperty. Treat such altered prototypes
// as forbidden too, without recursively reading inherited polluted values.

function copyDefaults(definition) {
  return { ...definition.defaults.params };
}

function copyInitialState(definition) {
  // Only document-controlled state fields are projected back. Internal solver
  // accumulators (heat, dT, omega, ...) remain owned by the existing model.
  return Object.fromEntries(Object.keys(definition.state)
    .filter((key) => hasOwn(definition.defaults.state, key))
    .map((key) => [key, definition.defaults.state[key]]));
}

/**
 * Terminal indexes match DEVICE_DEFS in app.js. Ranges are deliberately
 * explicit: unknown keys are rejected and values are never clamped.
 */
export const COMPONENT_TYPES = Object.freeze({
  battery: {
    terminals: 2,
    params: { emf: [1.5, 12], r: [0, 2] },
    state: { dead: 'boolean' },
    defaults: { params: { emf: 3, r: 0.5 }, state: { heat: 0, dead: false } },
  },
  powerSupply: {
    terminals: 2,
    params: { r: [0, 2], maxI: [0.5, 5] },
    state: { emf: [0, 12], tripped: 'boolean' },
    defaults: { params: { r: 0.05, maxI: 2 }, state: { emf: 6, tripped: false } },
  },
  bulb: {
    terminals: 2,
    params: { ratedU: [1.5, 12], ratedP: [0.1, 6], ratio: [1, 10] },
    state: { damaged: 'boolean' },
    defaults: { params: { ratedU: 2.5, ratedP: 0.75, ratio: 5 }, state: { dT: 0, damaged: false } },
  },
  switch: {
    terminals: 2,
    params: {},
    state: { closed: 'boolean' },
    defaults: { params: {}, state: { closed: false } },
  },
  ammeter: {
    terminals: 2,
    params: { r06: [0.001, 1], r3: [0.001, 1] },
    state: { range: [0.6, 3], damaged: 'boolean' },
    enum: { range: [0.6, 3] },
    defaults: { params: { r06: 0.1, r3: 0.02 }, state: { range: 0.6, damaged: false } },
  },
  voltmeter: {
    terminals: 2,
    params: { rPerV: [100, 100_000] },
    state: { range: [3, 15], damaged: 'boolean' },
    enum: { range: [3, 15] },
    defaults: { params: { rPerV: 1000 }, state: { range: 3, damaged: false } },
  },
  galvanometer: {
    terminals: 2,
    params: { Ig: [0.00001, 0.1], Rg: [1, 1000] },
    state: { damaged: 'boolean' },
    defaults: { params: { Ig: 0.003, Rg: 100 }, state: { damaged: false } },
  },
  rheostat: {
    terminals: 4,
    params: { maxR: [0.1, 1000] },
    state: { pos: [0, 1] },
    defaults: { params: { maxR: 20 }, state: { pos: 0.5 } },
  },
  resistor: {
    terminals: 2,
    params: { R: [1, 1000] },
    state: {},
    defaults: { params: { R: 10 }, state: {} },
  },
  resistorBox: {
    terminals: 2,
    params: { maxR: [1, 9999] },
    state: { R: [0, 9999] },
    defaults: { params: { maxR: 9999 }, state: { R: 10 } },
  },
  fuse: {
    terminals: 2,
    params: { maxI: [0.5, 5], r: [0.001, 1] },
    state: { blown: 'boolean' },
    defaults: { params: { maxI: 1.5, r: 0.05 }, state: { blown: false, heat: 0 } },
  },
  capacitor: {
    terminals: 2,
    params: { C: [0.000001, 0.01] },
    state: { v: [-100, 100] },
    defaults: { params: { C: 0.001 }, state: { v: 0 } },
  },
  diode: {
    terminals: 2,
    params: { Vf: [0, 5], rOn: [0.001, 100] },
    state: {},
    defaults: { params: { Vf: 0.7, rOn: 0.5 }, state: { on: false } },
  },
  led: {
    terminals: 2,
    params: { Vf: [0, 5], rOn: [0.001, 100], maxI: [0.001, 1], color: [0, 3] },
    state: { damaged: 'boolean' },
    integer: new Set(['color']),
    defaults: { params: { Vf: 2, rOn: 20, maxI: 0.03, color: 0 }, state: { on: false, damaged: false } },
  },
  motor: {
    terminals: 2,
    params: { rCoil: [0.1, 100], k: [0, 1], load: [0, 0.01] },
    state: {},
    defaults: { params: { rCoil: 2, k: 0.05, load: 0.002 }, state: { omega: 0 } },
  },
  thermistor: {
    terminals: 2,
    params: { R25: [1, 1_000_000], B: [1000, 6000] },
    state: { temp: [-10, 100] },
    defaults: { params: { R25: 100, B: 3450 }, state: { temp: 25 } },
  },
  photoresistor: {
    terminals: 2,
    params: { Rdark: [1, 10_000_000], Rlight: [1, 1_000_000] },
    state: { lux: [1, 1000] },
    defaults: { params: { Rdark: 100_000, Rlight: 1000 }, state: { lux: 100 } },
  },
  gate: {
    terminals: 3,
    params: { kind: [0, 4], vcc: [1.5, 12] },
    state: {},
    integer: new Set(['kind']),
    defaults: { params: { kind: 0, vcc: 5 }, state: { out: 0 } },
  },
});

const TOP_LEVEL_KEYS = new Set([
  'schemaVersion', 'name', 'nodes', 'components', 'edges', 'reference',
  'probeComponent', 'allowShortCircuit',
]);
const NODE_KEYS = new Set(['id']);
const COMPONENT_KEYS = new Set(['id', 'type', 'nodes', 'params', 'state']);
const EDGE_KEYS = new Set(['id', 'from', 'to']);

function issue(errors, path, code, message, details = undefined) {
  errors.push({ field: path, code, message, ...(details === undefined ? {} : { details }) });
}

function walkJson(value, path, errors, ancestors, depth = 0) {
  if (depth > LIMITS.maxDepth) {
    issue(errors, path, 'JSON_DEPTH_EXCEEDED', '网表 JSON 嵌套过深');
    return;
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) issue(errors, path, 'NON_FINITE_NUMBER', '数值必须有限');
    return;
  }
  if (value === null || typeof value !== 'object') {
    issue(errors, path, 'INVALID_JSON_VALUE', '网表只能包含 JSON 数据，不允许函数、符号或 undefined');
    return;
  }
  // Arrays are objects too; only non-array objects reach the plain-object
  // prototype check below.
  if (!Array.isArray(value) && !isPlainObject(value)) {
    issue(errors, path, 'INVALID_OBJECT_PROTOTYPE', '只允许普通 JSON 对象');
    return;
  }
  if (ancestors.has(value)) {
    issue(errors, path, 'CIRCULAR_REFERENCE', '网表不能包含循环引用');
    return;
  }
  ancestors.add(value);
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      if (!hasOwn(value, index)) {
        issue(errors, `${path}[${index}]`, 'ARRAY_HOLE', '数组不能有空洞');
      } else {
        walkJson(value[index], `${path}[${index}]`, errors, ancestors, depth + 1);
      }
    }
  } else if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) {
        issue(errors, `${path}.${key}`, 'FORBIDDEN_KEY', '不允许原型相关字段');
        continue;
      }
      walkJson(value[key], `${path}.${key}`, errors, ancestors, depth + 1);
    }
  } else {
    issue(errors, path, 'INVALID_OBJECT_PROTOTYPE', '只允许普通 JSON 对象');
  }
  ancestors.delete(value);
}

function checkKeys(value, allowed, path, errors) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) issue(errors, `${path}.${key}`, 'UNKNOWN_DOCUMENT_KEY', `未声明字段 ${key}`);
  }
}

function checkId(value, path, errors) {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) {
    issue(errors, path, 'INVALID_ID', 'ID 须为 1–96 位字母数字或 ._:-，且以字母数字开头');
    return false;
  }
  return true;
}

function normalizeValueBag(raw, path, definition, kind, errors) {
  const out = kind === 'params' ? copyDefaults(definition) : copyInitialState(definition);
  if (raw === undefined) return out;
  if (!isPlainObject(raw)) {
    issue(errors, path, 'INVALID_TYPE', `${path} 必须是对象`);
    return out;
  }
  const rules = definition[kind] || {};
  const keys = Object.keys(raw);
  const maxKeys = kind === 'params' ? LIMITS.maxComponentParams : LIMITS.maxComponentState;
  if (keys.length > maxKeys) {
    issue(errors, path, 'TOO_MANY_PROPERTIES', `${path} 最多允许 ${maxKeys} 个字段`);
  }
  for (const key of keys) {
    if (!hasOwn(rules, key)) {
      issue(errors, `${path}.${key}`, 'UNKNOWN_COMPONENT_KEY', `元件不支持 ${kind}.${key}`);
      continue;
    }
    const value = raw[key];
    const rule = rules[key];
    if (rule === 'boolean') {
      if (typeof value !== 'boolean') {
        issue(errors, `${path}.${key}`, 'INVALID_BOOLEAN', `${key} 必须是布尔值`);
      } else out[key] = value;
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      issue(errors, `${path}.${key}`, 'INVALID_NUMBER', `${key} 必须是有限数值`);
      continue;
    }
    const [min, max] = rule;
    if (value < min || value > max) {
      issue(errors, `${path}.${key}`, 'PARAM_OUT_OF_RANGE',
        `${key}=${value} 超出 [${min}, ${max}]；不会自动截断`, { min, max });
      continue;
    }
    if (definition.integer?.has(key) && !Number.isInteger(value)) {
      issue(errors, `${path}.${key}`, 'INVALID_INTEGER', `${key} 必须是整数`);
      continue;
    }
    const allowed = definition.enum?.[key];
    if (allowed && !allowed.includes(value)) {
      issue(errors, `${path}.${key}`, 'INVALID_ENUM', `${key} 不在允许枚举中`, { allowed });
      continue;
    }
    out[key] = value;
  }
  return out;
}

class DisjointSet {
  constructor(values) {
    this.parent = new Map(values.map((value) => [value, value]));
  }

  find(value) {
    let parent = this.parent.get(value);
    if (parent === undefined) return value;
    if (parent !== value) {
      parent = this.find(parent);
      this.parent.set(value, parent);
    }
    return parent;
  }

  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

function validateGraph(doc, errors) {
  const nodes = doc.nodes.map((node) => node.id);
  const dsu = new DisjointSet(nodes);
  for (const edge of doc.edges) dsu.union(edge.from, edge.to);

  const sources = doc.components.filter((component) => ['battery', 'powerSupply'].includes(component.type));
  const source = sources[0];
  if (sources.length === 0) {
    issue(errors, '$.components', 'SOURCE_REQUIRED', 'v1 网表需要一个直流电源作为参考地与求解基准');
    return;
  }
  if (sources.length > 1) {
    issue(errors, '$.components', 'MULTIPLE_SOURCES_UNSUPPORTED', 'v1 每份网表最多允许一个独立电源');
  }

  // Two-terminal meters have formal series/parallel roles. Comparing merged
  // nets also rejects direct meter bypasses and duplicate meter installations.
  const pairMap = new Map();
  for (const component of doc.components.filter((item) => item.nodes.length === 2)) {
    const a = dsu.find(component.nodes[0]);
    const b = dsu.find(component.nodes[1]);
    if (a === b) {
      issue(errors, `$.components.${component.id}`, 'COMPONENT_SHORTED_BY_NODE',
        '元件两个端子被导线合并为同一节点；请移除自环/短接导线，故障短路应使用显式 allowShortCircuit');
      continue;
    }
    const key = [a, b].sort().join('|');
    if (!pairMap.has(key)) pairMap.set(key, []);
    pairMap.get(key).push(component);
  }
  for (const group of pairMap.values()) {
    const ammeters = group.filter((component) => component.type === 'ammeter');
    if (ammeters.length) {
      const others = group.filter((component) => component.id !== ammeters[0].id);
      if (others.length) {
        issue(errors, `$.components.${ammeters[0].id}`, 'AMMETER_PARALLEL',
          `电流表必须串联；它与 ${others.map((item) => item.id).join(', ')} 并接在同一对节点`);
      }
    }
  }

  // If removing every voltmeter removes the only source-to-source graph path,
  // a voltmeter is serving as a series-breaking element. All other components
  // are treated as graph edges here so an open switch does not mask the check.
  const hasSourcePath = (excludeVoltmeters) => {
    const graph = new Map();
    const add = (a, b) => {
      if (!graph.has(a)) graph.set(a, new Set());
      if (!graph.has(b)) graph.set(b, new Set());
      graph.get(a).add(b);
      graph.get(b).add(a);
    };
    for (const component of doc.components) {
      if (['battery', 'powerSupply'].includes(component.type)) continue;
      if (excludeVoltmeters && component.type === 'voltmeter') continue;
      const nets = [...new Set(component.nodes.map((id) => dsu.find(id)))];
      for (let i = 1; i < nets.length; i += 1) add(nets[0], nets[i]);
    }
    const start = dsu.find(source.nodes[0]);
    const goal = dsu.find(source.nodes[1]);
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length) {
      const current = queue.shift();
      if (current === goal) return true;
      for (const next of graph.get(current) || []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return false;
  };
  if (doc.components.some((component) => component.type === 'voltmeter')
      && !hasSourcePath(true) && hasSourcePath(false)) {
    issue(errors, '$.components', 'VOLTMETER_IN_SERIES',
      '电压表被串入唯一回路；电压表应并联在被测元件或电源两端');
  }

  const adjacency = new Map(nodes.map((id) => [id, new Set()]));
  const link = (a, b) => {
    if (a === b) return;
    adjacency.get(a)?.add(b);
    adjacency.get(b)?.add(a);
  };
  for (const component of doc.components) {
    const nets = [...new Set(component.nodes.map((id) => dsu.find(id)))];
    for (let i = 1; i < nets.length; i += 1) link(nets[0], nets[i]);
  }
  const referenceNet = dsu.find(doc.reference);
  const visited = new Set([referenceNet]);
  const queue = [referenceNet];
  while (queue.length) {
    const current = queue.shift();
    for (const next of adjacency.get(current) || []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  for (const node of nodes) {
    if (!visited.has(dsu.find(node))) {
      issue(errors, `$.nodes.${node}`, 'DISCONNECTED_CIRCUIT',
        '存在与参考地及其他元件无电气连接的孤立节点/子电路');
      break;
    }
  }

  if (!source || source.state.dead || source.state.tripped) return;
  const lowAdj = new Map();
  const lowLink = (a, b, id) => {
    if (a === b) return;
    if (!lowAdj.has(a)) lowAdj.set(a, []);
    if (!lowAdj.has(b)) lowAdj.set(b, []);
    lowAdj.get(a).push({ to: b, id });
    lowAdj.get(b).push({ to: a, id });
  };
  for (const component of doc.components) {
    let low = false;
    if (component.type === 'switch') low = component.state.closed === true;
    else if (component.type === 'ammeter') low = component.state.damaged !== true;
    else if (component.type === 'fuse') low = component.state.blown !== true && component.params.r < 0.3;
    else if (component.type === 'resistorBox') low = component.state.R < 0.3;
    if (low) {
      lowLink(dsu.find(component.nodes[0]), dsu.find(component.nodes[1]), component.id);
    }
  }
  const start = dsu.find(source.nodes[0]);
  const goal = dsu.find(source.nodes[1]);
  const previous = new Map([[start, null]]);
  const pathIds = [];
  const bfs = [start];
  let found = start === goal;
  while (bfs.length && !found) {
    const current = bfs.shift();
    for (const edge of lowAdj.get(current) || []) {
      if (previous.has(edge.to)) continue;
      previous.set(edge.to, { from: current, id: edge.id });
      if (edge.to === goal) {
        found = true;
        break;
      }
      bfs.push(edge.to);
    }
  }
  if (found) {
    let current = goal;
    while (current !== start && previous.get(current)) {
      const step = previous.get(current);
      pathIds.unshift(step.id);
      current = step.from;
    }
    if (!doc.allowShortCircuit) {
      issue(errors, '$.components', 'SHORT_CIRCUIT_RISK',
        '电源正负极可仅经导线、闭合开关、电流表或低阻保险/电阻箱连通；如确需故障仿真，请显式设置 allowShortCircuit=true',
        { sourceId: source.id, path: pathIds });
    }
  }
}

/** Validate and normalize a complete document. Never mutates the input. */
export function normalizeNetlist(input) {
  const errors = [];
  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ field: '$', code: 'INVALID_DOCUMENT', message: 'document 必须是普通对象' }] };
  }
  walkJson(input, '$', errors, new Set());
  if (errors.length) return { ok: false, errors };

  let encoded;
  try {
    encoded = JSON.stringify(input);
  } catch {
    return { ok: false, errors: [{ field: '$', code: 'INVALID_JSON', message: '网表无法序列化为 JSON' }] };
  }
  if (encoded.length > LIMITS.maxJsonLength) {
    return {
      ok: false,
      errors: [{
        field: '$', code: 'DOCUMENT_TOO_LARGE',
        message: `网表序列化后不得超过 ${LIMITS.maxJsonLength} 字符`,
        details: { maxJsonLength: LIMITS.maxJsonLength, actual: encoded.length },
      }],
    };
  }
  checkKeys(input, TOP_LEVEL_KEYS, '$', errors);
  if (input.schemaVersion !== NETLIST_SCHEMA_VERSION) {
    issue(errors, '$.schemaVersion', 'UNSUPPORTED_SCHEMA_VERSION',
      `仅支持 schemaVersion=${NETLIST_SCHEMA_VERSION}`);
  }
  for (const required of ['nodes', 'components', 'edges', 'reference']) {
    if (!hasOwn(input, required)) issue(errors, `$.${required}`, 'MISSING_DOCUMENT_KEY', `缺少 ${required}`);
  }
  if (errors.length) return { ok: false, errors };

  if (typeof input.name === 'string' && input.name.length > 80) {
    issue(errors, '$.name', 'STRING_TOO_LONG', 'name 最多 80 字符');
  } else if (input.name !== undefined && typeof input.name !== 'string') {
    issue(errors, '$.name', 'INVALID_STRING', 'name 必须是字符串');
  }
  if (input.allowShortCircuit !== undefined && typeof input.allowShortCircuit !== 'boolean') {
    issue(errors, '$.allowShortCircuit', 'INVALID_BOOLEAN', 'allowShortCircuit 必须是布尔值');
  }

  const ids = new Set();
  const claimId = (id, path) => {
    if (!checkId(id, path, errors)) return;
    if (ids.has(id)) issue(errors, path, 'DUPLICATE_ID', `文档内 ID 重复：${id}`);
    ids.add(id);
  };

  const nodes = [];
  if (!Array.isArray(input.nodes)) {
    issue(errors, '$.nodes', 'INVALID_TYPE', 'nodes 必须是数组');
  } else {
    if (input.nodes.length > LIMITS.maxNodes) {
      issue(errors, '$.nodes', 'TOO_MANY_NODES', `nodes 最多 ${LIMITS.maxNodes} 项`);
    }
    input.nodes.slice(0, LIMITS.maxNodes).forEach((node, index) => {
      const path = `$.nodes[${index}]`;
      if (!isPlainObject(node)) {
        issue(errors, path, 'INVALID_TYPE', '节点必须是对象');
        return;
      }
      checkKeys(node, NODE_KEYS, path, errors);
      claimId(node.id, `${path}.id`);
      nodes.push({ id: node.id });
    });
  }
  const nodeIds = new Set(nodes.map((node) => node.id));

  const components = [];
  if (!Array.isArray(input.components)) {
    issue(errors, '$.components', 'INVALID_TYPE', 'components 必须是数组');
  } else {
    if (input.components.length > LIMITS.maxComponents) {
      issue(errors, '$.components', 'TOO_MANY_COMPONENTS',
        `components 最多 ${LIMITS.maxComponents} 项`);
    }
    input.components.slice(0, LIMITS.maxComponents).forEach((component, index) => {
      const path = `$.components[${index}]`;
      if (!isPlainObject(component)) {
        issue(errors, path, 'INVALID_TYPE', '元件必须是对象');
        return;
      }
      checkKeys(component, COMPONENT_KEYS, path, errors);
      claimId(component.id, `${path}.id`);
      const definition = COMPONENT_TYPES[component.type];
      if (!definition) {
        issue(errors, `${path}.type`, 'UNKNOWN_COMPONENT_TYPE', `未知元件类型：${String(component.type)}`,
          { allowed: Object.keys(COMPONENT_TYPES) });
        return;
      }
      if (!Array.isArray(component.nodes) || component.nodes.length !== definition.terminals) {
        issue(errors, `${path}.nodes`, 'INVALID_TERMINAL_COUNT',
          `${component.type} 需要 ${definition.terminals} 个节点引用`,
          { expected: definition.terminals });
      } else {
        component.nodes.forEach((nodeId, terminal) => {
          if (typeof nodeId !== 'string' || !nodeIds.has(nodeId)) {
            issue(errors, `${path}.nodes[${terminal}]`, 'DANGLING_NODE_REFERENCE',
              `元件 ${String(component.id)} 的端子 ${terminal} 引用了不存在的节点 ${String(nodeId)}`);
          }
        });
      }
      const params = normalizeValueBag(component.params, `${path}.params`, definition, 'params', errors);
      const state = normalizeValueBag(component.state, `${path}.state`, definition, 'state', errors);
      if (component.type === 'photoresistor' && params.Rlight >= params.Rdark) {
        issue(errors, `${path}.params`, 'INVALID_SENSOR_RANGE', 'Rlight 必须小于 Rdark');
      }
      components.push({
        id: component.id,
        type: component.type,
        nodes: Array.isArray(component.nodes) ? [...component.nodes] : [],
        params,
        state,
      });
    });
  }
  const componentIds = new Set(components.map((component) => component.id));

  const edges = [];
  const edgePairs = new Set();
  if (!Array.isArray(input.edges)) {
    issue(errors, '$.edges', 'INVALID_TYPE', 'edges 必须是数组');
  } else {
    if (input.edges.length > LIMITS.maxEdges) {
      issue(errors, '$.edges', 'TOO_MANY_EDGES', `edges 最多 ${LIMITS.maxEdges} 项`);
    }
    input.edges.slice(0, LIMITS.maxEdges).forEach((edge, index) => {
      const path = `$.edges[${index}]`;
      if (!isPlainObject(edge)) {
        issue(errors, path, 'INVALID_TYPE', '导线必须是对象');
        return;
      }
      checkKeys(edge, EDGE_KEYS, path, errors);
      claimId(edge.id, `${path}.id`);
      for (const endpoint of ['from', 'to']) {
        if (typeof edge[endpoint] !== 'string' || !nodeIds.has(edge[endpoint])) {
          issue(errors, `${path}.${endpoint}`, 'DANGLING_NODE_REFERENCE',
            `导线 ${String(edge.id)} 的 ${endpoint} 引用不存在的节点`);
        }
      }
      if (edge.from === edge.to) {
        issue(errors, path, 'SELF_CONNECTION', '导线不能把同一节点连接到自身');
      } else if (nodeIds.has(edge.from) && nodeIds.has(edge.to)) {
        const pair = [edge.from, edge.to].sort().join('|');
        if (edgePairs.has(pair)) {
          issue(errors, path, 'DUPLICATE_CONNECTION', '两个节点之间已有导线，不能重复连接');
        }
        edgePairs.add(pair);
      }
      edges.push({ id: edge.id, from: edge.from, to: edge.to });
    });
  }

  if (typeof input.reference !== 'string' || !nodeIds.has(input.reference)) {
    issue(errors, '$.reference', 'DANGLING_REFERENCE_GROUND', 'reference 必须引用已存在的节点');
  }
  if (input.probeComponent !== undefined) {
    if (typeof input.probeComponent !== 'string' || !componentIds.has(input.probeComponent)) {
      issue(errors, '$.probeComponent', 'DANGLING_COMPONENT_REFERENCE',
        'probeComponent 必须引用已存在的元件 ID');
    }
  }

  if (errors.length) return { ok: false, errors };
  const usedNodes = new Set();
  for (const component of components) for (const nodeId of component.nodes) usedNodes.add(nodeId);
  for (const node of nodes) {
    if (!usedNodes.has(node.id)) {
      issue(errors, `$.nodes.${node.id}`, 'UNUSED_NODE',
        '每个节点至少要作为一个元件端子的连接锚点；导线端点也必须接到端子节点');
    }
  }
  const doc = {
    schemaVersion: NETLIST_SCHEMA_VERSION,
    ...(input.name === undefined ? {} : { name: input.name }),
    nodes,
    components,
    edges,
    reference: input.reference,
    ...(input.probeComponent === undefined ? {} : { probeComponent: input.probeComponent }),
    allowShortCircuit: input.allowShortCircuit === true,
  };
  validateGraph(doc, errors);
  return errors.length ? { ok: false, errors } : { ok: true, value: doc };
}

export function validateConfiguration(raw) {
  if (!isPlainObject(raw)) {
    return { ok: false, errors: [{ field: 'params', code: 'INVALID_TYPE', message: 'params 必须是对象' }] };
  }
  for (const key of Object.keys(raw)) {
    if (key !== 'document') {
      return { ok: false, errors: [{ field: key, code: 'UNKNOWN_PARAMETER', message: `未知参数 ${key}` }] };
    }
  }
  if (!hasOwn(raw, 'document')) {
    return { ok: false, errors: [{ field: 'document', code: 'MISSING_PARAMETER',
      message: 'configure 必须提供完整 document；语义动作参数请放在 action args 中' }] };
  }
  const result = normalizeNetlist(raw.document);
  if (!result.ok) return result;
  return { ok: true, value: { document: result.value } };
}

function candidateWithComponent(doc, id, kind, values) {
  const current = doc.components.find((component) => component.id === id);
  if (!current) {
    return { ok: false, errors: [{ field: 'id', code: 'COMPONENT_NOT_FOUND', message: `未知元件 ${id}` }] };
  }
  if (!isPlainObject(values)) {
    return { ok: false, errors: [{ field: kind, code: 'INVALID_TYPE', message: `${kind} 必须是对象` }] };
  }
  if (Object.keys(values).length === 0) {
    return { ok: false, errors: [{ field: kind, code: 'EMPTY_COMPONENT_PATCH', message: `${kind} 至少提供一个字段` }] };
  }
  const next = {
    ...doc,
    components: doc.components.map((component) => component.id === id
      ? { ...component, [kind]: { ...component[kind], ...values } }
      : component),
  };
  return normalizeNetlist(next);
}

export function validateComponentUpdate(doc, args) {
  if (!isPlainObject(args)) {
    return { ok: false, errors: [{ field: 'args', code: 'INVALID_ACTION_ARGS', message: 'args 必须是对象' }] };
  }
  const allowed = new Set(['id', 'params', 'state']);
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) {
      return { ok: false, errors: [{ field: key, code: 'UNKNOWN_ACTION_ARGUMENT', message: `未知参数 ${key}` }] };
    }
  }
  if (typeof args.id !== 'string') {
    return { ok: false, errors: [{ field: 'id', code: 'INVALID_ID', message: 'id 必须是元件 ID' }] };
  }
  const hasParams = hasOwn(args, 'params');
  const hasState = hasOwn(args, 'state');
  if (hasParams === hasState) {
    return { ok: false, errors: [{ field: 'params', code: 'INVALID_COMPONENT_PATCH',
      message: 'params 与 state 必须且只能提供一个' }] };
  }
  return candidateWithComponent(doc, args.id, hasParams ? 'params' : 'state',
    hasParams ? args.params : args.state);
}

export function validateSwitchArgs(doc, args) {
  if (!isPlainObject(args) || Object.keys(args).some((key) => !['id', 'closed'].includes(key))) {
    return { ok: false, errors: [{ field: 'args', code: 'INVALID_ACTION_ARGS', message: '只接受 id、closed' }] };
  }
  const component = doc.components.find((item) => item.id === args.id);
  if (!component || component.type !== 'switch') {
    return { ok: false, errors: [{ field: 'id', code: 'SWITCH_NOT_FOUND', message: '指定 id 不是开关' }] };
  }
  if (typeof args.closed !== 'boolean') {
    return { ok: false, errors: [{ field: 'closed', code: 'INVALID_BOOLEAN', message: 'closed 必须是布尔值' }] };
  }
  if (component.state.closed === args.closed) {
    return { ok: true, value: doc, changed: false };
  }
  const result = candidateWithComponent(doc, args.id, 'state', { closed: args.closed });
  if (result.ok) result.changed = true;
  return result;
}

export function validateStepArgs(args) {
  if (args === undefined) return { ok: true, seconds: 0.05 };
  if (!isPlainObject(args) || Object.keys(args).some((key) => key !== 'seconds')) {
    return { ok: false, errors: [{ field: 'args', code: 'INVALID_ACTION_ARGS', message: 'step 只接受 seconds' }] };
  }
  const seconds = args.seconds === undefined ? 0.05 : args.seconds;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0.001 || seconds > 0.25) {
    return { ok: false, errors: [{ field: 'seconds', code: 'OUT_OF_RANGE',
      message: 'seconds 必须是 0.001–0.25 的有限数值，且不会自动截断' }] };
  }
  return { ok: true, seconds };
}

/** Convert the public document to the existing model's component/wire shape. */
export function toModelCircuit(doc) {
  const circuit = { components: [], wires: [], junctions: [] };
  for (const node of doc.nodes) circuit.junctions.push({ id: `j_${node.id}` });
  for (const component of doc.components) {
    circuit.components.push({
      id: component.id,
      type: component.type,
      params: { ...component.params },
      state: { ...component.state },
    });
    component.nodes.forEach((nodeId, terminal) => {
      circuit.wires.push({
        id: `t_${component.id}_${terminal}`,
        a: { kind: 'term', compId: component.id, term: terminal },
        b: { kind: 'junction', id: `j_${nodeId}` },
      });
    });
  }
  for (const edge of doc.edges) {
    circuit.wires.push({
      id: `e_${edge.id}`,
      a: { kind: 'junction', id: `j_${edge.from}` },
      b: { kind: 'junction', id: `j_${edge.to}` },
    });
  }
  return circuit;
}

export function seriesResistance(values) {
  return values.reduce((sum, value) => sum + value, 0);
}

export function parallelResistance(values) {
  const conductance = values.reduce((sum, value) => sum + 1 / value, 0);
  if (conductance <= 0) return Infinity;
  return 1 / conductance;
}

export function equivalentFromSource(voltage, current, { solverOk = true, sourcePresent = true } = {}) {
  if (!sourcePresent) return { value: null, reason: 'NO_SOURCE' };
  if (!solverOk) return { value: null, reason: 'SOLVER_FAILED' };
  const I = Math.abs(current);
  const U = Math.abs(voltage);
  if (!Number.isFinite(I) || !Number.isFinite(U)) return { value: null, reason: 'SOLVER_FAILED' };
  if (I < 1e-7) return { value: null, reason: 'OPEN_CIRCUIT' };
  if (U < 1e-3) return { value: null, reason: 'SHORT_CIRCUIT' };
  return { value: U / I, reason: null };
}

function sampleBase(kind) {
  const parallel = kind === 'parallel';
  return {
    schemaVersion: 1,
    name: parallel ? '并联电阻与测量电路' : '串联电阻与测量电路',
    nodes: ['n0', 'n0s', 'n1', 'n2', 'n3', ...(parallel ? [] : ['n4'])].map((id) => ({ id })),
    components: [
      { id: 'bat', type: 'battery', nodes: ['n0', parallel ? 'n3' : 'n4'],
        params: { emf: parallel ? 3 : 6, r: 0.5 }, state: {} },
      { id: 'sw', type: 'switch', nodes: ['n0s', 'n1'], state: { closed: false } },
      { id: 'am', type: 'ammeter', nodes: ['n1', 'n2'], state: { range: 0.6 } },
      { id: 'r1', type: 'resistor', nodes: ['n2', 'n3'], params: { R: parallel ? 20 : 10 } },
      { id: 'r2', type: 'resistor', nodes: parallel ? ['n2', 'n3'] : ['n3', 'n4'],
        params: { R: parallel ? 10 : 20 } },
      { id: 'vm', type: 'voltmeter', nodes: ['n2', 'n3'], state: { range: 3 } },
    ],
    edges: [{ id: 'e0', from: 'n0', to: 'n0s' }],
    reference: parallel ? 'n3' : 'n4',
    probeComponent: 'r1',
    allowShortCircuit: false,
  };
}

/** Named examples used by Node tests and real-browser verification. */
export function createSampleDocument(kind = 'series', overrides = {}) {
  if (!['series', 'parallel'].includes(kind)) throw new Error(`未知样例 ${kind}`);
  const doc = sampleBase(kind);
  if (overrides.emf !== undefined) doc.components[0].params.emf = overrides.emf;
  if (overrides.internalResistance !== undefined) doc.components[0].params.r = overrides.internalResistance;
  for (const id of ['r1', 'r2']) {
    if (overrides[id] !== undefined) {
      doc.components.find((component) => component.id === id).params.R = overrides[id];
    }
  }
  if (overrides.switchClosed !== undefined) {
    doc.components.find((component) => component.id === 'sw').state.closed = overrides.switchClosed;
  }
  return doc;
}

export function createShortCircuitDocument({ allowShortCircuit = false } = {}) {
  return {
    schemaVersion: 1,
    name: '显式短路故障仿真',
    nodes: [{ id: 'n0' }, { id: 'n1' }],
    components: [
      { id: 'bat', type: 'battery', nodes: ['n0', 'n1'], params: { emf: 3, r: 0.5 } },
      { id: 'sw', type: 'switch', nodes: ['n0', 'n1'], state: { closed: true } },
    ],
    edges: [],
    reference: 'n1',
    allowShortCircuit,
  };
}
