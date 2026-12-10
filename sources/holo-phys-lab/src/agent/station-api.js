/**
 * Formal, deterministic control facade for the 42 holo stations.
 *
 * It deliberately has no DOM selector, URL loader, eval or generic command
 * dispatcher. Every accepted name comes from station-schemas.js, which is
 * generated from the actual experiment declarations.
 */
import { STATION_SCHEMAS, STATION_IDS } from './station-schemas.js';

export const API_VERSION = 1;
export const EXPERIMENT_ID = 'physics.holo-phys-lab';

export class StationControlError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'StationControlError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = (value) => JSON.parse(JSON.stringify(value));

function fail(code, message, details) {
  throw new StationControlError(code, message, details);
}

function assertRevision(app, expected) {
  if (expected === undefined || expected === null) return;
  if (!Number.isSafeInteger(expected) || expected < 0) {
    fail('INVALID_REVISION', 'expectedRevision 必须是非负安全整数', { field: 'expectedRevision' });
  }
  const current = app.__stationControl?.revision ?? 0;
  if (expected !== current) {
    fail('STALE_STATE', `expectedRevision=${expected}，当前 revision=${current}`, {
      expected, current, retryable: true,
    });
  }
}

function stationOf(app, stationId) {
  if (typeof stationId !== 'string' || !hasOwn(STATION_SCHEMAS, stationId)) {
    fail('UNKNOWN_STATION', `未知实验站：${String(stationId)}`, {
      field: 'stationId', available: [...STATION_IDS],
    });
  }
  const current = app.current;
  if (!current || current.id !== stationId) {
    fail('STATION_NOT_ACTIVE', `实验站 ${stationId} 尚未加载`, {
      stationId, currentStation: current?.id ?? null,
    });
  }
  return current;
}

function normalizeValue(schema, raw, field) {
  if (schema.type === 'number') {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      fail('INVALID_NUMBER', `${field} 必须是有限数值，不接受数字字符串或布尔值`, { field });
    }
    if (raw < schema.min || raw > schema.max) {
      fail('OUT_OF_RANGE', `${field}=${raw} 超出 [${schema.min}, ${schema.max}] ${schema.unit}`, {
        field, received: raw, min: schema.min, max: schema.max, unit: schema.unit, clamped: false,
      });
    }
    if (schema.step) {
      const q = (raw - schema.min) / schema.step;
      if (Math.abs(q - Math.round(q)) > 1e-7) {
        fail('STEP_MISMATCH', `${field}=${raw} 不符合步长 ${schema.step}`, {
          field, received: raw, step: schema.step, nearestValid: schema.min + Math.round(q) * schema.step,
        });
      }
    }
    return raw;
  }
  if (schema.type === 'boolean') {
    if (typeof raw !== 'boolean') fail('INVALID_BOOLEAN', `${field} 必须是布尔值`, { field });
    return raw;
  }
  if (schema.type === 'string') {
    if (typeof raw !== 'string' || !schema.enum.includes(raw)) {
      fail('INVALID_ENUM', `${field} 必须是已声明选项之一`, { field, received: raw, allowed: schema.enum });
    }
    return hasOwn(schema.optionValues, raw) ? schema.optionValues[raw] : raw;
  }
  if (schema.type === 'object' && schema.valueWrapper) {
    if (!isPlainObject(raw)) {
      fail('INVALID_DOCUMENT', `${field} 必须是 {"value": number}`, { field });
    }
    const keys = Object.keys(raw);
    if (keys.length !== 1 || !hasOwn(raw, 'value')) {
      fail('INVALID_DOCUMENT', `${field} 只允许 value 字段`, { field, allowedKeys: ['value'] });
    }
    const valueSchema = schema.properties.value;
    return normalizeValue(valueSchema, raw.value, `${field}.value`);
  }
  fail('INVALID_PARAMETER_SCHEMA', `${field} 的 schema 类型不受支持`, { field });
}

export function validateStationParams(stationId, raw, options = {}) {
  const schema = STATION_SCHEMAS[stationId];
  if (!schema) {
    return { ok: false, errors: [{ field: 'stationId', code: 'UNKNOWN_STATION', message: `未知实验站：${stationId}` }] };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, errors: [{ field: 'params', code: 'INVALID_PARAMS', message: 'params 必须是对象' }] };
  }
  const errors = [];
  const unknown = Object.keys(raw).filter((key) => !hasOwn(schema.parameters, key));
  for (const field of unknown) {
    errors.push({ field, code: 'UNKNOWN_PARAMETER', message: `未声明参数：${field}` });
  }
  const value = {};
  for (const [key, definition] of Object.entries(schema.parameters)) {
    if (!hasOwn(raw, key)) {
      if (options.applyDefaults === true && hasOwn(definition, 'default')) value[key] = definition.default;
      continue;
    }
    try {
      const normalized = normalizeValue(definition, raw[key], key);
      if (definition.valueWrapper) value[key] = { value: normalized };
      else if (definition.type === 'string' && definition.enum) value[key] = raw[key];
      else value[key] = normalized;
    } catch (error) {
      errors.push({
        field: error.details?.field || key,
        code: error.code,
        message: error.message,
        details: error.details,
      });
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

function sourceValue(exp, key) {
  return exp.params[key];
}

function readStation(exp, revision) {
  const schema = STATION_SCHEMAS[exp.id];
  if (!schema) fail('UNKNOWN_STATION', `未生成实验站 schema：${exp.id}`, { stationId: exp.id });
  const params = {};
  const sourceParams = {};
  for (const [key, definition] of Object.entries(schema.parameters)) {
    const value = sourceValue(exp, key);
    sourceParams[key] = value;
    if (definition.valueWrapper) params[key] = { value };
    else if (definition.type === 'string') params[key] = String(value);
    else params[key] = value;
  }
  return {
    stationId: exp.id,
    name: schema.name,
    no: schema.no,
    category: schema.category,
    revision: revision ?? exp.ctx.app.__stationControl?.revision ?? 0,
    preset: exp.activePreset ?? null,
    paused: !!exp.ctx.app.sim.paused,
    mode: exp.ctx.app.mode,
    time: exp.time,
    physicsTime: exp.ctx.app.sim.time,
    timeScale: exp.ctx.app.sim.timeScale,
    physicsDt: exp.physicsDt,
    params,
    sourceParams,
  };
}

function measurementEntry(definition, value, reason = null) {
  const finite = typeof value === 'number' && Number.isFinite(value);
  const unavailableReason = typeof reason === 'string' && reason
    ? reason
    : value === undefined ? 'measurement_not_returned_by_series' : 'non_finite_model_value';
  return {
    value: finite ? value : null,
    unit: definition.unit,
    status: finite ? 'computed' : 'unavailable',
    method: `exp.series().${definition.sourceKey || 'value'}`,
    precision: 0,
    ...(finite ? {} : { reason: unavailableReason }),
    details: {
      precisionStatus: definition.precisionStatus,
      ...(definition.unitSource ? { unitSource: definition.unitSource } : {}),
      unitStatus: definition.unitStatus || 'not_declared',
    },
  };
}

export class HoloStationControl {
  constructor(app) {
    this.app = app;
    this.revision = 0;
    this.generation = 0;
    this.sessionId = '';
    this.lastLoad = null;
    this.available = [...STATION_IDS];
  }

  _bump(reason, stationId, { newGeneration = false } = {}) {
    this.revision += 1;
    if (newGeneration) this.generation += 1;
    this.lastLoad = { reason, stationId, at: Date.now(), generation: this.generation };
    return this.revision;
  }

  /** Called by App immediately after a successful station construction. */
  notifyLoaded(stationId, { instant = false } = {}) {
    this._bump('station_loaded', stationId, { newGeneration: true });
    this.sessionId = `station-${this.generation}-${stationId}`;
    this.lastLoad.instant = !!instant;
    return readStation(this.app.current, this.revision);
  }

  notifyReset() {
    this._bump('reset', this.app.current?.id);
  }

  notifyPreset(presetId) {
    this._bump('preset', this.app.current?.id);
    this.lastLoad.presetId = presetId;
  }

  listStations() {
    return Object.values(STATION_SCHEMAS).map((station) => ({
      id: station.name && STATION_IDS[station.no - 1],
      stationId: STATION_IDS[station.no - 1],
      no: station.no,
      name: station.name,
      en: station.en,
      category: station.category,
      tagline: station.tagline,
      parameterCount: Object.keys(station.parameters).length,
      presetIds: station.presets.map((preset) => preset.id),
      actions: Object.keys(station.semanticActions),
      measurementCount: Object.keys(station.measurements).length,
      excludedParameters: clone(station.excludedParameters),
    }));
  }

  getCapability(stationId) {
    const schema = STATION_SCHEMAS[stationId];
    if (!schema) fail('UNKNOWN_STATION', `未知实验站：${String(stationId)}`, { stationId });
    return clone(schema);
  }

  getState(stationId) {
    const exp = stationOf(this.app, stationId ?? this.app.current?.id);
    return readStation(exp, this.revision);
  }

  selectStation(stationId, options = {}) {
    if (typeof stationId !== 'string' || !hasOwn(STATION_SCHEMAS, stationId)) {
      fail('UNKNOWN_STATION', `未知实验站：${String(stationId)}`, {
        field: 'stationId', available: [...STATION_IDS],
      });
    }
    assertRevision(this.app, options.expectedRevision);
    const before = this.generation;
    this.app.load(stationId, { instant: options.instant !== false });
    if (this.app.current?.id !== stationId) {
      fail('STATION_LOAD_FAILED', `实验站 ${stationId} 加载失败，已保留/回退到 ${this.app.current?.id ?? 'none'}`, {
        stationId, currentStation: this.app.current?.id ?? null,
      });
    }
    return { ...this.getState(stationId), previousGeneration: before, generation: this.generation };
  }

  setParams(stationId, params, options = {}) {
    const exp = stationOf(this.app, stationId);
    assertRevision(this.app, options.expectedRevision);
    if (!isPlainObject(params)) fail('INVALID_PARAMS', 'params 必须是对象', { field: 'params' });
    const schema = STATION_SCHEMAS[stationId];
    const unknown = Object.keys(params).filter((key) => !hasOwn(schema.parameters, key));
    if (unknown.length) {
      fail('UNKNOWN_PARAMETER', `未声明参数：${unknown.join(', ')}`, {
        field: unknown[0], unknown, allowed: Object.keys(schema.parameters),
        excluded: schema.excludedParameters,
      });
    }
    const normalized = {};
    // Validate every field before mutating anything (atomic application).
    for (const [key, raw] of Object.entries(params)) {
      normalized[key] = normalizeValue(schema.parameters[key], raw, key);
    }
    const before = {
      params: Object.fromEntries(Object.keys(normalized).map((key) => [key, exp.params[key]])),
      preset: exp.activePreset,
      revision: this.revision,
    };
    const resetKeys = [];
    try {
      for (const [key, value] of Object.entries(normalized)) {
        exp.setParam(key, value, { silent: true });
        if (schema.sourceParamIndex[key]?.reset) resetKeys.push(key);
        if (exp.params[key] !== value) {
          fail('PARAM_APPLY_FAILED', `${key} 应用后回读不一致`, {
            field: key, expected: value, actual: exp.params[key],
          });
        }
      }
      // Source `reset: true` means the parameter is an initial condition or
      // apparatus change. Reproduce App.reset only after all fields passed.
      if (resetKeys.length) this.app.reset({ notifyAgent: false });
      exp.activePreset = null;
      this.app.ui.refreshParams?.();
      this.app.ui.syncTransport?.();
    } catch (error) {
      // Best-effort rollback for a synchronous apply failure. No async work is
      // involved, so no later message can interleave with this operation.
      for (const [key, value] of Object.entries(before.params)) {
        try { exp.setParam(key, value, { silent: true }); } catch { /* preserve original error */ }
      }
      exp.activePreset = before.preset;
      if (this.revision !== before.revision) this.revision = before.revision;
      throw error;
    }
    if (Object.keys(normalized).length) this._bump('configure', stationId);
    return this.getState(stationId);
  }

  applyPreset(stationId, presetId, options = {}) {
    const exp = stationOf(this.app, stationId);
    assertRevision(this.app, options.expectedRevision);
    const preset = STATION_SCHEMAS[stationId].presets.find((item) => item.id === presetId);
    if (!preset) {
      fail('UNKNOWN_PRESET', `实验站 ${stationId} 不支持预设 ${String(presetId)}`, {
        stationId, presetId, available: STATION_SCHEMAS[stationId].presets.map((item) => item.id),
      });
    }
    if (!this.app.applyPreset(presetId)) {
      fail('PRESET_APPLY_FAILED', `预设 ${presetId} 应用失败`, { stationId, presetId });
    }
    this.notifyPreset(presetId);
    return this.getState(stationId);
  }

  reset(stationId, options = {}) {
    stationOf(this.app, stationId);
    assertRevision(this.app, options.expectedRevision);
    this.app.reset({ notifyAgent: false });
    this._bump('reset', stationId);
    return this.getState(stationId);
  }

  pause(stationId, options = {}) {
    const exp = stationOf(this.app, stationId);
    assertRevision(this.app, options.expectedRevision);
    if (this.app.mode === 'reverse') {
      // Reverse playback is driven by history, not SimulationClock. Freeze at
      // the reached snapshot and discard the future branch before resuming.
      this.app.mode = 'forward';
      this.app.history.truncateAfter?.(this.app.sim.time);
      this.app.sim.paused = true;
      this.app.ui.syncTransport?.();
    } else if (!this.app.sim.paused) {
      this.app.togglePlay();
    }
    if (!this.app.sim.paused || this.app.mode !== 'forward') {
      fail('ACTION_FAILED', '暂停后仿真仍在运行或处于倒放状态');
    }
    this._bump('pause', stationId);
    return { ...this.getState(stationId), time: exp.time };
  }

  resume(stationId, options = {}) {
    const exp = stationOf(this.app, stationId);
    assertRevision(this.app, options.expectedRevision);
    if (this.app.mode === 'reverse') {
      this.app.mode = 'forward';
      this.app.history.truncateAfter?.(this.app.sim.time);
      this.app.sim.paused = false;
      this.app.ui.syncTransport?.();
    } else if (this.app.sim.paused) {
      this.app.togglePlay();
    }
    if (this.app.sim.paused || this.app.mode !== 'forward') {
      fail('ACTION_FAILED', '继续后仿真仍处于暂停或倒放状态');
    }
    this._bump('resume', stationId);
    return { ...this.getState(stationId), time: exp.time };
  }

  step(stationId, options = {}) {
    const exp = stationOf(this.app, stationId);
    assertRevision(this.app, options.expectedRevision);
    const before = exp.time;
    this.app.stepOnce();
    if (!(exp.time > before)) fail('ACTION_FAILED', '单步后实验时间未推进');
    this._bump('step', stationId);
    return { ...this.getState(stationId), previousTime: before, advanced: exp.time - before };
  }

  runAction(stationId, actionId, args = {}, options = {}) {
    const exp = stationOf(this.app, stationId);
    assertRevision(this.app, options.expectedRevision);
    if (!isPlainObject(args) || Object.keys(args).length) {
      fail('INVALID_ACTION_ARGS', `动作 ${actionId} 不接受参数；预设请使用 applyPreset 的 presetId`);
    }
    const action = exp.actions.find((item) => item.id === actionId);
    if (!action) {
      fail('ACTION_NOT_ALLOWED', `实验站 ${stationId} 未注册动作 ${actionId}`, {
        stationId, actionId, available: exp.actions.map((item) => item.id),
      });
    }
    const before = exp.time;
    action.run(exp);
    exp.armTasks?.();
    this._bump('station_action', stationId);
    return { ...this.getState(stationId), actionId, timeBefore: before };
  }

  getMeasurements(stationId, options = {}) {
    const exp = stationOf(this.app, stationId);
    assertRevision(this.app, options.expectedRevision);
    const schema = STATION_SCHEMAS[stationId];
    let row;
    try {
      row = exp.series() || {};
    } catch (error) {
      fail('MEASUREMENT_READ_FAILED', `读取 exp.series() 失败：${error?.message || error}`);
    }
    const values = {};
    for (const [key, definition] of Object.entries(schema.measurements)) {
      values[key] = measurementEntry(definition, row[key]);
    }
    return {
      stationId,
      revision: this.revision,
      simulationTime: exp.time,
      clockTime: this.app.sim.time,
      values,
      unavailable: Object.entries(values)
        .filter(([, item]) => item.status === 'unavailable')
        .map(([key, item]) => ({ key, reason: item.reason || 'non_finite_model_value' })),
      provenance: 'client_simulation',
      authority: 'client_report',
      warning: '读数来自客户端模型/显示序列；未声明精度，不能作为真实仪器测量或权威成绩。',
    };
  }

  getReadouts(stationId) {
    const exp = stationOf(this.app, stationId);
    return {
      stationId,
      revision: this.revision,
      readouts: exp.readouts().map((item) => ({
        label: String(item.label ?? ''),
        value: item.value ?? null,
        unit: item.unit || 'dimensionless',
        displayOnly: true,
      })),
      note: '这些是 UI 格式化读数；结构化数值请使用 getMeasurements。',
    };
  }

  toJSON() {
    return {
      apiVersion: API_VERSION,
      experimentId: EXPERIMENT_ID,
      revision: this.revision,
      generation: this.generation,
      sessionId: this.sessionId,
      currentStation: this.app.current?.id ?? null,
      stations: [...STATION_IDS],
      lastLoad: this.lastLoad,
    };
  }
}

export function installStationApi(app) {
  if (app.__stationControl) return app.__stationControl;
  const control = new HoloStationControl(app);
  Object.defineProperty(app, '__stationControl', {
    value: control, writable: false, enumerable: true, configurable: false,
  });
  // The old debug handle stays intact; this non-enumerable alias makes the
  // formal entry point discoverable as window.__lab.agent as well.
  Object.defineProperty(app, 'agent', {
    value: Object.freeze({
      version: API_VERSION,
      listStations: () => control.listStations(),
      getCapability: (id) => control.getCapability(id),
      getState: (id) => control.getState(id),
      selectStation: (id, options) => control.selectStation(id, options),
      setParams: (id, params, options) => control.setParams(id, params, options),
      applyPreset: (id, presetId, options) => control.applyPreset(id, presetId, options),
      reset: (id, options) => control.reset(id, options),
      pause: (id, options) => control.pause(id, options),
      resume: (id, options) => control.resume(id, options),
      step: (id, options) => control.step(id, options),
      runAction: (id, actionId, args, options) => control.runAction(id, actionId, args, options),
      getMeasurements: (id, options) => control.getMeasurements(id, options),
      getReadouts: (id) => control.getReadouts(id),
    }),
    enumerable: false,
  });
  return control;
}
