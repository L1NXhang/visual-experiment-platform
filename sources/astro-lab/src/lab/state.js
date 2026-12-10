// DOM-free model state operations. The existing Canvas shell and the Agent
// adapter use these same functions; Node tests can drive them without a DOM.

import { MODELS } from '../models/index.js';
import { initChaos } from '../models/m9.js';

export class ModelActionError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = 'ModelActionError';
    this.code = code;
    this.details = details;
  }
}

export function initialModelState(model) {
  const state = {};
  for (const control of model.controls || []) state[control.id] = control.value;
  return state;
}

export function readModelParams(model, s) {
  if (!model || !s) return null;
  const params = {};
  for (const control of model.controls || []) params[control.id] = s[control.id];
  if (model.id === 'M6') {
    delete params.d;
    params.distance = s.d;
  }
  if (model.id === 'M5') params.showLeo = Boolean(s._leo);
  if (model.id === 'M9') {
    params.config = s.config;
    params.seed = s.seed >>> 0;
    params.frame = s.frame === 'cm' ? 'cm' : `star${Number(s.frame) + 1}`;
    params.showForces = Boolean(s.vec);
  }
  return params;
}

/** Apply complete validated params. Returns the list of changed control IDs. */
export function applyModelParams(model, s, params, api) {
  if (!model) throw new ModelActionError('MODEL_NOT_READY', '尚未选择模型');
  const changed = [];

  // Select the configuration before masses. In line mode the legacy onParam
  // hook couples all three masses; validated line inputs are already equal.
  if (model.id === 'M9' && Object.hasOwn(params, 'config') && params.config !== s.config) {
    s.config = params.config;
    changed.push('config');
    if (params.config === 'chaos') s.paused = false;
  }

  for (const control of model.controls || []) {
    // M6 is the one deliberate schema/UI name bridge: distance <-> d.
    const id = control.id === 'd' && model.id === 'M6' ? 'distance' : control.id;
    if (!Object.hasOwn(params, id) || s[control.id] === params[id]) continue;
    s[control.id] = params[id];
    changed.push(control.id);
  }

  if (model.id === 'M5' && Object.hasOwn(params, 'showLeo')) s._leo = params.showLeo;
  if (model.id === 'M9') {
    if (Object.hasOwn(params, 'showForces')) s.vec = params.showForces;
    if (Object.hasOwn(params, 'frame')) {
      s.frame = { cm: 'cm', star1: 0, star2: 1, star3: 2 }[params.frame];
    }
    if (Object.hasOwn(params, 'seed') && s.seed !== params.seed) {
      s.seed = params.seed;
      changed.push('seed');
    }
  }

  for (const id of changed) {
    if (id === 'config') continue;
    if (model.onParam) model.onParam(id, s, api);
  }

  if (model.id === 'M9') {
    const seedChanged = changed.includes('seed');
    if (s.config === 'chaos' && (changed.includes('config') || seedChanged || !s._ch)) {
      initChaos(s);
    }
    if (s.config === 'chaos' && changed.includes('d') && s._ch) {
      s._ch.viewR = Math.max(s._ch.viewR, 1.8 * s.d);
    }
  }
  return changed;
}

export function resetModelState(model, s, api) {
  const params = readModelParams(model, s);
  const next = initialModelState(model);
  if (model.init) model.init(next, api);
  applyModelParams(model, next, params, api);
  next._paused = false;
  if (model.id === 'M9') next.paused = false;
  return next;
}

export class SolarModelState {
  constructor() {
    this.model = null;
    this.s = null;
    this.clock = 0;
    this.api = {
      get state() { return this.owner.s; },
      get current() { return this.owner.model; },
      set: (id, value) => { this.s[id] = value; },
      refreshReadouts: () => {},
      refresh: () => {},
      update: () => {},
      redraw: () => {},
      reset: () => this.reset(),
    };
    this.api.owner = this;
  }

  get variantId() {
    return this.model?.id ?? null;
  }

  select(variantId) {
    const model = MODELS.find((item) => item.id === variantId);
    if (!model) throw new ModelActionError('UNKNOWN_MODEL', `未知模型 ${variantId}`);
    this.model = model;
    this.s = initialModelState(model);
    this.clock = 0;
    if (model.init) model.init(this.s, this.api);
    return this.snapshot();
  }

  assertSelected(variantId) {
    if (this.variantId !== variantId) {
      throw new ModelActionError('WRONG_MODEL_VARIANT',
        `当前页面模型为 ${this.variantId ?? '(solar)'}，不是 ${variantId}；已拒绝跨模型状态操作。`,
        { current: this.variantId, expected: variantId });
    }
  }

  setParams(params) {
    if (!this.model) throw new ModelActionError('MODEL_NOT_READY', '尚未选择模型');
    applyModelParams(this.model, this.s, params, this.api);
    return this.snapshot();
  }

  readParams() {
    return readModelParams(this.model, this.s);
  }

  /** Restore dynamic state while retaining configured learning parameters. */
  reset() {
    if (!this.model) throw new ModelActionError('MODEL_NOT_READY', '尚未选择模型');
    this.s = resetModelState(this.model, this.s, this.api);
    this.clock = 0;
    return this.snapshot();
  }

  pause() {
    if (!this.model) throw new ModelActionError('MODEL_NOT_READY', '尚未选择模型');
    this.s._paused = true;
    if (this.model.id === 'M9') this.s.paused = true;
    return this.snapshot();
  }

  resume() {
    if (!this.model) throw new ModelActionError('MODEL_NOT_READY', '尚未选择模型');
    this.s._paused = false;
    if (this.model.id === 'M9') this.s.paused = false;
    return this.snapshot();
  }

  advance(realSeconds) {
    if (!this.model || this.s._paused) return this.clock;
    this.clock += Math.max(0, Number.isFinite(realSeconds) ? realSeconds : 0);
    return this.clock;
  }

  buttons() {
    if (!this.model) return [];
    const list = typeof this.model.buttons === 'function'
      ? this.model.buttons(this.s) : (this.model.buttons || []);
    return list.map((button) => ({ ...button }));
  }

  press(buttonId) {
    if (!this.model || typeof this.model.onButton !== 'function') {
      throw new ModelActionError('ACTION_NOT_ALLOWED', '当前模型没有可执行按钮动作');
    }
    const button = this.buttons().find((item) => item.id === buttonId);
    if (!button) {
      throw new ModelActionError('ACTION_NOT_ALLOWED', `动作 ${buttonId} 未在当前模型声明`, {
        allowed: this.buttons().map((item) => item.id),
      });
    }
    if (button.disabled) {
      throw new ModelActionError('ACTION_NOT_AVAILABLE', `动作 ${buttonId} 当前不可用`, {
        button, phase: this.s._phase ?? this.s.config ?? null, atApoapsis: Boolean(this.s._atApo),
      });
    }
    this.model.onButton(buttonId, this.s, this.api);
    return this.snapshot();
  }

  snapshot() {
    if (!this.model) return null;
    const s = this.s;
    return {
      variantId: this.model.id,
      params: readModelParams(this.model, s),
      paused: Boolean(s._paused || s.paused),
      clockSeconds: this.clock,
      phase: s._phase ?? (s.config ?? null),
      atApoapsis: Boolean(s._atApo),
      canBurn1: this.model.id === 'M4' && s._phase === 'c1',
      canBurn2: this.model.id === 'M4' && s._phase === 'tr' && Boolean(s._atApo),
      chaosTimeYears: this.model.id === 'M9' && s.config === 'chaos' && s._ch
        ? s._ch.t : null,
    };
  }
}
