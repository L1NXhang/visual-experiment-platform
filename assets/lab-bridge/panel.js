/** Portal-host schema-driven control card for controlled experiments. */
import { LabHost } from './host.js';
import { formatLabParams, labParamDetailsHTML } from './format.js?v=20261211a';

const CART = 'physics.student-07-acceleration-force-mass';
const BINARY = 'physics.solar-system';
const registry = () => window.__EXPERIMENTS__ || [];
if (!document.getElementById('vep-lab-panel-css')) {
  const link = document.createElement('link');
  link.id = 'vep-lab-panel-css';
  link.rel = 'stylesheet';
  link.href = new URL('./lab-panel.css', import.meta.url).href;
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
  model: '目标模型',
};

function capabilityFor(experimentId, variantId) {
  const item = registry().find((entry) => entry.id === experimentId);
  const capabilities = item?.capabilities?.length ? item.capabilities : [item?.capability].filter(Boolean);
  return capabilities.find((capability) => (capability.variantId || '') === (variantId || '')) || null;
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

function formatMeasurement(item) {
  if (item == null) return '—';
  const value = typeof item === 'object' ? item.value : item;
  if (value == null) return '数据不足';
  if (typeof value === 'number') {
    if (Math.abs(value) >= 1e5 || Math.abs(value) < 1e-3) return value.toExponential(4);
    return String(Number(value.toFixed(5)));
  }
  return String(value);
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
    this.token = 0;
    this.busy = false;
    this.progressSent = new Set();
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
    });
  }

  client() { return window.VEPAgentClient; }

  attach({ frame, experimentId, variantId }) {
    let capability = capabilityFor(experimentId, variantId);
    // Parent routes for solar/holo open their first child by default even
    // though the hash may omit ?exp=.  Use the manifest's declared default so
    // Agent context and capability lookup refer to the same active station.
    if (!capability && !variantId) {
      const item = registry().find((entry) => entry.id === experimentId);
      const variants = item?.variants || [];
      if (variants.length) {
        variantId = variants[0];
        capability = capabilityFor(experimentId, variantId);
      }
    }
    this.detach();
    this.experimentId = experimentId;
    this.variantId = variantId || '';
    this.capability = capability;
    this.run = null;
    this.action = null;
    this.lastParams = null;
    this.semanticArgValues = {};
    this.busy = false;
    this.token += 1;
    if (!capability) { this.root.hidden = true; return; }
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

  showReadyForm() {
    if (!this.host) return;
    this.capability = capabilityFor(this.experimentId, this.variantId);
    if (!this.capability) {
      this.renderShell('注册表能力信息未加载，仍可使用原实验页面。', true);
      return;
    }
    if (!this.root.querySelector('[data-lab-run]')) this.renderForm();
  }

  detach() {
    this.token += 1;
    this.host?.detach({ cancel: true });
    this.host = null;
    this.capability = null;
    this.busy = false;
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
    }
  }

  updateSampleTools(params) {
    const tools = this.root?.querySelector('[data-lab-sample-tools]');
    if (!tools) return;
    const documentValue = params?.document;
    tools.hidden = Boolean(documentValue && typeof documentValue === 'object'
      && Array.isArray(documentValue.components) && documentValue.components.length);
  }

  async loadStarterSample(kind) {
    const select = this.root?.querySelector('[data-lab-args-for="load_sample"] [data-lab-action-arg="kind"]');
    if (!select) {
      this.showError('请在“加载电路样例”动作中选择串联或并联。');
      return;
    }
    select.value = kind;
    await this.runSemanticAction('load_sample');
  }

  readableError(error) {
    const details = error?.details?.errors;
    if (Array.isArray(details) && details.length) {
      return details.slice(0, 3).map((item) => {
        const name = item.field || item.path || item.parameter || '';
        const label = this.capability?.parameters?.[name]?.label
          || this.capability?.semanticActions?.[this.action?.semantic_action]?.argsSchema?.properties?.[name]?.label
          || name;
        return `${label ? `${label}：` : ''}${item.message || item.code || '参数无效'}`;
      }).join('；');
    }
    if (error instanceof SyntaxError) return `结构化文档不是有效 JSON：${error.message}`;
    return error?.message || '操作失败，请检查参数后重试。';
  }

  renderActionResult(title, result) {
    const box = this.root.querySelector('.vep-lab-readings');
    if (!box) return;
    const source = result?.state && typeof result.state === 'object' ? result.state : result;
    const entries = Object.entries(source || {})
      .filter(([key, value]) => !['apiVersion', 'revision', 'topology', 'solution', 'result'].includes(key)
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
      ? `<div class="vep-lab-sample-tools" data-lab-sample-tools ${emptyCircuit ? '' : 'hidden'}><span>当前还没有可运行的电路。先载入教学样例，再按题目修改元件参数。</span><button type="button" data-lab-load-sample="series">载入串联样例</button><button type="button" data-lab-load-sample="parallel">载入并联样例</button></div>`
      : '';
    const fields = (entries) => entries.map(([name, definition]) => {
      const label = name === 'stage' && definition.enum
        ? { ...definition, enumLabels: { ...STAGE_LABELS, ...(definition.enumLabels || {}) } } : definition;
      return fieldHTML(name, label, defaults[name]);
    }).join('');
    this.root.innerHTML = `<button type="button" class="vep-lab-fab" data-lab-toggle aria-expanded="true">实验控制 <span>⌁</span></button>
      <div class="vep-lab-card"><header><div><p>CONTROLLED LAB · v${esc(this.capability.contractVersion)}</p><strong>${esc(title)}</strong></div><button type="button" data-lab-close aria-label="收起实验面板">×</button></header>
      ${proposal}
      <form id="vep-lab-form">${fields(definitions)}
        ${sampleTools}
        ${advanced.length ? `<details class="vep-lab-advanced" ${changedAdvanced.length ? 'open' : ''}><summary>高级参数 · ${advanced.length} 项${changedAdvanced.length ? `（含方案修改 ${changedAdvanced.length} 项）` : ''}</summary><div class="vep-lab-advanced-grid">${fields(advanced)}</div></details>` : ''}
        <p class="vep-lab-error" role="alert"></p>
        ${this.lastParams?.semantic_action || this.action?.semantic_action ? '' : '<button class="button button-primary" type="submit" data-lab-run>应用并运行</button>'}
        ${this.action?.semantic_action ? `<button class="button button-primary" type="button" data-lab-confirm-semantic>确认执行：${esc(this.capability.semanticActions[this.action.semantic_action]?.label || this.action.semantic_action)}</button>` : ''}
      </form>
      ${actions.length ? `<div class="vep-lab-actions">${actions.map(([name, action]) => `<div class="vep-lab-action-item">${this.actionArgsHTML(name)}<button type="button" data-lab-action="${esc(name)}">${esc(action.label || name)}</button></div>`).join('')}</div>` : ''}
      <div class="vep-lab-readings" hidden></div>
      <p class="vep-lab-note">${esc(model.summary || '')}<br>结果来自客户端仿真，不是权威实测；需登录后保存运行记录。</p></div>`;
    this.root.querySelector('#vep-lab-form').addEventListener('submit', (event) => {
      event.preventDefault(); this.applyAndRun();
    });
    this.updateSampleTools(defaults);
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
      this.syncStructuredReadback(result);
      this.action = null;
      this.lastParams = null;
      this.renderForm();
      this.renderActionResult(this.capability.semanticActions[name]?.label || name, result);
    } catch (error) {
      this.showError(this.readableError(error));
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
    const reusable = this.action && canonicalParams(this.action.params) === canonicalParams(params)
        && this.action.state === 'proposed' ? this.action : null;
    // A confirmed action is consumed by exactly one run.  Never reuse it for
    // a second click (or after a failed save); create a fresh proposal below.
    let action = reusable;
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
    this.busy = true;
    const button = this.root.querySelector('[data-lab-run]');
    if (button) button.disabled = true;
    this.showError('');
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
      const result = await this.host.run(revision, { timeoutMs: 20000 });
      if (!sameSession()) throw Object.assign(new Error('账号或实验已切换，请重新运行'), { code: 'SESSION_CHANGED' });
      const runId = result.runId || result.result?.runId || this.host.activeRunId || `local-${Date.now()}`;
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
      this.renderReadings();
      await this.saveReceipt({ expectedUserId, token });
    } catch (error) {
      if (token === this.token) this.showError(this.readableError(error));
    } finally {
      this.busy = false;
      if (token === this.token && button) { button.disabled = false; button.textContent = '再次运行'; }
    }
  }

  readingEntries() {
    if (!this.run) return [];
    const definitions = this.capability?.measurements || {};
    const preferred = this.capability?.preferredMeasurements;
    if (preferred?.length) {
      return preferred.filter((name) => definitions[name]).map((name) => [
        definitions[name].label || name,
        this.run.measurements[name],
        definitions[name].displayUnit || definitions[name].unit || '',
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
    return Object.entries(definitions).slice(0, 8).map(([name, definition]) => [
      definition.label || name, this.run.measurements[name], definition.displayUnit || definition.unit || '',
    ]);
  }

  renderReadings() {
    const box = this.root.querySelector('.vep-lab-readings');
    if (!box) return;
    box.hidden = false;
    box.innerHTML = `<h3>本次读数</h3><div>${this.readingEntries().map(([label, item, unit]) => `<p><span>${esc(label)}</span><b>${esc(formatMeasurement(item))}</b><em>${esc(unit)}</em></p>`).join('')}</div><details class="vep-lab-run-id"><summary>运行编号与证据状态</summary><code>${esc(this.run.runId)}</code><small>客户端仿真报告，不作为权威实测或成绩。</small></details><p class="vep-lab-saved">${this.client()?.state.user ? '正在保存运行回执…' : '游客运行仅保留在当前页面，登录后可保存学习记录。'}</p>`;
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
    } catch (error) {
      const saved = this.root.querySelector('.vep-lab-saved');
      if (saved) saved.textContent = `读数已生成，但保存失败：${error.message}`;
    }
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
