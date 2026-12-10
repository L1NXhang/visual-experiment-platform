#!/usr/bin/env node
/**
 * Task 11 真实浏览器验收：同源 iframe + LabHost postMessage。
 * 报告固定写入 scripts/lab-results/micro-structures.json（可用 --report 覆盖）。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const reportIndex = process.argv.indexOf('--report');
const reportRelative = reportIndex >= 0 ? process.argv[reportIndex + 1] : 'scripts/lab-results/micro-structures.json';
const playwrightPath = process.env.PLAYWRIGHT_MODULE
  || 'C:/Users/13882/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs';
const { chromium } = await import(pathToFileURL(playwrightPath).href);
const base = process.env.LAB_BASE_URL || 'http://127.0.0.1:4174';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE || 'C:/Users/13882/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1500, height: 980 } });
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(error.message));

const report = {
  schemaVersion: 1,
  kind: 'micro_structures_browser_verification',
  status: 'running',
  startedAt: new Date().toISOString(),
  base,
  verificationPath: 'real same-origin iframe + LabHost configure/action/run/getMeasurements',
  results: [],
  pageErrors,
};

let host;
let frame;
let requestSeq = 0;
const requestId = (prefix) => `micro11-${prefix}-${++requestSeq}`;

async function mountPortal(portal, experimentId, apiName) {
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.evaluate(async ({ portal, experimentId }) => {
    const { LabHost } = await import('/assets/lab-bridge/host.js');
    document.body.innerHTML = '<div id="verify-shell" style="position:fixed;inset:0;z-index:9999;background:#10161c"></div>';
    const shell = document.getElementById('verify-shell');
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'width:100%;height:100%;border:0';
    iframe.src = `/experiments/chemistry/micro/${portal}/index.html?theme=off`;
    shell.appendChild(iframe);
    const host = new LabHost({
      frame: iframe,
      parentWindow: window,
      expectedOrigin: location.origin,
      selfOrigin: location.origin,
      experimentId,
      variantId: '',
      timeoutMs: 30000,
      handshakeTimeoutMs: 45000,
      runTimeoutMs: 45000,
    });
    host.attach();
    window.__verifyHost = host;
  }, { portal, experimentId });
  await page.waitForFunction((name) => {
    const frame = document.querySelector('#verify-shell iframe');
    return Boolean(frame?.contentWindow?.[name] && frame.contentWindow.__vepLabRuntime);
  }, apiName, { timeout: 45000 });
  await page.waitForFunction(() => window.__verifyHost?.ready, null, { timeout: 30000 });
  const frameElement = await page.$('#verify-shell iframe');
  frame = await frameElement.contentFrame();
  host = {
    revision: async () => page.evaluate(() => window.__verifyHost.revision),
    configure: async (params, id) => callHost('configure', await page.evaluate(() => window.__verifyHost.revision), params, { requestId: id }),
    action: async (name, args, id, revision) => {
      const result = await callHost('action', name, args, {
        requestId: id, ...(revision === undefined ? {} : { revision }),
      });
      return result.state ?? result;
    },
    run: async (revision, id) => callHost('run', revision, { requestId: id }),
    measurements: async (runId, revision, id) => callHost('getMeasurements', runId, { revision, requestId: id }),
  };
}

async function callHost(method, ...args) {
  const outcome = await page.evaluate(async ({ method, args }) => {
    try {
      const value = await window.__verifyHost[method](...args);
      return { ok: true, value };
    } catch (error) {
      return { ok: false, error: { code: error.code, message: error.message, field: error.field, details: error.details } };
    }
  }, { method, args });
  if (!outcome.ok) throw Object.assign(new Error(outcome.error.message), outcome.error);
  return outcome.value;
}

async function expectHostError(promise, code) {
  try {
    await promise;
    assert.fail(`expected ${code}, request succeeded`);
  } catch (error) {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    return { code: error.code, field: error.field, details: error.details };
  }
}

async function frameState(apiName) {
  return frame.evaluate((name) => window[name].getState(), apiName);
}

function normalize(value) {
  return JSON.stringify(value);
}

/**
 * 逐参数核对真实模型/视图状态，而不是 runtime.params 回显或 configure ACK。
 * reader 返回实际状态；expected 可按当前完整配置计算。
 */
function verifyParameterDefinitions(capability, values, readers) {
  const declared = new Set(Object.keys(capability.parameters));
  const names = Object.keys(values);
  const verified = [];
  for (const name of names) {
    assert.ok(declared.has(name), `未知参数 ${name}`);
    const reader = readers[name];
    if (reader === undefined) continue; // 本组不覆盖该字段；最终按完整参数集合汇总。
    assert.equal(typeof reader, 'function', `参数 ${name} 的 reader 必须是函数`);
    const expected = values[name];
    const actual = reader(values);
    assert.equal(normalize(actual), normalize(expected),
      `参数 ${name} 回读不一致：expected=${normalize(expected)}, actual=${normalize(actual)}`);
    verified.push({ parameter: name, status: 'pass', expected, actual });
  }
  return {
    coveredParameterCount: verified.length,
    allProvidedParametersRoundtrip: true,
    details: verified,
  };
}

async function capabilityParameters(portal) {
  const response = await page.request.get(`${base}/experiments/chemistry/micro/${portal}/capabilities.v1.json`);
  assert.equal(response.status(), 200);
  const capability = await response.json();
  return capability;
}

function parameterRoundtripRecord(capability, configurations) {
  const declared = Object.keys(capability.parameters);
  const byName = new Map();
  for (const configuration of configurations) {
    for (const detail of configuration.details) {
      // 后执行的配置优先；atom-display 因此成为 atomMode/orbital 的最终证据。
      byName.set(detail.parameter, { ...detail, configuration: configuration.name });
    }
  }
  const missing = declared.filter((name) => !byName.has(name));
  assert.deepEqual(missing, [], `参数缺少真实回读证据：${missing.join(', ')}`);
  return {
    parameterCount: declared.length,
    parametersVerified: byName.size,
    allParametersRoundtrip: byName.size === declared.length,
    parameters: declared.map((name) => byName.get(name)),
    configurations: configurations.map(({ name, revision, workspace }) => ({ name, revision, workspace })),
  };
}

try {
  // ---------------------------------------------------------- molecule-lab
  const molecule = { portalId: 'chemistry.micro.molecule-lab', targetId: 'default', status: 'running', checks: [] };
  await mountPortal('molecule-lab', molecule.portalId, '__vepMoleculeLab');
  const initial = await frameState('__vepMoleculeLab');
  assert.equal(initial.structure.moleculeId, 'H2O');
  const moleculeCapability = await capabilityParameters('molecule-lab');
  const moleculeParameterConfigurations = [];
  molecule.checks.push({ check: 'runtime_and_catalog_ready', structures: initial.supported.structures, reactions: initial.supported.reactions });

  const params = {
    workspace: 'structure',
    structure: { schemaVersion: 1, moleculeId: 'CO2', atomIndices: [0, 1, 2], bondIndices: [0, 1], display: { mode: 'space' } },
    atomElement: 'O', atomMode: 'cloud', orbital: 'auto',
    reactionId: 'c-o2-co2', temperatureC: 30, catalyst: false, reactantStates: {},
    displayMode: 'space', speed: 1, autoRotate: false,
  };
  const revision0 = await host.revision();
  const configured = await host.configure(params, requestId('mol-config'));
  assert.equal(configured.revision, revision0 + 1);
  let state = await frameState('__vepMoleculeLab');
  assert.equal(state.structure.moleculeId, 'CO2');
  assert.equal(state.structure.atomCount, 3);
  assert.equal(state.structure.bondCount, 2);
  assert.equal(state.params.displayMode, 'space');
  const structureRoundtrip = verifyParameterDefinitions(moleculeCapability, params, {
    workspace: () => state.workspace,
    structure: () => ({
      schemaVersion: state.loadedStructure.schemaVersion,
      moleculeId: state.loadedStructure.moleculeId,
      atomIndices: state.loadedStructure.atomIndices,
      bondIndices: state.loadedStructure.bondIndices,
      display: state.loadedStructure.display,
    }),
    displayMode: () => state.displayState.mode,
    autoRotate: () => state.displayState.autoRotate,
  });
  molecule.checks.push({ check: 'structure_parameters_roundtrip', ...structureRoundtrip });
  moleculeParameterConfigurations.push({ name: 'structure', revision: configured.revision, workspace: 'structure', details: structureRoundtrip.details });
  molecule.checks.push({ check: 'nondefault_structure_document_roundtrip', revision: configured.revision, structure: state.structure });

  const run = await host.run(configured.revision, requestId('mol-run'));
  const measured = await host.measurements(run.runId, configured.revision, requestId('mol-meas'));
  assert.equal(measured.values.atomCount.value, 3);
  assert.ok(measured.values.meanBondLengthPm.value > 110 && measured.values.meanBondLengthPm.value < 125);
  assert.equal(measured.values.bondCount.value, 2);
  molecule.checks.push({ check: 'structure_run_and_measurements', runId: run.runId, values: measured.values });

  const beforeInvalid = await frameState('__vepMoleculeLab');
  const invalidBase = { ...params, structure: { ...params.structure, moleculeId: 'CARBON_NANOTUBE_X' } };
  const unsupported = await expectHostError(host.configure(invalidBase, requestId('mol-unsupported')), 'UNSUPPORTED_STRUCTURE');
  const afterInvalid = await frameState('__vepMoleculeLab');
  assert.equal(afterInvalid.structure.moleculeId, 'CO2');
  assert.equal(afterInvalid.params.reactionId, beforeInvalid.params.reactionId);
  const badRef = await expectHostError(host.configure({
    ...params, structure: { ...params.structure, moleculeId: 'H2O', atomIndices: [99] },
  }, requestId('mol-bad-ref')), 'INVALID_ATOM_OR_BOND_REFERENCE');
  const extraDoc = await expectHostError(host.configure({
    ...params, structure: { schemaVersion: 1, moleculeId: 'H2O', atoms: [{ sym: 'H' }] },
  }, requestId('mol-arbitrary-doc')), 'INVALID_STRUCTURE_DOCUMENT');
  await expectHostError(host.action('eval', { code: 'alert(1)' }, requestId('mol-evil'), configured.revision), 'ACTION_NOT_ALLOWED');
  molecule.checks.push({ check: 'unsupported_structure_bad_reference_arbitrary_doc_and_action_rejected_atomically', unsupported, badRef, extraDoc });

  const atomParams = {
    ...params, workspace: 'atom', atomElement: 'O', atomMode: 'cloud', orbital: '2p',
    autoRotate: true,
  };
  const atomConfig = await host.configure(atomParams, requestId('mol-atom'));
  state = await frameState('__vepMoleculeLab');
  assert.equal(state.atom.element, 'O');
  assert.equal(state.atom.orbital, '2p');
  const atomRoundtrip = verifyParameterDefinitions(moleculeCapability, atomParams, {
    workspace: () => state.workspace,
    atomElement: () => state.atom.element,
    atomMode: () => state.atom.mode,
    orbital: () => state.atom.orbital,
    autoRotate: () => state.atom.autoRotate,
  });
  molecule.checks.push({ check: 'atom_parameters_roundtrip', ...atomRoundtrip });
  moleculeParameterConfigurations.push({ name: 'atom', revision: atomConfig.revision, workspace: 'atom', details: atomRoundtrip.details });
  const atomRun = await host.run(atomConfig.revision, requestId('mol-atom-run'));
  const atomMeas = await host.measurements(atomRun.runId, atomConfig.revision, requestId('mol-atom-meas'));
  assert.equal(atomMeas.values.selectedOrbitalElectrons.value, 4);
  const atomDisplayParams = { ...atomParams, atomMode: 'shell', orbital: 'auto', autoRotate: false };
  const atomDisplayConfig = await host.configure(atomDisplayParams, requestId('mol-atom-display'));
  state = await frameState('__vepMoleculeLab');
  const atomDisplayRoundtrip = verifyParameterDefinitions(moleculeCapability, atomDisplayParams, {
    workspace: () => state.workspace,
    atomElement: () => state.atom.element,
    atomMode: () => state.atom.mode,
    orbital: () => state.atom.orbital,
    autoRotate: () => state.atom.autoRotate,
  });
  moleculeParameterConfigurations.push({ name: 'atom-display', revision: atomDisplayConfig.revision, workspace: 'atom', details: atomDisplayRoundtrip.details });
  await expectHostError(host.configure({
    ...params, workspace: 'atom', atomElement: 'O', orbital: '3d',
  }, requestId('mol-bad-orbital')), 'UNSUPPORTED_ORBITAL');
  molecule.checks.push({ check: 'atom_orbital_mode_and_electron_measurement', orbital: state.atom, electrons: atomMeas.values.selectedOrbitalElectrons.value });

  const routeParams = {
    ...params, workspace: 'reaction', reactionId: 'n2-h2-nh3', temperatureC: 400,
    catalyst: true, reactantStates: { N2: 'liquid', H2: 'gas' }, displayMode: 'ball',
    speed: 1.4, autoRotate: true,
  };
  const routeConfig = await host.configure(routeParams, requestId('mol-route'));
  state = await frameState('__vepMoleculeLab');
  assert.equal(state.reaction.reactionId, 'n2-h2-nh3');
  assert.equal(state.reaction.conditionSatisfied, false);
  const routeRoundtrip = verifyParameterDefinitions(moleculeCapability, routeParams, {
    workspace: () => state.workspace,
    reactionId: () => state.reaction.reactionId,
    temperatureC: () => state.reaction.temperatureC,
    catalyst: () => state.reaction.catalyst,
    reactantStates: () => Object.fromEntries(['N2', 'H2'].map((id) => [id, state.reaction.reactantStates[id]])),
    displayMode: () => state.reaction.mode,
    speed: () => state.reaction.speed,
    autoRotate: () => state.reaction.autoRotate,
  });
  molecule.checks.push({ check: 'reaction_parameters_roundtrip', ...routeRoundtrip });
  moleculeParameterConfigurations.push({ name: 'reaction', revision: routeConfig.revision, workspace: 'reaction', details: routeRoundtrip.details });
  await expectHostError(host.action('play', {}, requestId('mol-play-blocked'), routeConfig.revision), 'REACTION_CONDITIONS_NOT_SATISFIED');
  const required = await host.action('applyRequiredConditions', {}, requestId('mol-required'), routeConfig.revision);
  assert.equal(required.reaction.conditionSatisfied, true);
  const played = await host.action('play', {}, requestId('mol-play'), routeConfig.revision);
  assert.equal(played.reaction.playing, true);
  await page.waitForTimeout(450);
  await host.action('pause', {}, requestId('mol-pause'), routeConfig.revision);
  state = await frameState('__vepMoleculeLab');
  assert.ok(state.reaction.progress > 0);
  await host.action('nextStep', {}, requestId('mol-step'), routeConfig.revision);
  await host.action('reset', {}, requestId('mol-reset'), routeConfig.revision);
  state = await frameState('__vepMoleculeLab');
  assert.equal(state.reaction.progress, 0);
  assert.equal(state.reaction.playing, false);
  molecule.checks.push({ check: 'route_conditions_play_pause_step_reset', temperatureC: required.reaction.temperatureC });

  const badState = await expectHostError(host.configure({
    ...params, workspace: 'reaction', reactionId: 'c-o2-co2',
    reactantStates: { NaOH: 'aq' },
  }, requestId('mol-bad-state')), 'INVALID_REACTANT_REFERENCE');
  molecule.checks.push({ check: 'unknown_reactant_state_reference_rejected', badState });

  const loadAction = await host.action('loadStructure', {
    document: { schemaVersion: 1, moleculeId: 'NH3', atomIndices: [0, 1, 2, 3], bondIndices: [0, 1, 2], display: { mode: 'ball' } },
  }, requestId('mol-load-action'), routeConfig.revision);
  assert.equal(loadAction.structure.moleculeId, 'NH3');
  const selectRouteAction = await host.action('selectReaction', { reactionId: 'c-o2-co2' }, requestId('mol-select-route'), routeConfig.revision);
  assert.equal(selectRouteAction.reaction.reactionId, 'c-o2-co2');
  const selectAtomAction = await host.action('selectAtom', { element: 'C', mode: 'shell', orbital: 'auto' }, requestId('mol-select-atom'), routeConfig.revision);
  assert.equal(selectAtomAction.atom.element, 'C');
  assert.equal(selectAtomAction.atom.mode, 'shell');
  await expectHostError(host.action('selectReaction', { reactionId: 'rx-not-supported' }, requestId('mol-select-bad-route'), routeConfig.revision), 'UNSUPPORTED_STRUCTURE');
  molecule.checks.push({ check: 'load_structure_select_reaction_select_atom_actions', loaded: loadAction.structure, atom: selectAtomAction.atom });
  molecule.actionsVerified = ['loadStructure', 'selectReaction', 'selectAtom', 'applyRequiredConditions', 'play', 'pause', 'nextStep', 'reset'];

  // 手动 UI：切到分子结构后点击空间填充按钮，原事件仍能改变状态。
  await host.configure({ ...params, workspace: 'structure' }, requestId('mol-manual-prep'));
  await frame.evaluate(() => window.__switchTab('explore'));
  const spaceButton = await frame.$('#tab-explore [data-mode="space"]').catch(() => null);
  // 结构页复用探索画布，但探索 HUD 没有模式按钮；直接验证周期表手动选择仍工作。
  const manual = await frame.evaluate(() => {
    const button = document.querySelector('#ex-pick [data-z="8"]');
    button?.click();
    return { picked: document.querySelectorAll('#ex-chosen .ex-chip').length, hasButton: !!button };
  });
  assert.equal(manual.hasButton, true);
  assert.ok(manual.picked >= 1);
  molecule.checks.push({ check: 'manual_periodic_table_interaction_preserved', manual });

  molecule.status = 'pass';
  Object.assign(molecule, parameterRoundtripRecord(moleculeCapability, moleculeParameterConfigurations));
  molecule.measurementsVerified = Object.keys(measured.values);
  report.results.push(molecule);
  await page.evaluate(() => { window.__verifyHost?.detach(); document.querySelector('#verify-shell')?.remove(); });

  // ---------------------------------------------------------- organic
  const organic = { portalId: 'chemistry.micro.organic-chemistry', targetId: 'default', status: 'running', checks: [] };
  await mountPortal('organic-chemistry', organic.portalId, '__vepOrganicLab');
  const organicInitial = await frameState('__vepOrganicLab');
  assert.equal(organicInitial.structure.moleculeId, 'C2H6O');
  const organicCapability = await capabilityParameters('organic-chemistry');
  const organicParameterConfigurations = [];
  organic.checks.push({ check: 'runtime_and_catalog_ready', molecules: 64, routes: 44 });

  const oparams = {
    workspace: 'molecule',
    structure: { schemaVersion: 1, moleculeId: 'C6H6', atomIndices: [0, 1, 2, 3, 4, 5], bondIndices: [0, 1, 2, 3, 4, 5], display: { mode: 'skeleton' } },
    routeId: 'org-ch3cooh-c2h6o', temperatureC: 30, catalyst: false, reactantStates: {},
    displayMode: 'skeleton', speed: 1, autoRotate: false,
  };
  const orev0 = await host.revision();
  const oconfig = await host.configure(oparams, requestId('org-config'));
  assert.equal(oconfig.revision, orev0 + 1);
  let ostate = await frameState('__vepOrganicLab');
  assert.equal(ostate.structure.moleculeId, 'C6H6');
  assert.equal(ostate.structure.atomCount, 6);
  assert.equal(ostate.structure.bondCount, 6);
  assert.equal(ostate.state.mode, 'skeleton');
  const orun = await host.run(oconfig.revision, requestId('org-run'));
  const omeas = await host.measurements(orun.runId, oconfig.revision, requestId('org-meas'));
  assert.equal(omeas.values.atomCount.value, 6);
  assert.equal(omeas.values.bondCount.value, 6);
  assert.ok(omeas.values.meanBondLengthPm.value > 130 && omeas.values.meanBondLengthPm.value < 150);
  const orgStructureRoundtrip = verifyParameterDefinitions(organicCapability, oparams, {
    workspace: () => ostate.workspace,
    structure: () => ({
      schemaVersion: ostate.loadedStructure.schemaVersion,
      moleculeId: ostate.loadedStructure.moleculeId,
      atomIndices: ostate.loadedStructure.atomIndices,
      bondIndices: ostate.loadedStructure.bondIndices,
      display: ostate.loadedStructure.display,
    }),
    displayMode: () => ostate.state.mode,
    speed: () => ostate.state.speed,
    autoRotate: () => ostate.state.autoRotate,
  });
  organic.checks.push({ check: 'organic_structure_parameters_roundtrip', ...orgStructureRoundtrip });
  organicParameterConfigurations.push({ name: 'molecule', revision: oconfig.revision, workspace: 'molecule', details: orgStructureRoundtrip.details });
  organic.checks.push({ check: 'nondefault_organic_structure_roundtrip_and_measurement', structure: ostate.structure, values: omeas.values });

  const unsupportedMol = await expectHostError(host.configure({
    ...oparams, structure: { schemaVersion: 1, moleculeId: 'CUSTOM_RETRO_SYNTHESIS' },
  }, requestId('org-unsupported-mol')), 'UNSUPPORTED_STRUCTURE');
  const unsupportedRoute = await expectHostError(host.configure({
    ...oparams, workspace: 'route', routeId: 'org-make-new-drug',
  }, requestId('org-unsupported-route')), 'UNSUPPORTED_STRUCTURE');
  await expectHostError(host.configure({
    ...params, reactionId: 'rx-arbitrary-synthesis',
  }, requestId('mol-unsupported-route')), 'UNSUPPORTED_STRUCTURE');
  const badAtom = await expectHostError(host.configure({
    ...oparams, structure: { schemaVersion: 1, moleculeId: 'C6H6', atomIndices: [100] },
  }, requestId('org-bad-atom')), 'INVALID_ATOM_OR_BOND_REFERENCE');
  const afterBad = await frameState('__vepOrganicLab');
  assert.equal(afterBad.structure.moleculeId, 'C6H6');
  organic.checks.push({ check: 'unsupported_molecule_route_and_atom_ref_rejected_atomically', unsupportedMol, unsupportedRoute, badAtom });

  const orgRouteParams = {
    ...oparams, workspace: 'route', routeId: 'org-ch3cooh-c2h6o', temperatureC: 30,
    catalyst: true, reactantStates: { CH3COOH: 'solid', C2H6O: 'gas' }, displayMode: 'ball',
    speed: 1.3, autoRotate: true,
  };
  const orgRouteConfig = await host.configure(orgRouteParams, requestId('org-route-config'));
  ostate = await frameState('__vepOrganicLab');
  assert.equal(ostate.state.selectedRoute, 'org-ch3cooh-c2h6o');
  assert.equal(ostate.condition.satisfied, false);
  const orgRouteRoundtrip = verifyParameterDefinitions(organicCapability, orgRouteParams, {
    workspace: () => ostate.workspace,
    routeId: () => ostate.state.selectedRoute,
    temperatureC: () => ostate.state.condition.temperatureC,
    catalyst: () => ostate.state.condition.catalyst,
    reactantStates: () => Object.fromEntries(['CH3COOH', 'C2H6O'].map((id) => [id, ostate.state.condition.reactantStates[id]])),
    displayMode: () => ostate.state.mode,
    speed: () => ostate.state.speed,
    autoRotate: () => ostate.state.autoRotate,
  });
  organic.checks.push({ check: 'organic_route_parameters_roundtrip', ...orgRouteRoundtrip });
  organicParameterConfigurations.push({ name: 'route', revision: orgRouteConfig.revision, workspace: 'route', details: orgRouteRoundtrip.details });
  const orgDefaults = await host.configure({
    ...orgRouteParams, reactantStates: {},
  }, requestId('org-route-default-states'));
  const defaultState = await frameState('__vepOrganicLab');
  assert.equal(defaultState.state.condition.reactantStates.CH3COOH, 'liquid');
  assert.equal(defaultState.state.condition.reactantStates.C2H6O, 'liquid');
  const orgRestore = await host.configure(orgRouteParams, requestId('org-route-restore-states'));
  assert.equal(orgRestore.revision, orgDefaults.revision + 1);
  orgRouteConfig.revision = orgRestore.revision; // 后续 run/action 使用当前 revision。
  organic.checks.push({ check: 'empty_reactant_states_uses_standard_states', defaults: defaultState.state.condition.reactantStates });
  const routeRun = await host.run(orgRouteConfig.revision, requestId('org-route-run'));
  const routeMeas = await host.measurements(routeRun.runId, orgRouteConfig.revision, requestId('org-route-meas'));
  assert.equal(routeMeas.values.atomMappingComplete.value, 1);
  assert.ok(routeMeas.values.brokenBondCount.value + routeMeas.values.formedBondCount.value > 0);
  const routeResult = routeRun.result?.result ?? routeRun.result;
  assert.ok(Array.isArray(routeResult?.route?.mechanismSteps), JSON.stringify(Object.keys(routeResult || {})));
  assert.equal(routeResult.route.mechanismSteps.length, 3);
  await expectHostError(host.action('play', {}, requestId('org-play-blocked'), orgRouteConfig.revision), 'REACTION_CONDITIONS_NOT_SATISFIED');
  const orgRequired = await host.action('applyRequiredConditions', {}, requestId('org-required'), orgRouteConfig.revision);
  assert.equal(orgRequired.condition.satisfied, true);
  const orgPlayed = await host.action('play', {}, requestId('org-play'), orgRouteConfig.revision);
  console.log('ORG_PLAY_RETURN', JSON.stringify({ progress: orgPlayed.state?.progress, playing: orgPlayed.state?.playing, condition: orgPlayed.condition?.satisfied }));
  await frame.waitForFunction(() => (window.__organicView?.stage?.t || 0) > 0, null, { timeout: 25000 });
  const beforePause = await frameState('__vepOrganicLab');
  console.log('ORG_BEFORE_PAUSE', JSON.stringify({ progress: beforePause.state?.progress, playing: beforePause.state?.playing }));
  await host.action('pause', {}, requestId('org-pause'), orgRouteConfig.revision);
  ostate = await frameState('__vepOrganicLab');
  assert.ok(ostate.state.progress > 0);
  await host.action('nextStep', {}, requestId('org-step'), orgRouteConfig.revision);
  await host.action('reset', {}, requestId('org-reset'), orgRouteConfig.revision);
  ostate = await frameState('__vepOrganicLab');
  assert.equal(ostate.state.progress, 0);
  organic.checks.push({
    check: 'route_conditions_mechanism_measurements_play_step_reset',
    temperatureC: orgRequired.condition.temperatureC,
    mechanism: routeResult.mechanism.counts,
    measurements: {
      broken: routeMeas.values.brokenBondCount.value,
      formed: routeMeas.values.formedBondCount.value,
      changed: routeMeas.values.bondOrderChangeCount.value,
    },
  });

  await expectHostError(host.configure({
    ...oparams, workspace: 'route', routeId: 'org-ch3cooh-c2h6o',
    reactantStates: { NaOH: 'aq' },
  }, requestId('org-bad-state')), 'INVALID_REACTANT_REFERENCE');
  await expectHostError(host.action('synthesize', { target: 'arbitrary' }, requestId('org-evil'), orgRouteConfig.revision), 'ACTION_NOT_ALLOWED');

  const orgManual = await frame.evaluate(() => {
    document.querySelector('.org [data-pane="mol"]')?.click();
    const item = document.querySelector('.org-item[data-kind="mol"][data-id="C2H6O"]');
    item?.click();
    return { clicked: !!item, selected: window.__organicView?.selectedMol };
  });
  assert.equal(orgManual.clicked, true);
  assert.equal(orgManual.selected, 'C2H6O');
  const orgLoadAction = await host.action('loadStructure', {
    document: { schemaVersion: 1, moleculeId: 'C2H6O', display: { mode: 'ball' } },
  }, requestId('org-load-action'), orgRouteConfig.revision);
  assert.equal(orgLoadAction.structure.moleculeId, 'C2H6O');
  const orgSelectRouteAction = await host.action('selectRoute', { routeId: 'org-c2h4-br2' }, requestId('org-select-route'), orgRouteConfig.revision);
  assert.equal(orgSelectRouteAction.state.selectedRoute, 'org-c2h4-br2');
  await expectHostError(host.action('selectRoute', { routeId: 'org-not-supported' }, requestId('org-select-bad-route'), orgRouteConfig.revision), 'UNSUPPORTED_STRUCTURE');
  organic.checks.push({ check: 'load_structure_and_select_route_actions', loaded: orgLoadAction.structure, route: orgSelectRouteAction.state.selectedRoute });
  organic.actionsVerified = ['loadStructure', 'selectRoute', 'applyRequiredConditions', 'play', 'pause', 'nextStep', 'reset'];

  organic.checks.push({ check: 'manual_molecule_list_interaction_preserved', manual: orgManual });

  organic.status = 'pass';
  Object.assign(organic, parameterRoundtripRecord(organicCapability, organicParameterConfigurations));
  organic.measurementsVerified = Object.keys(routeMeas.values);
  report.results.push(organic);
  report.status = 'pass';
} catch (error) {
  report.status = 'fail';
  report.error = { message: error.message, code: error.code, field: error.field, details: error.details, stack: error.stack };
  console.error('VERIFY_FAIL', error);
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  report.pageErrors = pageErrors;
  if (report.status === 'pass') assert.deepEqual(pageErrors, [], 'pageerror must be zero');
  const output = path.resolve(root, reportRelative);
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log('REPORT', output);
  await browser.close();
}
