/* Shared human-readable summaries for proposed experiment parameters. */
const ARG_LABELS = {
  kind: '示例类型', id: '元件 ID', closed: '开关', seconds: '推进秒数',
  r1: 'R1', r2: 'R2', emf: '电动势', params: '元件参数', state: '元件状态',
  document: '结构化文档', reactionId: '反应路线', routeId: '合成路线',
  element: '元素', mode: '显示模式', orbital: '亚层轨道', model: '目标模型',
  presetId: '教学预设', structure: '分子结构', workspace: '观察工作台',
  temperatureC: '温度', catalyst: '催化剂', reactantStates: '反应物物态',
  displayMode: '显示模式', moleculeId: '分子',
};
const ENUM_LABELS = {
  series: '串联电阻', parallel: '并联电阻', short: '受保护短路故障',
  true: '闭合/开启', false: '断开/关闭',
  solid: '固体', liquid: '液体', gas: '气体', aq: '溶液',
  ball: '球棍模型', space: '比例模型', skeleton: '骨架模型',
  cloud: '电子云', shell: '电子层',
};
const UNIT_LABELS = { degC: '°C', deg: '°', 'm/s2': 'm/s²', 'm/s^2': 'm/s²' };
const MOLECULE_LABELS = {
  H2O: '水', H2O2: '过氧化氢', CO2: '二氧化碳', CO: '一氧化碳', O2: '氧气',
  H2: '氢气', N2: '氮气', Cl2: '氯气', HCl: '氯化氢', NH3: '氨气',
  CH4: '甲烷', C2H4: '乙烯', C2H2: '乙炔', C2H6: '乙烷', C6H6: '苯',
  NaOH: '氢氧化钠', NaCl: '氯化钠', CaCO3: '碳酸钙', CaO: '氧化钙',
  CuO: '氧化铜', Fe2O3: '氧化铁', CuSO4: '硫酸铜', AgCl: '氯化银', BaSO4: '硫酸钡',
  C2H6O: '乙醇', C2H6O2: '乙二醇', C3H8O: '丙醇', CH3COOH: '乙酸',
  CH3CHO: '乙醛', CH3COOC2H5: '乙酸乙酯', C6H5OH: '苯酚', C6H5NH2: '苯胺',
};
const COMPONENT_LABELS = {
  battery: '电源', powerSupply: '电源', bulb: '灯泡', switch: '开关',
  ammeter: '电流表', voltmeter: '电压表', galvanometer: '灵敏电流计',
  rheostat: '滑动变阻器', resistor: '电阻', resistorBox: '电阻箱',
  fuse: '保险丝', capacitor: '电容器', diode: '二极管', led: '发光二极管',
  motor: '电动机', thermistor: '热敏电阻', photoresistor: '光敏电阻', gate: '逻辑门',
};

if (typeof document !== 'undefined' && !document.getElementById('vep-lab-format-css')) {
  const link = document.createElement('link');
  link.id = 'vep-lab-format-css';
  link.rel = 'stylesheet';
  link.href = new URL('./format.css?v=20261211b', import.meta.url).href;
  document.head.appendChild(link);
}

function escapeHTML(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function enumLabel(definition, value) {
  return definition?.enumLabels?.[value] ?? ENUM_LABELS[value];
}

function structureSummary(value, definition) {
  const id = value.moleculeId;
  const moleculeSchema = definition?.properties?.moleculeId
    || definition?.properties?.structure?.properties?.moleculeId;
  const moleculeLabel = moleculeSchema?.enumLabels?.[id] || MOLECULE_LABELS[id];
  const parts = [id ? `${id}${moleculeLabel ? ` · ${moleculeLabel}` : ''}` : '未选择分子'];
  const display = value.display?.mode || value.displayMode;
  if (display) parts.push(enumLabel(value.display || {}, display) || `显示 ${display}`);
  if (Array.isArray(value.atomIndices) && value.atomIndices.length) {
    parts.push(`选中 ${value.atomIndices.length} 个原子`);
  }
  if (Array.isArray(value.bondIndices) && value.bondIndices.length) {
    parts.push(`选中 ${value.bondIndices.length} 个键`);
  }
  return parts.join(' · ');
}

function circuitSummary(value) {
  const components = Array.isArray(value.components) ? value.components : [];
  const nodes = Array.isArray(value.nodes) ? value.nodes : [];
  const edges = Array.isArray(value.edges) ? value.edges : [];
  const complete = value.schemaVersion === 1 && nodes.length && components.length;
  const types = [...new Set(components.map((item) => COMPONENT_LABELS[item?.type] || item?.type).filter(Boolean))];
  const name = value.name ? `「${value.name}」` : '';
  const emptyReplacement = !components.length && !nodes.length
    ? '空白文档（确认后将替换当前电路，不能直接运行）' : '';
  const scale = emptyReplacement || `${complete ? name || '电路' : '未完成网表'}：${components.length} 个元件 · ${nodes.length} 个节点 · ${edges.length} 条导线`;
  return types.length ? `${scale}（${types.slice(0, 4).join('、')}${types.length > 4 ? '等' : ''}）` : scale;
}

export function humanValue(name, value, definition = {}) {
  if (value == null) return '未提供';
  const enumerated = enumLabel(definition, value);
  if (enumerated !== undefined && (!definition.enum || definition.enum.includes(value))) return enumerated;
  if (definition.unit === 'boolean' || definition.valueType === 'boolean') {
    return value === true || value === 1 ? '是' : '否';
  }
  if (typeof value === 'boolean') return value ? '开启' : '关闭';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return value.length ? `${value.length} 项` : '空列表';
  if (!Object.keys(value).length) return '未设置（使用默认）';
  if (value.moleculeId) return structureSummary(value, definition);
  if (Array.isArray(value.components) && Array.isArray(value.nodes)) return circuitSummary(value);
  if (name === 'reactantStates' || Object.values(value).every((item) => ['solid', 'liquid', 'gas', 'aq'].includes(item))) {
    return Object.entries(value).slice(0, 4)
      .map(([key, state]) => `${key} ${ENUM_LABELS[state] || state}`)
      .join('、') + (Object.keys(value).length > 4 ? '等' : '');
  }
  if (value.routeId) return `路线 ${value.routeId}`;
  const keys = Object.keys(value);
  const details = keys.slice(0, 3).map((key) => {
    const nested = definition.properties?.[key];
    const nestedValue = value[key];
    if (nested?.enumLabels?.[nestedValue] !== undefined) {
      return `${nested.label || ARG_LABELS[key] || key}=${nested.enumLabels[nestedValue]}`;
    }
    if (nestedValue && typeof nestedValue === 'object') return ARG_LABELS[key] || key;
    return `${ARG_LABELS[key] || key}=${String(nestedValue)}`;
  });
  return `${keys.length} 个字段：${details.join('、')}${keys.length > 3 ? '…' : ''}`;
}

export function labParamEntries(params, capability = {}) {
  return Object.entries(params || {})
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([name, value]) => {
      const definition = capability.parameters?.[name] || capability.properties?.[name] || {};
      const unit = definition.unit && !['dimensionless', 'mixed_declared_state_units'].includes(definition.unit)
        ? ` ${UNIT_LABELS[definition.unit] || definition.unit}` : '';
      return {
        name,
        label: definition.label || ARG_LABELS[name] || name,
        text: humanValue(name, value, definition),
        unit,
      };
    });
}

function isDefaultValue(name, value, capability) {
  const definition = capability.parameters?.[name] || capability.properties?.[name] || {};
  if (!Object.hasOwn(definition, 'default')) return false;
  return JSON.stringify(value) === JSON.stringify(definition.default);
}

function isContextImportant(name, params) {
  return (name === 'routeId' && params.workspace === 'route')
    || (name === 'reactionId' && params.workspace === 'reaction')
    || (name === 'structure' && ['structure', 'molecule'].includes(params.workspace))
    || name === 'document';
}

function isSummaryEntry(name, value, params, capability) {
  return isContextImportant(name, params) || !isDefaultValue(name, value, capability);
}

export function changedLabParams(params, capability = {}) {
  return Object.fromEntries(Object.entries(params || {})
    .filter(([name, value]) => isSummaryEntry(name, value, params || {}, capability)));
}

export function formatLabParams(params, capability = {}, options = {}) {
  const source = options.changedOnly === false ? params : changedLabParams(params, capability);
  const entries = labParamEntries(source, capability);
  const limit = options.limit ?? 4;
  const text = entries.slice(0, limit).map((entry) =>
    `${entry.label}=${entry.text}${entry.unit}`).join('；');
  const remaining = entries.length - Math.min(entries.length, limit);
  return `${text || '全部为默认参数'}${remaining > 0 ? `；另 ${remaining} 项修改` : ''}`;
}

export function labParamDetailsHTML(params, capability = {}, options = {}) {
  const allEntries = labParamEntries(params, capability);
  const changed = options.changedOnly === false
    ? allEntries : allEntries.filter((entry) => isSummaryEntry(
      entry.name, params[entry.name], params || {}, capability));
  const entries = options.all ? allEntries : changed;
  if (!entries.length) {
    return `<p class="lab-param-empty">${allEntries.length ? '本次没有非默认修改；完整参数可在下方展开核对。' : '使用当前实验参数，没有需要额外核对的字段。'}</p>`;
  }
  const list = (rows) => `<dl class="lab-param-detail">${rows.map((entry) =>
    `<dt>${escapeHTML(entry.label)}</dt><dd>${escapeHTML(entry.text)}${escapeHTML(entry.unit)}</dd>`).join('')}</dl>`;
  const unchanged = allEntries.filter((entry) => !entries.includes(entry));
  return `${list(entries)}${options.showAllDisclosure && unchanged.length
    ? `<details class="lab-param-disclosure"><summary>其余 ${unchanged.length} 项默认/附加参数</summary>${list(unchanged)}</details>` : ''}`;
}

const actionCapabilityCache = new Map();
export async function actionCapability(action, experiments = window.__EXPERIMENTS__ || []) {
  const item = experiments.find((entry) => entry.id === action?.experiment_id);
  const capabilities = item?.capabilities?.length ? item.capabilities : [item?.capability].filter(Boolean);
  const reference = capabilities.find((entry) => (entry.variantId || '') === (action?.variant_id || '')) || {};
  let capability = reference;
  if (!reference.parameters && reference.capabilityPath) {
    if (!actionCapabilityCache.has(reference.capabilityPath)) {
      const url = new URL(`../../${reference.capabilityPath}`, import.meta.url).href;
      actionCapabilityCache.set(reference.capabilityPath, fetch(url, { cache: 'no-store' })
        .then((response) => {
          if (!response.ok) throw new Error(`能力清单加载失败：${response.status}`);
          return response.json();
        })
        .catch((error) => {
          actionCapabilityCache.delete(reference.capabilityPath);
          throw error;
        }));
    }
    capability = await actionCapabilityCache.get(reference.capabilityPath);
  }
  if (action?.semantic_action) {
    const args = capability.semanticActions?.[action.semantic_action]?.argsSchema || {};
    return { parameters: args.properties || {} };
  }
  return capability;
}
