#!/usr/bin/env node
/**
 * Generate the 42 authoritative holo station capabilities from the actual
 * initialized experiment modules. No parameter is inferred from DOM clicks.
 *
 * Run from sources/holo-phys-lab: node scripts/gen-stations.mjs [--check]
 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXPERIMENTS } from '../src/experiments/registry.js';
import { makeCtx } from '../tests/harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourceRoot = path.resolve(here, '..');
const repoRoot = path.resolve(sourceRoot, '../..');
const outputDir = path.join(repoRoot, 'experiments/physics/holo-phys-lab');
const capabilityDir = path.join(outputDir, 'capabilities');
const generatedModule = path.join(sourceRoot, 'src/agent/station-schemas.js');
const checkOnly = process.argv.includes('--check');
const EXPERIMENT_ID = 'physics.holo-phys-lab';

// These alter only rendering convenience, not the physical model or a
// measurement. Time-flow controls are retained because the simulations use
// them while advancing; camera/quality/audio are not experiment params.
const EXCLUDED_PARAMS = {
  'cavendish.gain': '只放大画面中的摆角；真实状态与读数不乘该系数。',
  'spectrometer.mag': '只改变目镜视场与显示倍率。',
  'grating.mag': '只改变目镜视场与显示倍率。',
  'lens.nrays': '只改变画出的光线数量。',
  'refract.grid': '只显示/隐藏纸面量角器与网格。',
};

const RESERVED_ACTIONS = new Set(['reset', 'pause', 'resume', 'step']);
const NULL_REASONS = [
  'measurement_pending',
  'not_applicable_in_current_state',
  'non_finite_model_value',
  'station_unavailable',
];

function readCatalog(text) {
  const marker = 'window.__HOLO_CATALOG__';
  const at = text.indexOf(marker);
  assert.ok(at >= 0, 'holo catalog assignment not found');
  const start = text.indexOf('{', at);
  const end = text.lastIndexOf('};');
  return JSON.parse(text.slice(start, end + 1));
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function unitOf(value) {
  const unit = cleanText(value);
  return unit || 'dimensionless';
}

function defaultDescription(def) {
  const group = cleanText(def.group);
  const hint = cleanText(def.hint);
  return [group, hint].filter(Boolean).join('；')
    || `来自 ${def.key} 的声明参数；单位与范围按源码原样暴露，不做隐式换算。`;
}

function onGrid(value, min, step) {
  if (![value, min, step].every(Number.isFinite) || step <= 0) return false;
  const q = (value - min) / step;
  return Number.isFinite(q) && Math.abs(q - Math.round(q)) <= 1e-9;
}

function numericParameter(id, def) {
  const min = def.min;
  const max = def.max;
  const fallbackStep = def.step;
  let step = fallbackStep;
  let reason = '';
  if (!Number.isFinite(step) || step <= 0
      || !onGrid(max, min, step) || !onGrid(def.value, min, step)) {
    reason = '源码未给线性 step，或默认值/最大值不在原 step 网格；不伪造新步长，改用自由数值包装。';
  }
  const manageable = step && (max - min) / step <= 1e7
    && (def.value - min) / step <= 1e7
    && onGrid(def.value, min, step);
  if (def.log || !manageable) {
    // A logarithmic slider has no meaningful linear grid. An object wrapper
    // keeps the physical unit and avoids inventing a fake linear step merely
    // to satisfy the registry's scalar-number validator.
    return {
      type: 'object',
      unit: unitOf(def.unit),
      default: { value: def.value },
      requiredKeys: ['value'],
      additionalProperties: false,
      maxProperties: 1,
      properties: {
        value: { type: 'number', min, max },
      },
      valueWrapper: true,
      label: cleanText(def.label) || def.key,
      description: `${defaultDescription(def)} 对数/自由数值字段使用 {"value": number}；只接受 [${min}, ${max}] 内有限数值，不做 clamp。`,
      sourceKey: def.key,
      sourceType: 'number',
      sourceMin: min,
      sourceMax: max,
      ...(Number.isFinite(fallbackStep) ? { sourceStep: fallbackStep } : {}),
      ...(reason ? { gridNote: reason } : {}),
    };
  }
  assert.ok(Number.isFinite(step) && step > 0, `${id}.${def.key}: no valid step`);
  assert.ok(onGrid(max, min, step), `${id}.${def.key}: max not on grid`);
  assert.ok(onGrid(def.value, min, step), `${id}.${def.key}: default not on grid`);
  return {
    type: 'number',
    unit: unitOf(def.unit),
    min,
    max,
    step,
    default: def.value,
    label: cleanText(def.label) || def.key,
    description: `${defaultDescription(def)} 严格校验类型、范围与步长；越界不会自动截断。`,
    sourceKey: def.key,
    ...(def.log ? { sourceLog: true } : {}),
    ...(step !== fallbackStep && Number.isFinite(fallbackStep) ? { sourceStep: fallbackStep } : {}),
    ...(reason ? { gridNote: reason } : {}),
  };
}

function parameterSchema(id, def, actualValue = def.value) {
  if (def.type === 'toggle') {
    return {
      type: 'boolean',
      unit: 'dimensionless',
      default: !!actualValue,
      label: cleanText(def.label) || def.key,
      description: defaultDescription(def),
      sourceKey: def.key,
    };
  }
  if (def.type === 'select') {
    const options = def.options || [];
    assert.ok(options.length, `${id}.${def.key}: empty select`);
    const numeric = options.every((option) => typeof option.value === 'number');
    const enumValues = options.map((option) => String(option.value));
    assert.ok(enumValues.includes(String(actualValue)), `${id}.${def.key}: default absent from options`);
    return {
      type: 'string',
      unit: unitOf(def.unit),
      enum: enumValues,
      default: String(actualValue),
      enumLabels: Object.fromEntries(options.map((option) => [String(option.value), cleanText(option.label) || String(option.value)])),
      optionValues: Object.fromEntries(options.map((option) => [String(option.value), option.value])),
      sourceType: numeric ? 'number' : 'string',
      label: cleanText(def.label) || def.key,
      description: `${defaultDescription(def)} 使用枚举中的显式选项 ID；适配器映射到源码原始${numeric ? '数值' : '字符串'}。`,
      sourceKey: def.key,
    };
  }
  return numericParameter(id, { ...def, value: actualValue });
}

function graphUnits(exp, row) {
  const mapped = new Map();
  for (const graph of exp.graphs || []) {
    for (const series of graph.series || []) {
      if (typeof series.get !== 'function') continue;
      let value;
      try { value = series.get(exp); } catch { continue; }
      if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) continue;
      const matches = Object.entries(row).filter(([, candidate]) => (
        typeof candidate === 'number' && Number.isFinite(candidate)
        && Object.is(candidate, value)
      ));
      if (matches.length === 1) {
        mapped.set(matches[0][0], {
          unit: unitOf(graph.yLabel),
          label: cleanText(series.label),
          source: 'graph_axis',
        });
      }
    }
  }
  return mapped;
}

function measurementSchemas(exp, paramDefs) {
  const row = exp.series() || {};
  const graphMap = graphUnits(exp, row);
  const paramUnits = new Map(paramDefs.map((def) => [def.key, unitOf(def.unit)]));
  const measurements = {};
  const excluded = [];
  for (const [key, raw] of Object.entries(row)) {
    if (typeof raw !== 'number') {
      excluded.push({ key, reason: `series 返回非数值 ${typeof raw}；不伪造标准数值读数。` });
      continue;
    }
    const graph = graphMap.get(key);
    let unit = graph?.unit;
    let unitSource = graph ? 'declared_by_graph_axis' : '';
    if ((!unit || unit === 'dimensionless') && paramUnits.has(key)) {
      unit = paramUnits.get(key);
      unitSource = 'declared_by_parameter';
    }
    if (!unit) {
      unit = 'not_declared';
      unitSource = 'not_declared_by_source';
    }
    measurements[key] = {
      unit,
      ...(unit === 'not_declared' ? { displayUnit: '' } : {}),
      ...(unit === 'not_declared' || unit === 'dimensionless'
        ? { unitStatus: unit === 'not_declared' ? 'unavailable' : 'dimensionless_declared' }
        : { unitStatus: 'declared' }),
      nullable: true,
      nullReasonCodes: NULL_REASONS,
      valueType: 'number',
      label: graph?.label || key,
      description: `exp.series().${key} 的原始 JavaScript 数值快照；未做单位换算或额外舍入。单位来源：${unitSource}。源码未声明物理测量不确定度；协议 precision=0 只表示未额外舍入，不代表零误差或无限精度。`,
      precision: 0,
      precisionStatus: 'no_physical_uncertainty_declared_zero_means_unrounded_js_number',
      unitSource,
    };
  }
  assert.ok(Object.keys(measurements).length, `${exp.id}: no numeric series measurements`);
  return { measurements, excluded };
}

function choosePreferred(measurements, row, paramNames) {
  return Object.entries(measurements)
    .filter(([key]) => !paramNames.has(key))
    .filter(([key]) => Number.isFinite(row[key]))
    .filter(([, definition]) => definition.unitSource !== 'not_declared_by_source')
    .slice(0, 6)
    .map(([key]) => key);
}

function actionSchema(action) {
  return {
    actionType: 'experiment_action',
    label: cleanText(action.label) || action.id,
    argsSchema: {},
    sourceActionId: action.id,
    ...(cleanText(action.hint) ? { description: cleanText(action.hint) } : {}),
  };
}

const catalog = readCatalog(await readFile(path.join(repoRoot, 'assets/holo-catalog.js'), 'utf8'));
const catalogIds = catalog.experiments.map((item) => item.id);
const registryIds = EXPERIMENTS.map((def) => def.id);
assert.equal(registryIds.length, 42);
assert.deepEqual([...registryIds].sort(), [...catalogIds].sort(), 'registry/catalog station mismatch');
assert.equal(new Set(catalogIds).size, 42);

const generated = {};
const capabilities = [];
const manifest = {
  schemaVersion: 1,
  id: EXPERIMENT_ID,
  title: '全息物理实验室',
  subtitle: 'HOLO-PHYS LAB',
  subject: 'physics',
  tags: ['力学', '电磁学', '光学', '原子与核', '热学', '相对论'],
  description: '42 个三维实验站，从混沌双摆、碰撞、电路与示波器，延伸到干涉光谱、量子效应、原子核与相对论碰撞。各站提供可调参数、预设、探究任务、知识卡、实时图像、读数与可拖拽器材，并支持数据导出。',
  status: 'ready',
  art: 'assets/art/holo-phys-lab.png',
  order: 5,
  group: 'holo',
};

for (const meta of catalog.experiments) {
  const def = EXPERIMENTS.find((item) => item.id === meta.id);
  const ctx = makeCtx();
  const exp = def.create(ctx);
  ctx._bind(exp);
  exp.init();
  const excluded = [];
  const learningDefs = [];
  for (const sourceDef of exp.paramDefs) {
    const reason = EXCLUDED_PARAMS[`${meta.id}.${sourceDef.key}`];
    if (reason) excluded.push({ key: sourceDef.key, reason });
    else learningDefs.push(sourceDef);
  }
  assert.ok(learningDefs.length, `${meta.id}: no learning parameters`);

  const parameters = {};
  const sourceParamIndex = {};
  for (const sourceDef of learningDefs) {
    parameters[sourceDef.key] = parameterSchema(meta.id, sourceDef, exp.params[sourceDef.key]);
    sourceParamIndex[sourceDef.key] = {
      label: cleanText(sourceDef.label) || sourceDef.key,
      group: cleanText(sourceDef.group),
      hint: cleanText(sourceDef.hint),
      reset: !!sourceDef.reset,
      log: !!sourceDef.log,
    };
  }

  const presets = exp.presets.map((preset) => ({
    id: preset.id,
    name: cleanText(preset.name) || preset.id,
    description: cleanText(preset.desc),
  }));
  assert.ok(presets.length, `${meta.id}: no presets`);

  const semanticActions = {
    reset: { actionType: 'reset', label: '重置实验', argsSchema: {} },
    pause: { actionType: 'pause', label: '暂停', argsSchema: {} },
    resume: { actionType: 'resume', label: '继续', argsSchema: {} },
    step: { actionType: 'step', label: '单步推进一个物理步长', argsSchema: {} },
    apply_preset: {
      actionType: 'experiment_action',
      label: '应用教学预设',
      argsSchema: {
        presetId: { type: 'string', enum: presets.map((preset) => preset.id) },
      },
    },
  };
  const customActions = [];
  for (const action of exp.actions) {
    assert.ok(!RESERVED_ACTIONS.has(`do_${action.id}`));
    semanticActions[`do_${action.id}`] = actionSchema(action);
    customActions.push(action.id);
  }

  const row = exp.series() || {};
  const { measurements, excluded: excludedSeries } = measurementSchemas(exp, exp.paramDefs);
  const preferred = choosePreferred(measurements, row, new Set(Object.keys(parameters)));
  const basic = Object.entries(parameters)
    .filter(([, schema]) => schema.type !== 'object')
    .filter(([key]) => !/^(rate|speed)$/.test(key))
    .slice(0, 6)
    .map(([key]) => key);

  const capability = {
    experimentId: EXPERIMENT_ID,
    variantId: meta.id,
    title: meta.name,
    station: {
      no: meta.no,
      id: meta.id,
      name: meta.name,
      en: meta.en,
      tagline: meta.tagline,
      category: meta.category,
    },
    contractVersion: 1,
    protocolVersion: 1,
    actions: ['configure', 'run', 'getMeasurements'],
    allowedActionTypes: [
      'configure_experiment', 'run_experiment', 'configure_and_run',
      'reset', 'pause', 'resume', 'step', 'experiment_action',
    ],
    basicParameterFields: basic,
    preferredMeasurements: preferred.length ? preferred : Object.keys(measurements).slice(0, 6),
    parameters,
    presets,
    semanticActions,
    measurements,
    run: {
      kind: 'deterministic_simulation',
      model: `holo_${meta.id}_series_snapshot`,
      immediate: true,
    },
    provenance: {
      kind: 'client_simulation',
      label: '客户端三维仿真与 exp.series() 原始模型值',
      authority: 'client_report',
      observationUsesAnimationClock: true,
    },
    modelBoundary: {
      summary: `${meta.tagline}。仅控制该站 defineParams 中声明的学习参数、预设和已注册动作；读数为客户端模型/显示序列值。`,
      assumptions: [
        '参数名称、范围、选项和单位来自实际初始化的 index.js；不做隐式单位换算。',
        'preset 调用该站自己的 definePresets.apply；动作只允许 defineActions 中注册的无参数动作。',
        'measurement 来自 exp.series()；precision=0 只表示未额外舍入，源码未声明物理不确定度或仪器误差，不能解释为零误差。',
        ...(Object.values(parameters).some((p) => p.valueWrapper)
          ? ['标记 valueWrapper 的参数使用 {"value": number}，因为源控件是对数或自由数值，不能伪造线性步长。']
          : []),
      ],
      notSupported: [
        '任意 JavaScript、URL、CSS/DOM 选择器、通用坐标点击或未注册字段。',
        ...excluded.map((item) => `${item.key}：${item.reason}`),
        ...excludedSeries.map((item) => `${item.key}：${item.reason}`),
        '把客户端仿真读数宣称为真实仪器测量、权威实验成绩或未声明精度的测量。',
      ],
    },
    excludedParameters: excluded,
    excludedSeries,
    sourceParamIndex,
  };

  generated[meta.id] = {
    no: meta.no,
    name: meta.name,
    en: meta.en,
    category: meta.category,
    tagline: meta.tagline,
    parameters,
    presets,
    semanticActions,
    customActions,
    measurements,
    excludedParameters: excluded,
    sourceParamIndex,
  };
  capabilities.push(`capabilities/${meta.id}.v1.json`);

  const file = path.join(capabilityDir, `${meta.id}.v1.json`);
  const text = `${JSON.stringify(capability, null, 2)}\n`;
  if (!checkOnly) {
    await mkdir(capabilityDir, { recursive: true });
    await writeFile(file, text, 'utf8');
  } else {
    let old = null;
    try { old = await readFile(file, 'utf8'); } catch { /* missing */ }
    assert.equal(old, text, `${path.relative(repoRoot, file)} is stale; run npm run gen:stations`);
  }
  exp.dispose();
}

const moduleText = `// Generated by scripts/gen-stations.mjs. Do not edit by hand.\n`
  + `export const STATION_EXPERIMENT_ID = ${JSON.stringify(EXPERIMENT_ID)};\n`
  + `export const STATION_SCHEMAS = Object.freeze(${JSON.stringify(generated, null, 2)});\n`
  + `export const STATION_IDS = Object.freeze(Object.keys(STATION_SCHEMAS));\n`;
if (checkOnly) {
  const old = await readFile(generatedModule, 'utf8');
  assert.equal(old, moduleText, 'station-schemas.js is stale; run npm run gen:stations');
} else {
  await mkdir(path.dirname(generatedModule), { recursive: true });
  await writeFile(generatedModule, moduleText, 'utf8');
  manifest.capabilities = capabilities;
  manifest.variants = catalogIds;
  const manifestPath = path.join(outputDir, 'experiment.json');
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

const parameterCount = Object.values(generated).reduce((sum, station) => sum + Object.keys(station.parameters).length, 0);
const measurementCount = Object.values(generated).reduce((sum, station) => sum + Object.keys(station.measurements).length, 0);
console.log(`${checkOnly ? 'Checked' : 'Generated'} ${Object.keys(generated).length} stations, `
  + `${parameterCount} learning parameters, ${measurementCount} numeric series.`);
