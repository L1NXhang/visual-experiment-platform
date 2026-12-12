/** Portal-host schema-driven control card for controlled experiments. */
import { LabHost } from './host.js';
import { formatLabParams, labParamDetailsHTML } from './format.js?v=20261211d';

const CART = 'physics.student-07-acceleration-force-mass';
const BINARY = 'physics.solar-system';
const registry = () => window.__EXPERIMENTS__ || [];
if (!document.getElementById('vep-lab-panel-css')) {
  const link = document.createElement('link');
  link.id = 'vep-lab-panel-css';
  link.rel = 'stylesheet';
  link.href = new URL('./lab-panel.css?v=20261212a', import.meta.url).href;
  document.head.appendChild(link);
}
const esc = (value) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const STOP_REASONS = {
  block: '到达阻挡点', stopped: '已停止', max_duration: '达到最长运行时间',
  insufficient_motion: '运动数据不足', completed: '已完成', cancelled: '已取消',
};
const STAGE_LABELS = { balance: '平衡摩擦力', force: '探究 a 与 F', mass: '探究 a 与 m' };
const ACTION_ARG_LABELS = {
  kind: '示例类型', id: '元件 ID', closed: '是否闭合', seconds: '推进秒数',
  r1: 'R1 电阻（Ω）', r2: 'R2 电阻（Ω）', emf: '电源电动势（V）',
  params: '元件参数 JSON', state: '元件状态 JSON', document: '结构化文档 JSON',
  reactionId: '反应路线', routeId: '合成路线', element: '元素', mode: '显示模式', orbital: '亚层轨道',
  model: '目标模型', presetId: '教学预设',
};
const MEASUREMENT_LABELS = {
  sourceVoltage: '电源电压', sourceCurrent: '电源电流', equivalentResistance: '等效电阻',
  probeCurrent: '探查点电流', probeVoltage: '探查点电压', probeResistance: '探查点电阻',
  seriesLoadResistance: '串联负载诊断', parallelLoadResistance: '并联负载诊断',
  faultCount: '故障数量', shortCircuit: '是否短路', openSwitchCount: '断开开关数',
  solverOk: '电路求解正常', simulationTime: '仿真时间', ammeterReading: '电流表读数',
  ammeterRange: '电流表量程', ammeterOverrange: '电流表超量程', voltmeterReading: '电压表读数',
  voltmeterRange: '电压表量程', voltmeterOverrange: '电压表超量程',
  galvanometerReading: '灵敏电流计读数', galvanometerRange: '灵敏电流计量程',
  galvanometerOverrange: '灵敏电流计超量程', componentCount: '元件数', nodeCount: '节点数', edgeCount: '导线数',
  rate_deg_h: '进动角速度', rate_over_k_deg_h: '归一化进动速率', period_s: '摆动周期',
  atomCount: '原子数', bondCount: '化学键数', meanBondLengthPm: '平均键长',
  maxBondLengthPm: '最大键长', maxRadiusAngstrom: '最大原子半径',
  reactionProgress: '机理动画进度（非转化率）', reactionTemperatureC: '当前演示温度',
  conditionSatisfied: '反应条件是否满足', mechanismStepIndex: '机理教学阶段',
  brokenBondCount: '断裂键数', formedBondCount: '形成键数', reactionTimeSeconds: '反应演示时间',
  selectedOrbitalElectrons: '所选亚层电子数', reactionRate: '反应速率',
};
const NULL_REASONS = {
  METER_NOT_PRESENT: '当前网表未接入该电表', METER_DAMAGED: '电表已损坏或保护动作',
  SOLVER_FAILED: '当前电路无法求解，请检查连接', NO_SOURCE: '当前没有可用电源',
  OPEN_CIRCUIT: '电路开路，无有效电流/电阻', SHORT_CIRCUIT: '检测到短路，未伪造电阻值',
  NO_PROBE_COMPONENT: '请先指定探查元件', PROBE_OPEN_OR_ZERO_CURRENT: '探查元件开路或电流为零',
  NO_ACTIVE_LOAD: '当前没有形成有效负载回路', measurement_pending: '尚未采集到数据',
  not_applicable_in_current_state: '当前实验状态下不适用', non_finite_model_value: '当前状态未得到有限数值，请完成所需操作或改变参数',
  station_unavailable: '实验站尚未就绪',
};
const UNIT_TEXT = {
  ohm: 'Ω', degree_C: '°C', degC: '°C', count: '', boolean: '', not_declared: '',
  dimensionless: '无单位', electron: '个电子', step: '阶段', bond: '个键', angstrom: 'Å',
};
const BOOLEAN_MEASUREMENTS = new Set([
  'conditionSatisfied', 'solverOk', 'shortCircuit', 'ammeterOverrange',
  'voltmeterOverrange', 'galvanometerOverrange', 'atomMappingComplete',
]);

const capabilityCache = new Map();
async function capabilityFor(experimentId, variantId) {
  const item = registry().find((entry) => entry.id === experimentId);
  const capabilities = item?.capabilities?.length ? item.capabilities : [item?.capability].filter(Boolean);
  const reference = capabilities.find((capability) => (capability.variantId || '') === (variantId || '')) || null;
  if (!reference) return null;
  if (reference.parameters && reference.measurements) return reference;
  if (!reference.capabilityPath) return null;
  if (!capabilityCache.has(reference.capabilityPath)) {
    const capabilityUrl = new URL(`../../${reference.capabilityPath}`, import.meta.url).href;
    capabilityCache.set(reference.capabilityPath, fetch(capabilityUrl, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`能力清单加载失败：${response.status}`);
        return response.json();
      })
      .catch((error) => {
        capabilityCache.delete(reference.capabilityPath);
        throw error;
      }));
  }
  return capabilityCache.get(reference.capabilityPath);
}

function fieldHTML(name, definition, value, attribute = 'data-lab-param', idPrefix = 'lab-param', required = true) {
  const id = `${idPrefix}-${name}`;
  const optional = attribute === 'data-lab-action-arg' && !required;
  const common = `id="${id}" name="${name}" ${attribute}="${name}"${optional ? ' data-raw-optional="true"' : ''}`;
  const label = esc(definition.label || (attribute === 'data-lab-action-arg' ? ACTION_ARG_LABELS[name] : name) || name);
  const unit = esc(definition.unit === 'dimensionless' ? '' : definition.unit || '');
  if (definition.type === 'boolean' && optional) {
    return `<label for="${id}">${label}<small>${unit || '不修改可留空'}</small><select ${common}><option value="">默认/不修改</option><option value="true" ${value === true ? 'selected' : ''}>闭合/开启</option><option value="false" ${value === false ? 'selected' : ''}>断开/关闭</option></select></label>`;
  }
  if (definition.type === 'boolean') {
    return `<label class="vep-lab-checkbox" for="${id}">${label}<input ${common} type="checkbox" ${value ? 'checked' : ''}></label>`;
  }
  if (definition.enum) {
    const values = definition.enum;
    const labels = definition.enumLabels || {};
    const placeholder = value == null ? '<option value="">请选择…</option>' : '';
    return `<label for="${id}">${label}<small>${unit}</small><select ${common}>${placeholder}${values.map((entry) => `<option value="${esc(entry)}" ${entry === value ? 'selected' : ''}>${esc(labels[entry] || entry)}</option>`).join('')}</select></label>`;
  }
  if (definition.type === 'object' || definition.type === 'array') {
    const empty = value == null || (definition.type === 'object'
      ? !Object.keys(value).length : !value.length);
    const placeholder = empty && definition.requiredKeys?.length
      ? `尚未载入${label}。请先使用下方的示例/加载动作，或粘贴完整文档；空对象不能直接运行。`
      : '';
    return `<label for="${id}">${label}<small>结构化文档${empty && definition.requiredKeys?.length ? ' · 必填，当前为空' : ''}</small><textarea ${common} rows="6" spellcheck="false" placeholder="${esc(placeholder)}">${esc(JSON.stringify(value ?? (definition.type === 'object' ? {} : []), null, 2))}</textarea></label>`;
  }
  if (!['number', 'integer'].includes(definition.type)) {
    return `<label for="${id}">${label}<small>${unit}</small><input ${common} type="text" value="${esc(value ?? '')}"></label>`;
  }
  return `<label for="${id}">${label}<small>${unit}</small><input ${common} type="number" value="${esc(value)}" min="${esc(definition.min)}" max="${esc(definition.max)}" step="${esc(definition.step || 'any')}"></label>`;
}

function parseField(input, definition) {
  if (input.dataset.rawOptional === 'true' && !input.value.trim()) return undefined;
  if (definition.type === 'boolean') {
    if (input.tagName === 'SELECT') return input.value === 'true';
    return input.checked;
  }
  if (definition.type === 'object' || definition.type === 'array') return JSON.parse(input.value);
  if (definition.type === 'number' || definition.type === 'integer') {
    if (!input.value.trim()) throw new Error(`${definition.label || input.name} 请填写有效数字`);
    const value = Number(input.value);
    if (!Number.isFinite(value)) throw new Error(`${definition.label || input.name} 不是有效数字`);
    return value;
  }
  if (definition.enum && definition.enum.length && typeof definition.enum[0] === 'number') {
    const value = Number(input.value);
    if (!definition.enum.includes(value)) throw new Error(`${definition.label || input.name} 选项无效`);
    return value;
  }
  return input.value;
}

const formatParams = (params, capability, options) => formatLabParams(params, capability, options);

function canonicalParams(params) {
  return JSON.stringify(Object.fromEntries(Object.entries(params || {}).sort(([a], [b]) => a.localeCompare(b))));
}

function formatMeasurement(item, definition = {}, name = '') {
  if (item == null) return { text: '暂无读数', reason: '请先运行或完成所需实验操作' };
  const value = typeof item === 'object' ? item.value : item;
  if (value == null || (typeof value === 'number' && !Number.isFinite(value))) {
    const code = typeof item === 'object'
      ? item.reasonCode || item.reason || item.nullReason || item.status : null;
    return { text: '暂无有效读数', reason: NULL_REASONS[code] || (code && code !== 'computed' ? code : '请完成所需操作后重试') };
  }
  if (definition.valueType === 'boolean' || typeof value === 'boolean'
      || BOOLEAN_MEASUREMENTS.has(name)
      || (definition.unit === 'boolean' && [0, 1].includes(value))) {
    return { text: value === true || value === 1 ? '是' : '否', reason: '' };
  }
  if (typeof value === 'number') {
    const abs = Math.abs(value);
    if (abs !== 0 && (abs >= 1e5 || abs < 1e-3)) return { text: value.toExponential(3), reason: '' };
    const digits = Math.abs(value) >= 100 ? 2 : Math.abs(value) >= 10 ? 3 : 4;
    return { text: String(Number(value.toFixed(digits))), reason: '' };
  }
  if (Array.isArray(value)) {
    return { text: `${value.length} 项数据`, reason: '', detail: JSON.stringify(value, null, 2) };
  }
  if (value && typeof value === 'object') {
    const text = Number.isInteger(value.count) && Number.isInteger(value.intervals)
      ? `${value.count} 个计数点 · ${value.intervals} 个间隔`
      : `${Object.keys(value).length} 个结构化字段`;
    return { text, reason: '', detail: JSON.stringify(value, null, 2) };
  }
  return { text: String(value), reason: '' };
}

class LabPanelController {
  constructor() {
    this.host = null;
    this.experimentId = '';
    this.variantId = '';
    this.capability = null;
    this.run = null;
    this.action = null;
    this.lastParams = null;
    this.semanticArgValues = {};
    this.routeCatalog = null;
    this.routeDefinition = null;
    this.routeCatalogToken = 0;
    this.token = 0;
    this.busy = false;
    this.progressSent = new Set();
    this.agentSession = null;
    this.agentBusy = false;
    this.root = document.createElement('section');
    this.root.id = 'vep-lab-panel';
    this.root.className = 'vep-lab-panel';
    this.root.hidden = true;
    this.root.setAttribute('aria-label', '受控实验运行面板');
    document.body.appendChild(this.root);
    document.addEventListener('click', (event) => {
      if (event.target.closest('[data-lab-toggle]')) this.toggle();
      if (event.target.closest('[data-lab-run]')) this.applyAndRun();
      const sample = event.target.closest('[data-lab-load-sample]');
      if (sample) this.loadStarterSample(sample.dataset.labLoadSample);
      if (event.target.closest('[data-lab-confirm-semantic]')) this.confirmProposedAction();
      const semantic = event.target.closest('[data-lab-action]');
      if (semantic) this.runSemanticAction(semantic.dataset.labAction);
      if (event.target.closest('[data-lab-close]')) this.setOpen(false);
      if (event.target.closest('[data-agent-stop]')) this.stopAgentDemo();
    });
  }

  client() { return window.VEPAgentClient; }

  attach({ frame, experimentId, variantId }) {
    let capability = null;
    // Parent routes for solar/holo open their first child by default even
    // though the hash may omit ?exp=.  Use the manifest's declared default so
    // Agent context and capability lookup refer to the same active station.
    if (!variantId) {
      const item = registry().find((entry) => entry.id === experimentId);
      const variants = item?.variants || [];
      if (variants.length) variantId = variants[0];
    }
    this.detach();
    this.experimentId = experimentId;
    this.variantId = variantId || '';
    this.capability = capability;
    this.run = null;
    this.action = null;
    this.lastParams = null;
    this.semanticArgValues = {};
    this.routeCatalog = null;
    this.routeDefinition = null;
    this.routeCatalogToken += 1;
    this.busy = false;
    this.agentSession = null;
    this.agentBusy = false;
    this.token += 1;
    const item = registry().find((entry) => entry.id === experimentId);
    const hasCapabilityReference = Boolean(item?.capability || item?.capabilities?.length);
    if (!hasCapabilityReference) { this.root.hidden = true; return; }
    this.root.hidden = false;
    this.root.classList.remove('is-open');
    document.body.dataset.labPanelOpen = 'false';
    this.renderShell('正在连接实验桥…');
    this.host = new LabHost({
      frame, experimentId, variantId: this.variantId,
      onEvent: (event) => {
        if (event.type === 'READY') this.showReadyForm();
      },
      onSecurityEvent: (event) => console.warn('lab bridge rejected message', event.reason),
    });
    this.host.attach();
    if (this.host.ready) this.showReadyForm();
    setTimeout(() => {
      if (this.host?.ready) this.showReadyForm();
      else if (this.host && !this.root.querySelector('[data-lab-run]')) {
        this.renderShell('实验桥连接较慢，仍可使用原实验页面。', true);
      }
    }, 12000);
  }

  async showReadyForm() {
    if (!this.host) return;
    const token = this.token;
    try {
      const capability = await capabilityFor(this.experimentId, this.variantId);
      if (token !== this.token || !this.host?.ready) return;
      this.capability = capability;
      if (!this.capability) {
        this.renderShell('注册表能力信息未加载，仍可使用原实验页面。', true);
        return;
      }
      if (!this.root.querySelector('[data-lab-run]')) this.renderForm();
    } catch (error) {
      if (token === this.token) this.renderShell(`能力信息加载失败：${error.message}`, true);
    }
  }

  detach() {
    this.token += 1;
    this.host?.detach({ cancel: true });
    this.host = null;
    this.capability = null;
    this.busy = false;
    this.agentSession = null;
    this.agentBusy = false;
    this.root.hidden = true;
    this.root.classList.remove('is-open');
    document.body.dataset.labPanelOpen = 'false';
  }

  toggle() { this.setOpen(!this.root.classList.contains('is-open')); }
  setOpen(open) {
    this.root.classList.toggle('is-open', open);
    document.body.dataset.labPanelOpen = String(open);
    this.root.querySelector('[data-lab-toggle]')?.setAttribute('aria-expanded', String(open));
  }

  syncStructuredReadback(payload) {
    const documentValue = payload?.topology?.document || payload?.document
      || payload?.state?.topology?.document || payload?.state?.document;
    if (!documentValue || typeof documentValue !== 'object') return;
    const input = this.root.querySelector('[data-lab-param="document"]');
    if (input) {
      input.value = JSON.stringify(documentValue, null, 2);
      const hint = input.closest('label')?.querySelector('small');
      if (hint) hint.textContent = '已从实验回读当前结构化文档';
    }
    if (Array.isArray(documentValue.components) && documentValue.components.length) {
      const tools = this.root.querySelector('[data-lab-sample-tools]');
      if (tools) tools.hidden = true;
      const runButton = this.root.querySelector('[data-lab-run]');
      if (runButton?.disabled && runButton.hasAttribute('title')) {
        runButton.disabled = false;
        runButton.textContent = '应用并运行';
        runButton.removeAttribute('title');
      }
    }
  }

  async loadRouteCatalog() {
    if (!['chemistry.micro.molecule-lab', 'chemistry.micro.organic-chemistry'].includes(this.experimentId)) return;
    const token = ++this.routeCatalogToken;
    const experimentId = this.experimentId;
    try {
      const catalog = await this.host.frame.contentWindow.__vepOrganicLab?.getCatalog?.()
        || await this.host.frame.contentWindow.__vepMoleculeLab?.getCatalog?.();
      if (token !== this.routeCatalogToken || experimentId !== this.experimentId) return;
      this.routeCatalog = catalog;
      await this.updateTemperatureGuidance();
    } catch { /* Optional teaching hint; schema validation remains authoritative. */ }
  }

  async selectedRouteDefinition() {
    const params = { ...this.defaultParams(), ...(this.lastParams || {}) };
    const routeId = this.root?.querySelector('[data-lab-param="routeId"], [data-lab-param="reactionId"]')?.value
      || params.routeId || params.reactionId;
    if (!routeId) return null;
    const routes = this.routeCatalog?.routes || [];
    const listed = routes.find((route) => route.id === routeId || route.routeId === routeId);
    if (listed) return listed;
    const api = this.host.frame.contentWindow.__vepOrganicLab || this.host.frame.contentWindow.__vepMoleculeLab;
    if (api?.getRoute) return api.getRoute(routeId);
    return null;
  }

  async updateTemperatureGuidance() {
    const input = this.root?.querySelector('[data-lab-param="temperatureC"]');
    if (!input) return;
    const route = await this.selectedRouteDefinition();
    if (!input.isConnected) return;
    this.routeDefinition = route;
    const hint = input.closest('label')?.querySelector('small');
    if (!hint) return;
    const conditions = route?.cond || route?.condition || route;
    const temperature = conditions?.temp || conditions?.temperature || conditions?.temperatureC;
    const allowed = Array.isArray(temperature) && temperature.length === 2
      ? temperature.map((value) => Number(value)) : null;
    if (allowed?.every(Number.isFinite)) {
      input.dataset.conditionRange = allowed.join('-');
      const step = route?.cond?.tempStep || route?.temperatureStep;
      const sliderMin = Number.isFinite(step?.min) ? step.min : null;
      const sliderMax = Number.isFinite(step?.max) ? step.max : null;
      const current = Number(input.value);
      const outside = Number.isFinite(current) && (current < allowed[0] || current > allowed[1])
        ? `；当前 ${current} °C 不满足该反应条件` : '';
      hint.textContent = `反应条件 ${allowed[0]}–${allowed[1]} °C${sliderMin !== null ? `；滑块范围 ${sliderMin}–${sliderMax} °C` : '；提交时校验本路线滑块范围和步长'}${outside}`;
      return;
    }
    if (typeof temperature === 'number') hint.textContent = `本路线参考反应温度 ${temperature} °C`;
  }

  updateSampleTools(params) {
    const tools = this.root?.querySelector('[data-lab-sample-tools]');
    if (!tools) return;
    const documentValue = params?.document;
    tools.hidden = Boolean(documentValue && typeof documentValue === 'object'
      && Array.isArray(documentValue.components) && documentValue.components.length);
  }

  async loadStarterSample(kind) {
    const actionDisclosure = this.root?.querySelector('.vep-lab-actions-disclosure');
    actionDisclosure?.setAttribute('open', '');
    const select = this.root?.querySelector('[data-lab-args-for="load_sample"] [data-lab-action-arg="kind"]');
    if (!select) {
      this.showError('请在“加载电路样例”动作中选择串联或并联。');
      return;
    }
    select.value = kind;
    const closed = this.root?.querySelector('[data-lab-args-for="load_sample"] [data-lab-action-arg="closed"]');
    if (closed) closed.value = 'true';
    await this.runSemanticAction('load_sample');
  }

  readableError(error) {
    const details = error?.details?.errors || error?.errors;
    if (Array.isArray(details) && details.length) {
      return details.slice(0, 3).map((item) => {
        const name = item.field || item.path || item.parameter || '';
        const label = this.capability?.parameters?.[name]?.label
          || this.capability?.semanticActions?.[this.action?.semantic_action]?.argsSchema?.properties?.[name]?.label
          || name;
        const rangeDetails = item.details || item;
        const range = item.code === 'PARAM_OUT_OF_RANGE' && Number.isFinite(rangeDetails.min)
          ? `（当前路线允许 ${rangeDetails.min}–${rangeDetails.max} °C）` : '';
        const step = item.code === 'PARAM_STEP_MISMATCH' && rangeDetails.step
          ? `；请按步长 ${rangeDetails.step} °C 调整` : '';
        return `${label ? `${label}：` : ''}${item.message || item.code || '参数无效'}${range}${step}`;
      }).join('；');
    }
    if (error instanceof SyntaxError) {
      const position = /position\s+(\d+)/i.exec(error.message);
      const location = position ? `约第 1 行第 ${Number(position[1]) + 1} 个字符` : '请检查高亮附近';
      return `结构化文档 JSON 格式有误（${location}）。请检查括号、引号、逗号是否成对；也可先载入教学样例再修改。`;
    }
    return error?.message || '操作失败，请检查参数后重试。';
  }

  renderActionResult(title, result) {
    const box = this.root.querySelector('.vep-lab-readings');
    if (!box) return;
    const source = result?.state && typeof result.state === 'object' ? result.state : result;
    const entries = Object.entries(source || {})
      .filter(([key, value]) => !['apiVersion', 'revision', 'topology', 'solution', 'result', 'applied'].includes(key)
        && ['string', 'number', 'boolean'].includes(typeof value))
      .slice(0, 10);
    const definitions = { ...(this.capability?.parameters || {}), ...(this.capability?.measurements || {}) };
    const params = Object.fromEntries(entries);
    box.hidden = false;
    box.innerHTML = `<h3>${esc(title)}</h3>${entries.length
      ? `<details class="lab-param-disclosure" open><summary>执行回执 · ${entries.length} 项状态</summary>${labParamDetailsHTML(params, { parameters: definitions })}</details>`
      : '<p class="lab-param-empty">动作已被实验接收，当前没有可展开的标量状态；请查看实验画面与读数。</p>'}`;
  }

  paramsFromForm() {
    // The server stores the complete normalized object, including advanced
    // and hidden defaults.  Start from those same defaults so an Agent
    // proposal can be replayed without dropping seed/n/readMode fields.
    // A proposal may carry advanced/hidden fields that have non-default
    // values.  They must survive even when no input is rendered for them;
    // otherwise confirmation and execution would silently differ.
    const params = { ...this.defaultParams(), ...(this.lastParams || {}) };
    for (const input of this.root.querySelectorAll('[data-lab-param]')) {
      const name = input.dataset.labParam;
      params[name] = parseField(input, this.capability.parameters[name]);
    }
    return params;
  }

  defaultParams() {
    return Object.fromEntries(Object.entries(this.capability.parameters)
      .filter(([, definition]) => definition.default !== undefined)
      .map(([name, definition]) => [name, definition.default]));
  }

  actionArgSchema(name) {
    return this.capability.semanticActions?.[name]?.argsSchema || {};
  }

  actionArgNames(name) {
    return Object.keys(this.actionArgSchema(name).properties || {});
  }

  actionArgsHTML(name) {
    const properties = this.actionArgSchema(name).properties || {};
    const names = Object.keys(properties);
    if (!names.length) return '';
    const schema = this.actionArgSchema(name);
    const required = new Set(schema.requiredKeys || schema.required || []);
    if (this.action?.semantic_action === name) {
      const args = this.action.args || {};
      return `<section class="vep-lab-proposal vep-lab-action-args-summary"><strong>待确认动作参数 · ${esc(formatParams(args, { parameters: properties }, { changedOnly: false }))}</strong>${labParamDetailsHTML(args, { parameters: properties }, { changedOnly: false })}<details class="lab-param-disclosure"><summary>查看完整动作参数</summary><pre>${esc(JSON.stringify(args, null, 2))}</pre></details></section>`;
    }
    const saved = this.semanticArgValues[name] || {};
    return `<div class="vep-lab-action-args" data-lab-args-for="${esc(name)}">${names.map((arg) => fieldHTML(
      arg, properties[arg], saved[arg], 'data-lab-action-arg', `lab-action-${name}`, required.has(arg),
    )).join('')}</div>`;
  }

  readActionArgs(name) {
    const box = [...this.root.querySelectorAll('[data-lab-args-for]')]
      .find((element) => element.dataset.labArgsFor === name);
    if (!box) return {};
    const args = {};
    for (const input of box.querySelectorAll('[data-lab-action-arg]')) {
      const value = parseField(input, this.actionArgSchema(name).properties[input.dataset.labActionArg]);
      if (value !== undefined) args[input.dataset.labActionArg] = value;
    }
    return args;
  }

  async markSemanticUsed(action, token) {
    if (!action?.id || !this.client()?.state.user) return;
    await this.client().api(`/lab/actions/${action.id}/complete`, {
      method: 'POST', body: JSON.stringify({ confirmed: true }),
    });
    if (token !== this.token) return;
  }

  renderShell(message, error = false) {
    this.root.innerHTML = `<button type="button" class="vep-lab-fab" data-lab-toggle aria-expanded="false">实验控制 <span>⌁</span></button>
      <div class="vep-lab-card"><header><div><p>CONTROLLED LAB</p><strong>${esc(this.capability?.experimentId || '实验')}</strong></div><button type="button" data-lab-close aria-label="收起实验面板">×</button></header>
      <p class="vep-lab-status ${error ? 'is-error' : ''}">${message}</p></div>`;
  }

  renderForm() {
    const allDefinitions = Object.entries(this.capability.parameters)
      .filter(([, definition]) => !definition.fixedByDefault);
    const basicNames = this.capability.basicParameterFields
      || allDefinitions.filter(([name]) => !['seed', 'readMode', 'measurementMode', 'n'].includes(name))
        .map(([name]) => name);
    const definitions = allDefinitions.filter(([name]) => basicNames.includes(name));
    const advanced = allDefinitions.filter(([name]) => !basicNames.includes(name));
    const defaults = { ...this.defaultParams(), ...(this.lastParams || {}) };
    const changedAdvanced = advanced.filter(([name]) => this.lastParams
      && JSON.stringify(this.lastParams[name]) !== JSON.stringify(this.defaultParams()[name]));
    const model = this.capability.modelBoundary || {};
    const title = this.capability.title || this.variantId
      || (this.experimentId === CART ? '小车加速度' : this.experimentId.split('.').pop());
    const actions = Object.entries(this.capability.semanticActions || {});
    const proposal = this.lastParams
      ? `<section class="vep-lab-proposal"><strong>待确认方案 · ${esc(formatParams(this.lastParams, this.capability))}</strong>${labParamDetailsHTML(this.lastParams, this.capability, { showAllDisclosure: true })}<details class="lab-param-disclosure"><summary>查看完整机器参数</summary><pre>${esc(JSON.stringify(this.lastParams, null, 2))}</pre></details></section>`
      : '';
    const emptyCircuit = this.experimentId === 'physics.circuit-lab'
      && (!defaults.document || !Array.isArray(defaults.document.components) || !defaults.document.components.length);
    const sampleTools = this.experimentId === 'physics.circuit-lab'
      ? `<div class="vep-lab-sample-tools" data-lab-sample-tools ${emptyCircuit ? '' : 'hidden'}><span>当前还没有可运行的电路。先载入教学样例，再按题目修改元件参数。</span><button type="button" data-lab-load-sample="series">载入并闭合串联</button><button type="button" data-lab-load-sample="parallel">载入并闭合并联</button></div>`
      : '';
    const fields = (entries) => entries.map(([name, definition]) => {
      const label = name === 'stage' && definition.enum
        ? { ...definition, enumLabels: { ...STAGE_LABELS, ...(definition.enumLabels || {}) } } : definition;
      return fieldHTML(name, label, defaults[name]);
    }).join('');
    this.root.innerHTML = `<button type="button" class="vep-lab-fab" data-lab-toggle aria-expanded="true">实验控制 <span>⌁</span></button>
      <div class="vep-lab-card"><header><div><p>CONTROLLED LAB · v${esc(this.capability.contractVersion)}</p><strong>${esc(title)}</strong></div><button type="button" data-lab-close aria-label="收起实验面板">×</button></header>
      ${proposal}
      <section class="vep-agent-demo-bar" data-agent-demo hidden aria-live="polite">
        <span><b>自动演示中</b><small data-agent-demo-status>等待浏览器执行…</small></span>
        <button type="button" data-agent-stop>停止演示</button>
      </section>
      <form id="vep-lab-form">${fields(definitions)}
        <p class="vep-lab-run-stage" role="status" hidden></p>
        ${sampleTools}
        ${advanced.length ? `<details class="vep-lab-advanced" ${changedAdvanced.length ? 'open' : ''}><summary>高级参数 · ${advanced.length} 项${changedAdvanced.length ? `（含方案修改 ${changedAdvanced.length} 项）` : ''}</summary><div class="vep-lab-advanced-grid">${fields(advanced)}</div></details>` : ''}
        <p class="vep-lab-error" role="alert"></p>
        ${this.lastParams?.semantic_action || this.action?.semantic_action ? '' : emptyCircuit
          ? '<button class="button button-primary" type="submit" data-lab-run disabled title="请先载入电路样例">请先载入电路样例</button>'
          : '<button class="button button-primary" type="submit" data-lab-run>应用并运行</button>'}
        ${this.action?.semantic_action ? `<button class="button button-primary" type="button" data-lab-confirm-semantic>确认执行：${esc(this.capability.semanticActions[this.action.semantic_action]?.label || this.action.semantic_action)}</button>` : ''}
      </form>
      ${actions.length ? `<details class="vep-lab-actions-disclosure" ${this.action?.semantic_action ? 'open' : ''}><summary>实验动作与记录 · ${actions.length} 项</summary><div class="vep-lab-actions">${actions.map(([name, action]) => `<div class="vep-lab-action-item">${this.actionArgsHTML(name)}<button type="button" data-lab-action="${esc(name)}">${esc(action.label || name)}</button></div>`).join('')}</div></details>` : ''}
      <div class="vep-lab-readings" hidden></div>
      <p class="vep-lab-note">${esc(model.summary || '')}<br>结果来自客户端仿真，不是权威实测；需登录后保存运行记录。</p></div>`;
    this.root.querySelector('#vep-lab-form').addEventListener('submit', (event) => {
      event.preventDefault(); this.applyAndRun();
    });
    for (const name of ['routeId', 'reactionId']) {
      this.root.querySelector(`[data-lab-param="${name}"]`)?.addEventListener('change', () => {
        this.updateTemperatureGuidance();
      });
    }
    this.root.querySelector('[data-lab-param="temperatureC"]')?.addEventListener('input', () => {
      this.updateTemperatureGuidance();
    });
    this.updateSampleTools(defaults);
    if (['chemistry.micro.molecule-lab', 'chemistry.micro.organic-chemistry'].includes(this.experimentId)) {
      this.loadRouteCatalog();
    }
    this.setOpen(true);
  }

  showError(message) {
    const box = this.root.querySelector('.vep-lab-error');
    if (box) box.textContent = message;
  }

  async confirmProposedAction() {
    const proposed = this.action;
    const name = proposed?.semantic_action;
    if (!name || this.busy) return;
    this.busy = true;
    const token = this.token;
    const client = this.client();
    try {
      if (client?.state.user) {
        await client.api(`/lab/actions/${proposed.id}/confirm`, {
          method: 'POST',
          body: JSON.stringify({ confirmed: true, expected_revision: this.host.revision }),
        });
      }
      if (token !== this.token) return;
      const result = await this.host.action(name, proposed.args || {}, {
        revision: this.host.revision, requestId: `agent-${proposed.id}`,
      });
      await this.markSemanticUsed(proposed, token);
      if (token !== this.token) return;
      const agentWaiting = this.agentSession?.status === 'waiting_browser'
        && this.agentSession.action?.id === proposed.id;
      this.syncStructuredReadback(result);
      this.action = null;
      this.lastParams = null;
      this.renderForm();
      this.renderActionResult(this.capability.semanticActions[name]?.label || name, result);
      if (agentWaiting || this.agentSession?.status === 'waiting_student') {
        await this.completeAgentReceipt({
          success: true, runId: null, revision: this.host.revision,
          measurements: result.measurements || result.values || result.state?.measurements || {},
          saved: true, token,
        });
      }
    } catch (error) {
      this.showError(this.readableError(error));
      if (['waiting_browser', 'waiting_student'].includes(this.agentSession?.status)) {
        await this.completeAgentReceipt({
          success: false, error: this.readableError(error),
          errorCode: error.code || 'SEMANTIC_ACTION_FAILED', token,
        });
      }
    } finally {
      this.busy = false;
    }
  }

  async runSemanticAction(name) {
    if (this.busy || !this.host?.ready || !this.capability.semanticActions?.[name]) return;
    const definition = this.capability.semanticActions[name];
    this.busy = true;
    this.showError('');
    const token = this.token;
    const expectedUserId = this.client()?.state.user?.id ?? null;
    let action = null;
    try {
      const params = this.paramsFromForm();
      const args = this.readActionArgs(name);
      this.semanticArgValues[name] = args;
      const client = this.client();
      if (client?.state.user) {
        const proposal = await client.api('/lab/actions', {
          method: 'POST', body: JSON.stringify({
            experiment_id: this.experimentId, variant_id: this.variantId,
            params, args, expected_revision: this.host.revision,
            action_type: definition.actionType, semantic_action: name,
            client_request_id: client.requestId(`lab-${name}`),
          }),
        });
        action = proposal.action || proposal;
        await client.api(`/lab/actions/${action.id}/confirm`, {
          method: 'POST', body: JSON.stringify({ confirmed: true, expected_revision: this.host.revision }),
        });
      }
      if (token !== this.token || (client?.state.user?.id ?? null) !== expectedUserId) return;
      const result = await this.host.action(name, args, {
        revision: this.host.revision, requestId: `ui-${name}-${Date.now()}`,
      });
      await this.markSemanticUsed(action, token);
      if (token !== this.token) return;
      this.syncStructuredReadback(result);
      this.renderActionResult(`${definition.label || name} · 已执行`, result);
    } catch (error) {
      if (token === this.token) this.showError(this.readableError(error));
    } finally {
      this.busy = false;
    }
  }

  async ensureAction(params) {
    const client = this.client();
    if (!client?.state.user) return null;
    const sameParams = this.action && canonicalParams(this.action.params) === canonicalParams(params);
    const reusable = sameParams && this.action.state === 'proposed' ? this.action : null;
    // An autonomous proposal is confirmed by the server before the browser
    // receives it.  Bind this run to that exact action instead of creating a
    // second one.  Used actions are never reused for a later click.
    let action = sameParams && this.action.state === 'confirmed' ? this.action : reusable;
    if (!action) {
      const proposal = await client.api('/lab/actions', {
        method: 'POST', body: JSON.stringify({
          experiment_id: this.experimentId, variant_id: this.variantId,
          params, expected_revision: this.host.revision,
          action_type: 'configure_and_run', client_request_id: client.requestId('lab-action'),
          conversation_id: this.action?.conversation_id || undefined,
          turn_id: this.action?.turn_id || undefined,
        }),
      });
      action = proposal.action || proposal;
    }
    // Clicking "应用并运行" is the separate student confirmation, including
    // for a proposal created by Agent in the conversation view.
    const confirmed = await client.api(`/lab/actions/${action.id}/confirm`, {
      method: 'POST', body: JSON.stringify({ confirmed: true, expected_revision: this.host.revision }),
    });
    this.action = confirmed.action || confirmed;
    return this.action;
  }

  async applyAndRun() {
    if (this.busy) return;
    if (!this.host?.ready) { this.showError('实验桥尚未就绪'); return; }
    if (this.experimentId === 'physics.circuit-lab') {
      const input = this.root.querySelector('[data-lab-param="document"]');
      try {
        const documentValue = JSON.parse(input?.value || 'null');
        if (!Array.isArray(documentValue?.components) || documentValue.components.length === 0) {
          this.showError('当前还没有可运行的电路，请先载入串联或并联教学样例。');
          return;
        }
      } catch {
        this.showError('电路文档不是有效 JSON，请先修正文档或重新载入教学样例。');
        return;
      }
    }
    this.busy = true;
    const button = this.root.querySelector('[data-lab-run]');
    if (button) { button.disabled = true; button.textContent = '准备参数…'; }
    this.showError('');
    this.setRunStage('正在校验并应用参数…', 'configure');
    const token = this.token;
    const expectedUserId = this.client()?.state.user?.id ?? null;
    const sameSession = () => token === this.token
      && (this.client()?.state.user?.id ?? null) === expectedUserId;
    try {
      const params = this.paramsFromForm();
      this.lastParams = params;
      await this.ensureAction(params).catch((error) => {
        // Manual guest runs are allowed; for a logged-in user a failed audit
        // binding must not silently claim a saved run.
        if (this.client()?.state.user) throw error;
        return null;
      });
      if (!sameSession()) throw Object.assign(new Error('账号或实验已切换，请重新运行'), { code: 'SESSION_CHANGED' });
      const configured = await this.host.configure(this.host.revision, params, { timeoutMs: 15000 });
      if (!sameSession()) throw Object.assign(new Error('账号或实验已切换，请重新运行'), { code: 'SESSION_CHANGED' });
      const revision = configured.revision ?? this.host.revision;
      this.setRunStage('参数已生效，正在运行模型并生成结果…', 'run');
      if (button) button.textContent = '实验运行中…';
      const result = await this.host.run(revision, { timeoutMs: 20000 });
      if (!sameSession()) throw Object.assign(new Error('账号或实验已切换，请重新运行'), { code: 'SESSION_CHANGED' });
      const runId = result.runId || result.result?.runId || this.host.activeRunId || `local-${Date.now()}`;
      this.setRunStage('正在读取本次测量与状态…', 'measure');
      let measurementPayload = {};
      try {
        measurementPayload = await this.host.getMeasurements(runId, { revision, timeoutMs: 10000 });
      } catch (error) {
        // Older adapters may embed values in RESULT; inspect both below.
        console.warn('getMeasurements unavailable', error);
      }
      if (token !== this.token) return;
      const payload = result.result || result;
      const measurements = measurementPayload.values || measurementPayload.measurements
        || result.measurements || payload.measurements || result.values || payload.values || {};
      this.run = { runId, revision, params, measurements, result: payload };
      this.runSucceeded = true;
      this.renderReadings();
      this.setRunStage('运行完成，正在保存学习记录…', 'save');
      const saved = await this.saveReceipt({ expectedUserId, token });
      this.setRunStage('', 'done');
      if (['waiting_browser', 'waiting_student'].includes(this.agentSession?.status)) {
        await this.completeAgentReceipt({
          success: true, runId, revision, measurements, saved: saved !== false,
          params, token,
        });
      }
    } catch (error) {
      this.runSucceeded = false;
      if (token === this.token) {
        this.showError(this.readableError(error));
        this.setRunStage('本次未完成，请按提示修正后重试。', 'error');
        if (['waiting_browser', 'waiting_student'].includes(this.agentSession?.status)) {
          await this.completeAgentReceipt({
            success: false, error: this.readableError(error),
            errorCode: error.code || 'BROWSER_EXECUTION_FAILED', token,
          });
        }
      }
    } finally {
      this.busy = false;
      if (token === this.token && button) {
        button.disabled = false;
        button.textContent = this.runSucceeded ? '再次运行' : '重试';
      }
    }
  }

  setRunStage(message, stage = '') {
    const box = this.root.querySelector('.vep-lab-run-stage');
    if (!box) return;
    box.hidden = !message;
    box.dataset.stage = stage;
    box.textContent = message;
  }

  readingEntries() {
    if (!this.run) return [];
    const definitions = this.capability?.measurements || {};
    const preferred = this.capability?.preferredMeasurements;
    if (preferred?.length) {
      return preferred.filter((name) => definitions[name]).map((name) => [
        definitions[name].label || MEASUREMENT_LABELS[name] || name,
        this.run.measurements[name],
        definitions[name].displayUnit || definitions[name].unit || '',
        definitions[name], name,
      ]);
    }
    if (this.experimentId === CART) {
      return [
        ['模型 a', this.run.measurements.accelerationModel, 'm/s²'],
        ['逐差 a', this.run.measurements.accelerationByDifference, 'm/s²'],
        ['拟合 a', this.run.measurements.accelerationByFit, 'm/s²'],
        ['计数点', this.run.measurements.countingPoints, '个'],
        ['停止原因', STOP_REASONS[this.run.result?.stopReason] || this.run.result?.stopReason, ''],
      ];
    }
    if (this.experimentId === BINARY) {
      return [
        ['r₁', this.run.measurements.radius1, 'au'],
        ['r₂', this.run.measurements.radius2, 'au'],
        ['周期', this.run.measurements.period, 's'],
        ['角速度', this.run.measurements.angularVelocity, 'rad/s'],
        ['半径比', this.run.measurements.radiusRatio, ''],
      ];
    }
    return Object.entries(definitions).slice(0, 6).map(([name, definition]) => [
      definition.label || MEASUREMENT_LABELS[name] || name,
      this.run.measurements[name], definition.displayUnit || definition.unit || '', definition,
    ]);
  }

  renderReadingRows(entries) {
    return entries.map(([label, item, rawUnit, definition = {}, name = '']) => {
      const unit = UNIT_TEXT[rawUnit] ?? rawUnit;
      const formatted = formatMeasurement(item, definition, name);
      const showUnit = BOOLEAN_MEASUREMENTS.has(name) ? '' : (unit === 'not_declared' ? '' : unit);
      return `<p class="${formatted.reason ? 'has-reason' : ''}"><span>${esc(label)}</span><b>${esc(formatted.text)}</b><em>${esc(showUnit)}</em>${formatted.reason ? `<small>${esc(formatted.reason)}</small>` : ''}${formatted.detail ? `<details class="lab-param-disclosure"><summary>查看完整数据</summary><pre>${esc(formatted.detail)}</pre></details>` : ''}</p>`;
    }).join('');
  }

  renderReadings() {
    const box = this.root.querySelector('.vep-lab-readings');
    if (!box) return;
    box.hidden = false;
    const preferredNames = this.capability?.preferredMeasurements?.filter((name) => this.capability.measurements?.[name]);
    const primary = this.readingEntries();
    const primaryNames = new Set(preferredNames || []);
    const definitions = this.capability?.measurements || {};
    const other = preferredNames
      ? Object.entries(definitions).filter(([name]) => !primaryNames.has(name)).map(([name, definition]) => [
        definition.label || MEASUREMENT_LABELS[name] || name,
        this.run.measurements[name], definition.displayUnit || definition.unit || '', definition, name,
      ])
      : Object.entries(definitions).slice(6).map(([name, definition]) => [
        definition.label || MEASUREMENT_LABELS[name] || name,
        this.run.measurements[name], definition.displayUnit || definition.unit || '', definition, name,
      ]);
    box.innerHTML = `<h3>本次读数 <small>客户端仿真</small></h3><div>${this.renderReadingRows(primary)}</div>${other.length ? `<details class="vep-lab-more-readings"><summary>全部测量与诊断 · 另有 ${other.length} 项</summary><div>${this.renderReadingRows(other)}</div></details>` : ''}<details class="vep-lab-run-id"><summary>运行编号与证据状态</summary><code>${esc(this.run.runId)}</code><small>客户端仿真报告，不作为权威实测或成绩。</small></details><p class="vep-lab-saved">${this.client()?.state.user ? '正在保存运行回执…' : '游客运行仅保留在当前页面，登录后可保存学习记录。'}</p>`;
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  async saveReceipt({ expectedUserId = null, token = this.token } = {}) {
    const client = this.client();
    if (!client?.state.user || !this.run) return;
    if ((client.state.user.id ?? null) !== expectedUserId || token !== this.token) return;
    const { runId, revision, params, measurements, result } = this.run;
    const action = this.action;
    try {
      await client.api('/lab/runs', {
        method: 'POST', body: JSON.stringify({
          run_id: runId, action_id: action?.id || null,
          experiment_id: this.experimentId, variant_id: this.variantId,
          session_id: this.host?.sessionId || null, request_id: runId,
          conversation_id: action?.conversation_id || null,
          turn_id: action?.turn_id || null,
          revision, params, result, measurements,
          provenance: 'client_simulation', status: 'succeeded',
        }),
      });
      // A logout/login may complete while the run POST is in flight.  Never
      // send the old run's progress event with the new account's cookie.
      if (token !== this.token || (client.state.user?.id ?? null) !== expectedUserId) return;
      const eventId = `run-${runId}`.replace(/[^A-Za-z0-9_.:-]/g, '-').slice(0, 100);
      if (!this.progressSent.has(eventId)) {
        await client.api('/progress/events', { method: 'POST', body: JSON.stringify({
          client_event_id: eventId.length >= 8 ? eventId : client.requestId('run'),
          experiment_id: this.experimentId, variant_id: this.variantId,
          kind: 'run_succeeded', evidence_id: runId.slice(0, 160),
          payload: { run_id: runId, revision },
        }) });
        this.progressSent.add(eventId);
      }
      const saved = this.root.querySelector('.vep-lab-saved');
      if (saved) saved.textContent = '运行与学习进度已保存到当前账号。';
      return true;
    } catch (error) {
      const saved = this.root.querySelector('.vep-lab-saved');
      if (saved) saved.textContent = `读数已生成，但保存失败：${error.message}`;
      return false;
    }
  }

  setAgentDemo(session) {
    this.agentSession = session || null;
    const bar = this.root.querySelector('[data-agent-demo]');
    if (!bar) return;
    const active = Boolean(session?.auto_demo
      && ['waiting_browser', 'waiting_student', 'running'].includes(session.status));
    bar.hidden = !active;
    const status = bar.querySelector('[data-agent-demo-status]');
    if (status) {
      status.textContent = session?.status === 'waiting_browser'
        ? '方案已确认，正在交给实验页执行…'
        : session?.status === 'running' ? '模型正在决定下一步…' : '已停止';
    }
  }

  async stopAgentDemo() {
    const sessionId = this.agentSession?.session_id;
    if (!sessionId) return;
    try {
      await this.client()?.api(`/agent/sessions/${encodeURIComponent(sessionId)}/stop`, {
        method: 'POST', body: '{}',
      });
    } catch {}
    this.setAgentDemo({ ...this.agentSession, status: 'cancelled' });
    this.showError('已停止自动演示；当前实验不会继续执行后续步骤。');
  }

  async completeAgentReceipt({ success, runId, revision, measurements, saved, error, errorCode, token }) {
    const session = this.agentSession;
    if (!session?.session_id || this.agentBusy || token !== this.token) return;
    if (session.action && session.action.id !== session.pending_action_id
        && session.status === 'waiting_browser' && !session.action.id) return;
    this.agentBusy = true;
    let nextAction = null;
    this.setAgentDemo({ ...session, status: 'running' });
    try {
      const result = await this.client().api(
        `/agent/sessions/${encodeURIComponent(session.session_id)}/receipt`,
        { method: 'POST', body: JSON.stringify({
          action_id: session.action?.id || session.pending_action_id,
          session_revision: session.revision,
          success, run_id: runId, revision,
          measurements, saved, error, error_code: errorCode,
        }) });
      if (token !== this.token) return;
      this.setAgentDemo(result);
      this.onAgentSession?.(result);
      nextAction = result.status === 'waiting_browser' && result.action?.auto_execute
        ? result.action : null;
    } catch (receiptError) {
      this.showError(`Agent 回执失败：${receiptError.message}`);
      this.setAgentDemo({ ...session, status: 'stopped' });
    } finally {
      this.agentBusy = false;
    }
    if (nextAction) await this.executeAgentAction(nextAction, token);
  }

  async executeAgentAction(action, token = this.token) {
    if (!action || token !== this.token) return;
    if (action.experiment_id !== this.experimentId
        || (action.variant_id || '') !== this.variantId) {
      this.showError('Agent 动作属于另一个实验，已阻止在当前页面执行。');
      return;
    }
    const sessionId = this.agentSession?.session_id;
    if (sessionId && action.auto_execute) {
      try {
        const current = await this.client().api(`/agent/sessions/${encodeURIComponent(sessionId)}`);
        if (current.status === 'cancelled' || current.status === 'stopped'
            || current.pending_action_id !== action.id) return;
      } catch {
        return;
      }
    }
    if (token !== this.token) return;
    this.action = action;
    this.lastParams = action.params;
    this.renderForm();
    this.setAgentDemo(this.agentSession);
    this.setOpen(true);
    if (action.semantic_action) await this.confirmProposedAction();
    else await this.applyAndRun();
  }
}

window.__vepLabPanel = new LabPanelController();
window.VEPLabBridge = {
  attach: (options) => window.__vepLabPanel.attach(options),
  detach: () => window.__vepLabPanel.detach(),
  propose(action) {
    if (!action) return;
    const panel = window.__vepLabPanel;
    if (action.experiment_id !== panel.experimentId || (action.variant_id || '') !== panel.variantId) {
      location.hash = `#/experiment/${encodeURIComponent(action.experiment_id)}${action.variant_id ? `?exp=${encodeURIComponent(action.variant_id)}` : ''}`;
      sessionStorage.setItem('vep.pendingLabAction', JSON.stringify(action));
      return;
    }
    panel.action = action;
    panel.lastParams = action.params;
    panel.renderForm();
    panel.setOpen(true);
    panel.showError(action.semantic_action
      ? '这是 Agent 生成的待确认动作；核对后点击“确认执行”。'
      : '这是 Agent 生成的待确认方案；核对参数后点击“应用并运行”。');
  },
  getCurrentRun: () => window.__vepLabPanel.run,
  subscribe: () => () => {},
};
