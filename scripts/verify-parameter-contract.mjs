#!/usr/bin/env node
/**
 * AC-2 parameter contract verifier: non-default legal state readback plus
 * typed/range rejection for every declared parameter of selected targets.
 *
 * This does not infer success from a configure ACK: each legal case also runs
 * once and compares run.result.state.params (or result.params) to expected.
 * Invalid cases must return a structured rejection and leave revision intact.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const args = process.argv.slice(2);
const only = args.filter((x) => !x.startsWith('--')).map((token) => {
  const separator = token.lastIndexOf(':');
  return separator > 0 ? { id: token.slice(0, separator), target: token.slice(separator + 1) } : { id: token, target: null };
});
const reportPath = args.find((x) => x.startsWith('--report='))?.slice(9)
  || 'scripts/lab-results/parameter-contract-evidence.json';
const resume = args.includes('--resume');
const legalOnly = args.includes('--legal-only');
const negativeFrom = args.find((x) => x.startsWith('--negative-from='))?.slice(14)
  || 'scripts/lab-results/parameter-contract-all.json';
const evidenceCommit = process.env.VEP_COMMIT || null;
let negativeCache = new Map();
if (legalOnly && fs.existsSync(path.join(root, negativeFrom))) {
  const old = JSON.parse(fs.readFileSync(path.join(root, negativeFrom), 'utf8').replace(/^\uFEFF/, ''));
  for (const row of old.results || []) {
    negativeCache.set(`${row.experimentId}:${row.targetId || 'default'}`, row.negative || {});
  }
}
const playwrightPath = process.env.PLAYWRIGHT_MODULE
  || 'C:/Users/13882/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const executablePath = process.env.CHROMIUM_EXECUTABLE
  || 'C:/Users/13882/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';
const base = process.env.LAB_BASE_URL || 'http://127.0.0.1:4174';
const registryText = fs.readFileSync(path.join(root, 'assets/experiments.js'), 'utf8');
const registry = JSON.parse(registryText.slice(registryText.indexOf('=') + 1).trim().replace(/;$/, ''));
const inventory = JSON.parse(fs.readFileSync(path.join(root, 'scripts/lab-control-inventory.json'), 'utf8'));
const CIRCUIT_DOCUMENT = {
  schemaVersion: 1,
  name: 'parameter-contract-series',
  nodes: [{ id: 'n0' }, { id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
  components: [
    { id: 'src', type: 'battery', nodes: ['n0', 'n3'], params: { emf: 7.5, r: 0.2 } },
    { id: 'r1', type: 'resistor', nodes: ['n0', 'n1'], params: { R: 15 } },
    { id: 'r2', type: 'resistor', nodes: ['n1', 'n2'], params: { R: 25 } },
    { id: 'sw', type: 'switch', nodes: ['n2', 'n3'], state: { closed: true } },
  ],
  edges: [],
  reference: 'n3',
};
const CANDIDATE_OVERRIDES = {
  'chemistry.micro.molecule-lab': {
    temperatureC: [300],
    structure: [{ schemaVersion: 1, moleculeId: 'CO2', atomIndices: [0, 1, 2], bondIndices: [0, 1], display: { mode: 'space' } }],
    reactantStates: [{ C: 'solid', O2: 'gas' }],
  },
  'chemistry.micro.organic-chemistry': {
    temperatureC: [150],
    structure: [{ schemaVersion: 1, moleculeId: 'C6H6', atomIndices: [0, 1, 2, 3, 4, 5], display: { mode: 'skeleton' } }],
    reactantStates: [{ CH3COOH: 'solid', C2H6O: 'gas' }],
  },
  'physics.circuit-lab': { document: [CIRCUIT_DOCUMENT] },
};
const INITIAL_PARAMS = {
  'physics.circuit-lab': { document: CIRCUIT_DOCUMENT },
};
const BASE_CONTEXT = {
  'chemistry.micro.molecule-lab': { reactionId: 'c-o2-co2', workspace: 'reaction', temperatureC: 250 },
  'chemistry.micro.organic-chemistry': { routeId: 'org-ch3cooh-c2h6o', workspace: 'route', temperatureC: 150 },
};
const INVALID_OVERRIDES = {
  'physics.circuit-lab': {
    document: { ...CIRCUIT_DOCUMENT, components: CIRCUIT_DOCUMENT.components.map((x) => x.id === 'r1'
      ? { ...x, nodes: ['n0', 'missing-node'] } : x) },
  },
  'chemistry.micro.molecule-lab': {
    structure: { schemaVersion: 1, moleculeId: 'H2O', atomIndices: [99] },
    reactantStates: { NaOH: 'liquid' },
  },
  'chemistry.micro.organic-chemistry': {
    structure: { schemaVersion: 1, moleculeId: 'C6H6', atomIndices: [100] },
    reactantStates: { NaOH: 'liquid' },
  },
};
const CONTEXT_OVERRIDES = {
  'physics.student-42-lever-balance': { xO: { mode: 'free' } },
  'physics.student-07-acceleration-force-mass': {
    hangerMass: { stage: 'force' },
    cartMass: { stage: 'mass', hangerMass: 0.05 },
    rampAngle: { stage: 'force' },
    n: { stage: 'force' },
    seed: { stage: 'force' },
    readMode: { stage: 'force', measurementMode: 'read' },
    measurementMode: { stage: 'force' },
  },
  'physics.student-21-transformer': {
    source: { mode: 'core' },
    core: { mode: 'core' },
  },
  'physics.student-32-convex-lens': {
    station: (value) => ({ mode: 'station', objectDistance: Number((0.1 * unwrap(value)).toFixed(3)) }),
  },
  'physics.student-33-density-measurement': {
    scenario: { mode: 'error' },
  },
  'physics.student-35-buoyancy-factors': {
    shape: { obj: 'clay', mode: 'shape' },
  },
  'physics.student-37-centripetal-force': {
    rA: (value) => ({ mode: 'free', rB: value }),
    rB: (value) => ({ mode: 'free', rA: value }),
  },
  'physics.holo-phys-lab:waves': {
    // Moving-source mode automatically uses the single-source emitter.
    mach: { mode: '1' },
  },
  'physics.holo-phys-lab:compton': {
    // Target selection intentionally updates the characteristic wavelength.
    source: (value) => ({ lam: value === 'ag' ? 56 : value === 'cu' ? 100 : 71 }),
  },
  'physics.holo-phys-lab:davisson': {
    // Crystal selection intentionally updates the lattice spacing.
    crystal: (value) => ({ d: value === 'al' ? 0.234 : value === 'cu' ? 0.209 : 0.203 }),
  },
  'chemistry.micro.molecule-lab': {
    temperatureC: { workspace: 'reaction', reactionId: 'c-o2-co2' },
    reactantStates: { workspace: 'reaction', reactionId: 'c-o2-co2' },
  },
  'chemistry.micro.organic-chemistry': {
    temperatureC: { workspace: 'route', routeId: 'org-ch3cooh-c2h6o' },
    reactantStates: { workspace: 'route', routeId: 'org-ch3cooh-c2h6o' },
  },
  'physics.circuit-lab': {
    document: {},
  },
  'physics.solar-system:M9': {
    m1: { config: 'tri', m2: 1, m3: 0.8 },
    m2: { config: 'tri', m1: 1.5, m3: 0.8 },
    m3: { config: 'tri', m1: 1.5, m2: 1 },
  },
};
const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
let sequence = 0;
const requestId = (kind) => `param-contract-${nonce}-${++sequence}-${kind}`;

function clone(x) { return JSON.parse(JSON.stringify(x)); }
function unwrap(x) {
  return x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length === 1
    && Object.hasOwn(x, 'value') ? x.value : x;
}
function same(a, b) { return JSON.stringify(unwrap(a)) === JSON.stringify(unwrap(b)); }
function defaults(cap) {
  return Object.fromEntries(Object.entries(cap.parameters || {})
    .filter(([, d]) => Object.hasOwn(d, 'default')).map(([n, d]) => [n, clone(d.default)]));
}
function candidates(name, def) {
  const out = [];
  if (def.valueWrapper && def.properties?.value) {
    for (const value of candidates(`${name}.value`, def.properties.value)) {
      out.push({ value });
    }
  } else if (Array.isArray(def.enum)) out.push(...def.enum.filter((x) => !same(x, def.default)));
  else if (def.type === 'boolean') out.push(!def.default);
  else if (['number', 'integer'].includes(def.type)) {
    const { min, max, step = 1, default: fallback } = def;
    if (Number.isFinite(min) && Number.isFinite(max)) {
      // Respect stepAnchor.  Choosing min+step is wrong whenever the default
      // is not on the min-based grid (common for ranges such as 0.02..0.20).
      const anchor = Number.isFinite(def.stepAnchor) ? def.stepAnchor
        : Number.isFinite(fallback) ? fallback : min;
      const validAt = (index) => {
        const value = Number((anchor + index * step).toFixed(10));
        if (value < min || value > max) return null;
        if (def.enum && !def.enum.some((x) => same(x, value))) return null;
        if (def.type === 'integer' && !Number.isInteger(value)) return null;
        return value;
      };
      const indexes = [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 8, -8, 10, -10];
      for (const index of indexes) {
        const value = validAt(index);
        if (value !== null && !same(value, fallback) && !out.some((x) => same(x, value))) out.push(value);
      }
      // Log-scaled/free numeric fields often have no step and a default near
      // one end.  Probe geometrically rather than only default +/- 1.
      if (!def.step || def.log === true || def.valueWrapper) {
        const numericDefault = Number.isFinite(fallback) ? fallback : Math.sqrt(min * max);
        for (const factor of [1.5, 2, 3, 10, 0.5, 0.25, 0.1, 1.1, 0.9]) {
          const value = Number((numericDefault * factor).toPrecision(12));
          if (value >= min && value <= max && (!def.enum || def.enum.some((x) => same(x, value)))
              && (!def.step || Math.abs((value - anchor) / step - Math.round((value - anchor) / step)) < 1e-7)
              && !same(value, fallback) && !out.some((x) => same(x, value))) out.push(value);
        }
      }
      for (const value of def.enum || []) {
        if (!same(value, fallback) && !out.some((x) => same(x, value))) out.push(value);
      }
    } else if (def.enum) {
      out.push(...def.enum.filter((x) => !same(x, fallback)));
    }
  } else if (def.type === 'string' && Array.isArray(def.allowedValues)) {
    out.push(...def.allowedValues.filter((x) => !same(x, def.default)));
  } else if (def.type === 'object' || def.type === 'array') {
    // Structured documents have dedicated verifiers and cross-field rules.
    // Their existing non-default evidence is audited separately.
  }
  return out;
}
function invalidValue(def) {
  // Use a wrong JSON type for fields locked to their default or lacking a
  // finite range.  A numeric out-of-range probe cannot prove rejection when
  // the schema intentionally allows exactly one fixed value.
  if (def.valueWrapper && def.properties?.value) return { value: invalidValue(def.properties.value) };
  if (def.fixedByDefault) return '__vep_invalid_type__';
  if (def.type === 'number' || def.type === 'integer') {
    if (Number.isFinite(def.max)) {
      const step = def.step || 1;
      const above = def.max + step;
      return Number.isFinite(above) && above > def.max ? above : def.max * 1.01 + 1;
    }
    if (Number.isFinite(def.min)) {
      const step = def.step || 1;
      const below = def.min - step;
      if (Number.isFinite(below) && below < def.min) return below;
      return def.min > 0 ? def.min / 2 : def.min - 1;
    }
    return 'not-a-number';
  }
  if (def.type === 'boolean') return 'not-a-boolean';
  if (def.type === 'string') return '__vep_invalid_enum__';
  return '__vep_invalid_type__';
}
function contextFor(job, name, value) {
  const override = CONTEXT_OVERRIDES[`${job.item.id}:${job.targetId}`]?.[name]
    || CONTEXT_OVERRIDES[job.item.id]?.[name] || {};
  return typeof override === 'function' ? override(value) : override;
}
function refsFor(item) {
  return item.capabilities?.length ? item.capabilities : [item.capability].filter(Boolean);
}
const jobs = [];
for (const item of registry) {
  if (only.length && !only.some((token) => item.id.includes(token.id))) continue;
  for (const ref of refsFor(item)) {
    const targetId = ref.variantId || 'default';
    if (only.length && !only.some((token) => item.id.includes(token.id)
      && (!token.target || token.target === targetId))) continue;
    const inv = inventory.entries[item.id]?.targets?.[targetId];
    // Explicitly requested targets are rechecked even if a previous gate
    // downgraded them while AC-2 evidence is being completed.
    if (!only.length && (!inv || inv.status !== 'verified')) continue;
    const capability = JSON.parse(fs.readFileSync(path.join(root, ref.capabilityPath), 'utf8'));
    jobs.push({ item, ref, targetId, capability });
  }
}
const browser = await chromium.launch({
  executablePath, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
const page = await context.newPage();
const report = {
  schemaVersion: 2, kind: 'parameter_contract_nondefault_and_negative', startedAt: new Date().toISOString(),
  ...(evidenceCommit ? { commit: evidenceCommit } : {}),
  base, rule: 'non-default configure + run state.params; invalid configure rejected without revision change',
  results: [], pageErrors: [],
};
page.on('pageerror', (e) => report.pageErrors.push({ message: e.message }));
const resultKey = (experimentId, targetId) => `${experimentId}:${targetId}`;
if (resume && fs.existsSync(path.join(root, reportPath))) {
  try {
    const previous = JSON.parse(fs.readFileSync(path.join(root, reportPath), 'utf8').replace(/^\uFEFF/, ''));
    if (Array.isArray(previous.results)) {
      const byKey = new Map();
      for (const row of previous.results) byKey.set(resultKey(row.experimentId, row.targetId), row);
      report.results = [...byKey.values()];
      report.startedAt = previous.startedAt || report.startedAt;
    }
  } catch (error) {
    console.warn(`无法读取 --resume 报告，将重新执行：${error.message}`);
  }
}

async function install(job) {
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(async ({ entry, experimentId, variantId }) => {
    const { LabHost } = await import('/assets/lab-bridge/host.js');
    document.body.innerHTML = '<div id="pc-shell"></div>';
    const frame = document.createElement('iframe');
    frame.id = 'pc-frame';
    frame.style.cssText = 'width:1280px;height:820px;border:0';
    const variant = variantId ? `&vep-variant=${encodeURIComponent(variantId)}` : '';
    const hash = variantId === 'default' || !variantId ? '' : `#${encodeURIComponent(variantId)}`;
    frame.src = `${entry}?contract=${Date.now()}-${Math.random().toString(36).slice(2)}&theme=off${variant}${hash}`;
    document.getElementById('pc-shell').append(frame);
    const host = new LabHost({
      frame, parentWindow: window, expectedOrigin: location.origin, selfOrigin: location.origin,
      experimentId, variantId, timeoutMs: 60000, handshakeTimeoutMs: 60000,
      acceptTimeoutMs: 60000, runTimeoutMs: 60000,
    });
    host.attach();
    window.__pcHost = host;
  }, { entry: job.item.entry, experimentId: job.item.id, variantId: job.targetId === 'default' ? '' : job.targetId });
  await page.waitForFunction(() => window.__pcHost?.ready, null, { timeout: 60000 });
}
async function call(method, ...args) {
  return page.evaluate(async ({ method, args }) => {
    try { return { ok: true, value: await window.__pcHost[method](...args) }; }
    catch (e) { return { ok: false, error: { code: e.code || null, message: e.message, details: e.details || null } }; }
  }, { method, args });
}
async function revision() { return page.evaluate(() => window.__pcHost.revision); }
async function configure(params) {
  const rev = await revision();
  return call('configure', rev, params, { requestId: requestId('configure') });
}
async function run() {
  const rev = await revision();
  return call('run', rev, { requestId: requestId('run') });
}
async function reset() {
  const rev = await revision();
  const out = await call('action', 'reset', {}, { revision: rev, requestId: requestId('reset') });
  return out;
}

for (const job of jobs) {
  const result = {
    experimentId: job.item.id, targetId: job.targetId, status: 'running',
    parameters: {}, negative: {}, startedAt: new Date().toISOString(),
  };
  try {
    const previous = resume ? report.results.find((row) => row.experimentId === job.item.id
      && row.targetId === job.targetId && row.status === 'pass') : null;
    if (previous) {
      console.log(`reuse ${previous.status} ${job.item.id}/${job.targetId}`);
      continue;
    }
    await install(job);
    const baseParams = { ...defaults(job.capability), ...(INITIAL_PARAMS[job.item.id] || {}) };
    let initial = await configure(baseParams);
    if (!initial.ok && job.item.id.startsWith('chemistry.micro.')) {
      // Micro temperature bounds are route-specific.  The global schema
      // default 25 is not legal for every default route; use a known legal
      // route context for the initial structure/atom pass.
      const routeId = job.item.id.endsWith('molecule-lab') ? 'c-o2-co2' : 'org-ch4-cl2';
      const routeField = job.item.id.endsWith('molecule-lab') ? 'reactionId' : 'routeId';
      initial = await configure({ ...baseParams, [routeField]: routeId, workspace: 'reaction', temperatureC: 250 });
    }
    if (!initial.ok) throw new Error(`默认参数无法配置：${JSON.stringify(initial.error)}`);
    const parameterNames = Object.keys(job.capability.parameters || {});
    for (const [name, definition] of Object.entries(job.capability.parameters || {})) {
      const row = { candidates: [], status: 'fail' };
      result.parameters[name] = row;
      row.candidates = [];
      if (['object', 'array'].includes(definition.type) && !definition.valueWrapper
          && !CANDIDATE_OVERRIDES[job.item.id]?.[name]) {
        row.status = 'not_executed_here';
        row.reason = 'structured documents use dedicated contract verifiers';
        continue;
      }
      const fixedCondition = definition.fixedCondition === true
        || (definition.fixedByDefault === true && definition.enum?.length === 1);
      const values = CANDIDATE_OVERRIDES[job.item.id]?.[name]
        || (fixedCondition ? [clone(definition.default)] : candidates(name, definition));
      for (const value of values) {
        const context = contextFor(job, name, value);
        await reset();
        const configured = await configure({ ...baseParams, ...(BASE_CONTEXT[job.item.id] || {}), ...context, [name]: value });
        if (!configured.ok) {
          row.candidates.push({ value, configure: 'rejected', error: configured.error });
          continue;
        }
        const ran = await run();
        const result = ran.ok ? ran.value.result : null;
        const stateParams = result?.state?.params || result?.params || result?.state || null;
        const stateAliases = {
          nm: ['baseWavelength', 'currentWavelength'],
          inten: ['baseIntensity', 'currentIntensity'],
          cath: ['baseCathode', 'currentCathode'],
          n1: ['primaryTurns'], n2: ['secondaryTurns'], U1: ['inputVoltage'],
        };
        let actual = stateParams ? (stateParams[name] ?? stateAliases[name]?.map((key) => stateParams[key])
          .find((value) => value !== undefined)) : undefined;
        if (name === 'document' && actual === undefined) {
          actual = result?.document || result?.topology?.document || null;
        }
        if (name === 'structure' && actual === undefined) {
          actual = result?.loadedStructure ? {
            schemaVersion: result.loadedStructure.schemaVersion,
            moleculeId: result.loadedStructure.moleculeId,
            atomIndices: result.loadedStructure.atomIndices,
            bondIndices: result.loadedStructure.bondIndices,
            display: result.loadedStructure.display,
          } : undefined;
        }
        const sourceActual = ran.ok ? ran.value.result?.sourceParams?.[name] : undefined;
        const expectedSource = definition.optionValues && value !== undefined
          ? definition.optionValues[unwrap(value)] : undefined;
        const normalizedExpected = name === 'document'
          ? (configured.value?.params?.document || configured.value?.document || value) : value;
        const pass = ran.ok && ((actual !== undefined && (same(actual, normalizedExpected)
            || (name !== 'document' && same(actual, value))))
          || (sourceActual !== undefined && expectedSource !== undefined && same(sourceActual, expectedSource)));
        const candidate = {
          value, configure: configured.ok ? 'pass' : 'fail', configuredRevision: configured.value?.revision ?? null,
          run: ran.ok ? 'pass' : 'fail', runId: ran.value?.runId || null,
          revision: ran.value?.revision ?? configured.value?.revision ?? null,
          expected: name === 'document' ? normalizedExpected : value,
          actual: actual ?? null, sourceActual: sourceActual ?? null, pass,
          ...(!ran.ok ? { error: ran.error } : {}),
        };
        row.candidates.push(candidate);
        if (pass) {
          row.status = 'pass';
          row.expected = candidate.expected;
          row.actual = candidate.actual;
          row.sourceActual = candidate.sourceActual;
          row.runId = candidate.runId;
          row.revision = candidate.revision;
          row.configuredRevision = candidate.configuredRevision;
          row.evidenceCandidate = row.candidates.length - 1;
          row.nonDefault = fixedCondition || !same(value, definition.default);
          row.fixedCondition = fixedCondition;
          row.readback = actual !== undefined && (same(actual, value) || same(actual, normalizedExpected))
            ? 'formalState' : 'mappedSourceState';
          break;
        }
      }
      if (row.status !== 'pass') row.reason = 'no legal nondefault candidate produced matching formal state';
    }
    const cachedNegative = legalOnly ? negativeCache.get(`${job.item.id}:${job.targetId}`) : null;
    for (const [name, definition] of Object.entries(job.capability.parameters || {})) {
      if (legalOnly && cachedNegative?.[name]) {
        result.negative[name] = cachedNegative[name];
        continue;
      }
      if (['object', 'array'].includes(definition.type) && !definition.valueWrapper
          && !INVALID_OVERRIDES[job.item.id]?.[name]) continue;
      await reset();
      const before = await revision();
      const value = INVALID_OVERRIDES[job.item.id]?.[name]
        || (name === 'temperatureC' && job.item.id.startsWith('chemistry.micro.')
          ? 1205 : invalidValue(definition));
      const context = contextFor(job, name, value);
      const outcome = await configure({ ...baseParams, ...(BASE_CONTEXT[job.item.id] || {}), ...context, [name]: value });
      const after = await revision();
      const rejected = !outcome.ok && Boolean(outcome.error?.code) && before === after;
      result.negative[name] = {
        status: rejected ? 'pass' : 'fail', value, beforeRevision: before, afterRevision: after,
        error: outcome.ok ? null : outcome.error, accepted: outcome.ok,
      };
    }
    if (parameterNames.length === 0 && !(legalOnly && cachedNegative?.__unknownParameter__)) {
      await reset();
      const before = await revision();
      const outcome = await configure({ __vep_unknown_parameter__: 1 });
      const after = await revision();
      const rejected = !outcome.ok && Boolean(outcome.error?.code) && before === after;
      result.negative.__unknownParameter__ = {
        status: rejected ? 'pass' : 'fail', beforeRevision: before, afterRevision: after,
        error: outcome.ok ? null : outcome.error, accepted: outcome.ok,
      };
    }
    if (legalOnly && cachedNegative?.__unknownParameter__) {
      result.negative.__unknownParameter__ = cachedNegative.__unknownParameter__;
    }
    result.negativeComplete = Object.keys(result.negative).length > 0
      && Object.values(result.negative).every((x) => x.status === 'pass');
    result.status = Object.values(result.parameters).every((x) => ['pass', 'not_executed_here'].includes(x.status))
      && result.negativeComplete ? 'pass' : 'fail';
  } catch (error) {
    result.status = 'error';
    result.error = { message: error.message, stack: error.stack };
  } finally {
    result.finishedAt = new Date().toISOString();
    const existingIndex = report.results.findIndex((row) => row.experimentId === result.experimentId
      && row.targetId === result.targetId);
    if (existingIndex >= 0) report.results[existingIndex] = result;
    else report.results.push(result);
    report.finishedAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(path.join(root, reportPath)), { recursive: true });
    fs.writeFileSync(path.join(root, reportPath), JSON.stringify(report, null, 2) + '\n');
    const passed = Object.values(result.parameters).filter((x) => x.status === 'pass').length;
    const total = Object.keys(result.parameters).length;
    const neg = Object.values(result.negative).filter((x) => x.status === 'pass').length;
    const negTotal = Object.keys(result.negative).length;
    console.log(`${result.status} ${job.item.id}/${job.targetId} nondefault ${passed}/${total} negative ${neg}/${negTotal}`);
    await page.evaluate(() => window.__pcHost?.detach?.()).catch(() => {});
    await page.goto('about:blank').catch(() => {});
  }
}
await browser.close();
report.status = report.results.every((r) => r.status === 'pass') ? 'pass' : 'fail';
fs.writeFileSync(path.join(root, reportPath), JSON.stringify(report, null, 2) + '\n');
if (report.status !== 'pass') process.exitCode = 1;
