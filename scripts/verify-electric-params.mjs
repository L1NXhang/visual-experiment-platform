#!/usr/bin/env node
/**
 * Strict parameter readback verification for student experiments 10-25.
 *
 * Every declared parameter is sent through the real LabHost configure path
 * with a legal non-default value and then compared with the experiment's own
 * formal getState() snapshot (not the configure ACK).  Some experiments lock
 * variables outside one stage; `scenarios` allows independent legal contexts
 * whose verified-name union covers the complete capability schema.
 *
 * The script can merge fresh evidence into an existing action/measurement
 * report without deleting any prior fields:
 *   node scripts/verify-electric-params.mjs --merge scripts/lab-results/electric-optics-10-25.json
 */
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argValue = (name, fallback = null) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const mergeRelative = argValue('--merge');
const outputRelative = argValue('--output', mergeRelative || 'scripts/lab-results/electric-params-10-25.json');
const only = new Set((argValue('--only', '') || '').split(',').filter(Boolean).map(String));
async function resolvePlaywright() {
  if (process.env.PLAYWRIGHT_MODULE) {
    return path.isAbsolute(process.env.PLAYWRIGHT_MODULE)
      ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : process.env.PLAYWRIGHT_MODULE;
  }
  const candidates = [
    'playwright',
    path.join(process.env.APPDATA || '', 'npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs'),
  ];
  for (const candidate of candidates) {
    try {
      if (path.isAbsolute(candidate)) {
        if (!existsSync(candidate)) continue;
        return pathToFileURL(candidate).href;
      }
      return import.meta.resolve(candidate);
    } catch { /* try next local installation */ }
  }
  throw new Error('未找到 playwright；请设置 PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs');
}
const { chromium } = await import(await resolvePlaywright());
function resolveChromium() {
  if (process.env.CHROMIUM_EXECUTABLE) return process.env.CHROMIUM_EXECUTABLE;
  const rootDir = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (!rootDir || !existsSync(rootDir)) return undefined;
  const installations = readdirSync(rootDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^chromium-\d+$/.test(entry.name))
    .sort((a, b) => Number(b.name.slice(9)) - Number(a.name.slice(9)));
  for (const installation of installations) {
    for (const relative of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe']) {
      const candidate = path.join(rootDir, installation.name, relative);
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}
const base = process.env.LAB_BASE_URL || 'http://127.0.0.1:4174';
const executablePath = resolveChromium();

const dirs = readdirSync(path.join(root, 'experiments/physics'))
  .filter((name) => /^student-(10|11|12|13|16|17|18|19|20|21|22|23|24|25)-/.test(name))
  .sort((a, b) => Number(a.slice(8, 10)) - Number(b.slice(8, 10)));

// Formal state keys differ from capability names only where the page uses a
// shorter internal vocabulary.  These mappings point at getState(), never at
// private simulator objects or DOM guesses.
const keyMaps = {
  10: { material: 'material', diameter: 'diameter', length: 'length', emf: 'emf',
    rheostat: 'rheostat', currentRange: 'currentRange', voltageRange: 'voltageRange',
    connection: 'connection', ideal: 'ideal', seed: 'seed', mode: 'mode' },
  11: { emf: 'emf', internalResistance: 'internalResistance', resistance: 'resistance',
    voltmeterResistance: 'voltmeterResistance', ideal: 'ideal', seed: 'seed', mode: 'mode' },
  12: { rxPosition: 'rxPosition', rheostat: 'rheostat', redProbe: 'redProbe',
    blackProbe: 'blackProbe', switchClosed: 'switchClosed', jumperInstalled: 'jumperInstalled' },
  13: { polarity: 'polarity', emf: 'emf', rheostat: 'rheostat', currentRange: 'currentRange',
    voltageRange: 'voltageRange', connection: 'connection', ideal: 'ideal',
    theoryCurve: 'theoryCurve', seed: 'seed', mode: 'mode' },
  16: { compareDimension: 'compareDimension', microModel: 'microModel' },
  17: { mode: 'mode', targetVolume: 'targetVolume', moveRate: 'moveRate',
    temperatureC: 'temperatureC', leakEnabled: 'leakEnabled', leakRate: 'leakRate',
    handWarming: 'handWarming', deadVolume: 'deadVolume', timeScale: 'timeScale' },
  18: { nm: 'baseWavelength', inten: 'baseIntensity', cath: 'baseCathode',
    shutter: 'shutter', voltage: 'voltage', scanRange: 'scanRange', speed: 'speed', mode: 'mode' },
  19: { mode: 'mode', magnetStrength: 'magnetStrength', speed: 'speed' },
  20: { mode: 'mode', magnet: 'magnet', turns: 'turns', height: 'height', speed: 'speed' },
  21: { n1: 'n1', n2: 'n2', U1: 'U1', source: 'source', core: 'core', load: 'load',
    ideal: 'ideal', swapped: 'swapped', range: 'range', mode: 'mode' },
  22: {},
  23: { wavelengthNm: 'wavelengthNm', slitDistance: 'slitDistance',
    singleSlitWidth: 'singleSlitWidth', screenDistance: 'screenDistance',
    intervalCount: 'intervalCount', ideal: 'ideal', brightness: 'brightness',
    oneSlit: 'oneSlit', head: 'head', mode: 'mode' },
  24: {},
  25: {},
};

function alternateValue(definition, name) {
  if (Object.hasOwn(definition, 'verifyValue')) return definition.verifyValue;
  if (definition.enum) {
    const alternatives = definition.enum.filter((value) => value !== definition.default);
    if (!alternatives.length) throw new Error(`参数 ${name} 没有非默认枚举值`);
    // Prefer a stable, physically meaningful value over the last item.
    return alternatives[0];
  }
  if (definition.type === 'boolean') return !definition.default;
  if (definition.type === 'number' || definition.type === 'integer') {
    const { min, max, step = 1, default: defaultValue } = definition;
    const candidates = [
      definition.verifyValue,
      min !== undefined && min !== defaultValue ? min : null,
      max !== undefined && max !== defaultValue ? max : null,
      min !== undefined ? min + step : null,
      defaultValue + step,
      defaultValue - step,
    ].filter((value) => value !== null && value !== undefined
      && value >= (min ?? -Infinity) && value <= (max ?? Infinity));
    const value = candidates[0];
    if (value === undefined) throw new Error(`参数 ${name} 无法生成非默认合法值`);
    return value;
  }
  throw new Error(`参数 ${name} 缺少自动非默认值生成规则`);
}

function scenarioParams(capability, overrides = {}) {
  return Object.fromEntries(Object.entries(capability.parameters).map(([name, definition]) => [
    name,
    Object.hasOwn(overrides, name) ? overrides[name] : definition.default,
  ]));
}

function buildScenarios(number, capability) {
  const all = scenarioParams(capability);
  const scenarios = [];
  const add = (label, overrides = {}, names = null) => {
    const params = { ...all, ...overrides };
    for (const [name, value] of Object.entries(params)) {
      if (!capability.parameters[name].enum) continue;
      if (!capability.parameters[name].enum.includes(value)) {
        throw new Error(`${number} 场景 ${label} 的 ${name}=${value} 非法`);
      }
    }
    scenarios.push({ label, params, names });
  };

  if (number === 12) {
    // ohmZero must stay in [0,1], but the stage's mode/range do not lock it.
    add('full-dc-voltage', { mode: 'full', range: 'dcv10', redProbe: 'B+', blackProbe: 'B-',
      ohmZero: 0.42, rheostat: 12.5, switchClosed: false, jumperInstalled: false, rxPosition: 73 });
    add('ohm-stage-mode', { mode: 'ohm', range: 'ohm1' }, ['mode']);
  } else if (number === 13) {
    add('bulb-alternate', { mode: 'bulb', polarity: -1, emf: 5.5, rheostat: 8,
      currentRange: 3, voltageRange: 15, connection: 'in', ideal: true,
      theoryCurve: false, seed: 20261213 });
    // Diode mode has a different legal current-range set; verify its non-default
    // mode separately rather than sending an invalid 3 A configuration.
    add('diode-mode', { mode: 'diode', currentRange: 0.06, polarity: -1 }, ['mode']);
  } else if (number === 16) {
    add('compare-alternate', { mode: 'compare', concentrationPercent: 0.35, dropsPerML: 200,
      depthCm: 1.8, powderPercent: 30, dropHeightCm: 3.5, seed: 17,
      compareDimension: 'powder', manualCount: true, microModel: 'sphere' });
  } else if (number === 17) {
    add('fast-alternate', { mode: 'fast', targetVolume: 2.8, moveRate: 0.6,
      temperatureC: 25, leakEnabled: true, leakRate: 0.04, handWarming: true,
      deadVolume: 0.2, timeScale: 0.25 });
  } else if (number === 18) {
    add('basic-alternate', { mode: 'basic', nm: 546, inten: 60, cath: 'k',
      shutter: false, voltage: 1.25, scanRange: 'fine', speed: 2 });
    add('intensity-stage-mode', { mode: 'intensity' }, ['mode']);
  } else if (number === 19) {
    // Mode-specific validation is part of the formal contract.  Use legal
    // ranges in two contexts to verify every declared name.
    add('mode1-alternate', { mode: 1, magnetStrength: 450, speed: 0.25 });
    add('mode4-strong-magnet', { mode: 4, magnetStrength: 600, speed: 1 }, ['mode', 'magnetStrength']);
  } else if (number === 20) {
    add('mode1-custom', { mode: 1, magnet: 3, turns: 800, height: 0.42, speed: 0.5 });
    add('mode2-controlled', { mode: 2, magnet: 2, turns: 400, height: 0.3, speed: 1 },
      ['mode', 'speed']);
  } else if (number === 21) {
    add('core-alternate', { mode: 'core', n1: 1400, n2: 800, U1: 10,
      source: 'dc', core: 'none', load: 'lamp', ideal: true, swapped: true, range: 200 });
  } else if (number === 22) {
    add('alternate', { stringLengthCm: 80, ballDiameterCm: 2.5, material: 'copper',
      angleDeg: 8, cycleCount: 20, gravity: 9.7936, timing: 'manual', conical: true,
      ideal: true, speed: 1 });
  } else if (number === 23) {
    add('basic-alternate', { mode: 'basic', wavelengthNm: 532, slitDistance: 0.35,
      singleSlitWidth: 0.16, screenDistance: 550, intervalCount: 8, ideal: true,
      brightness: 1.3, oneSlit: true, head: 4.25 });
    add('wave-stage-mode', { mode: 'wave' }, ['mode']);
  } else if (number === 24) {
    add('full-alternate', { mode: 'full', incidentAngle: 55, trueIndex: 1.7,
      bbOffsetMm: 3.5, p4OffsetMm: -2.5, brickRotationDeg: 3, tirAngle: 45 });
    add('law-stage-mode', { mode: 'law' }, ['mode']);
  } else if (number === 25) {
    add('basic-alternate', { mode: 'basic', acceleratingVoltage: 210,
      excitationCurrent: 1.25, currentDirection: -1, particle: 'p' });
    add('scan-mode', { mode: 'scan' }, ['mode']);
  } else {
    const overrides = {};
    for (const [name, definition] of Object.entries(capability.parameters)) {
      // Keep mode at its default in the combined scenario.  A second scenario
      // below verifies a non-default mode without the first mode's couplings.
      overrides[name] = name === 'mode' && definition.default !== undefined
        ? definition.default : alternateValue(definition, name);
    }
    add('all-nondefault', overrides);
    if (capability.parameters.mode?.enum?.length > 1) {
      const nonDefaultMode = capability.parameters.mode.enum.find((value) =>
        value !== capability.parameters.mode.default);
      const modeOverrides = { mode: nonDefaultMode };
      // Experiments whose non-default stage locks controlled variables need
      // the remaining values reset to that stage's legal defaults.
      if (number === 20) Object.assign(modeOverrides, { magnet: 2, turns: 400, height: 0.3 });
      add('nondefault-mode', modeOverrides, ['mode']);
    }
  }
  return scenarios;
}

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(error.message));

function closeEnough(actual, expected, definition) {
  if (typeof expected === 'number' && typeof actual === 'number') {
    // Geometry conversions (mm <-> m, percent <-> fraction) are normalized by
    // the formal state readback itself; exact numeric equality is expected for
    // direct keys, with only floating-point representation tolerance here.
    const tolerance = definition.type === 'integer' ? 0 : 1e-8 * Math.max(1, Math.abs(expected));
    return Math.abs(actual - expected) <= tolerance;
  }
  return actual === expected;
}

function readbackKey(number, name) {
  return keyMaps[number]?.[name] || name;
}

const implementationFixes = {
  18: {
    file: 'experiments/physics/student-18-photoelectric-effect/index.html',
    symbol: 'setMode',
    issue: 'Leaving planck for another stage retained Umax=2.5, while setParams restored the requested scan range; the formal apply readback rejected valid non-planck configurations.',
    change: 'Restore the standard -2.5..10 V range only when leaving the planck-only fine scan; explicit full-range requests are still applied by setParams.',
  },
};

async function waitForExperiment(experimentId) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const frame = page.frames().find((item) => item !== page.mainFrame()
      && item.url().includes(`/experiments/physics/${experimentId.replace('physics.student-', 'student-').replace(/-[a-z-]+$/, '')}`));
    if (frame) {
      const ready = await frame.evaluate(() => Boolean(window.__vepLabRuntime
        && window.__vepLabCapability && document.readyState !== 'loading')).catch(() => false);
      if (ready) {
        await page.waitForFunction(() => window.__vepLabPanel?.host?.ready, null, { timeout: 30000 });
        return frame;
      }
    }
    await page.waitForTimeout(300);
  }
  throw new Error(`等待 ${experimentId} LabHost/runtime 超时`);
}

async function hostConfigure(revision, params, requestId) {
  return page.evaluate(async ({ revision, params, requestId }) => {
    const host = window.__vepLabPanel.host;
    try {
      return { ok: true, value: await host.configure(revision, params, { requestId }) };
    } catch (error) {
      return { ok: false, error: { code: error.code, message: error.message, details: error.details } };
    }
  }, { revision, params, requestId });
}

const output = {
  schemaVersion: 1,
  status: 'running',
  startedAt: new Date().toISOString(),
  base,
  transport: 'real Chromium LabHost parent iframe postMessage v1 + formal getState readback',
  policy: 'legal non-default configure; every counted name compared against experiment getState in a valid scenario; ACK alone is not evidence',
  results: [],
  pageErrors,
};
let previous = null;
if (mergeRelative) {
  previous = JSON.parse(await readFile(path.resolve(root, mergeRelative), 'utf8'));
  output.mergeSource = mergeRelative;
}

try {
  for (const directory of dirs) {
    const number = Number(directory.slice(8, 10));
    if (only.size && !only.has(String(number)) && !only.has(directory)) continue;
    const experimentId = `physics.${directory}`;
    const capability = JSON.parse(await readFile(
      path.join(root, 'experiments/physics', directory, 'capabilities.v1.json'), 'utf8'));
    const declared = Object.keys(capability.parameters);
    const scenarios = buildScenarios(number, capability);
    const evidence = {};
    const nonDefaultEvidence = new Set();
    const failures = [];
    const scenarioReports = [];
    const checks = [];
    let configureCount = 0;

    await page.goto(`${base}/#/experiment/${experimentId}`, {
      waitUntil: 'domcontentloaded', timeout: 60000,
    });
    const frame = await waitForExperiment(experimentId);
    await page.waitForTimeout(700);

    for (const [scenarioIndex, scenario] of scenarios.entries()) {
      const revision = await page.evaluate(() => window.__vepLabPanel.host.revision);
      const requestId = `strict-param-${number}-${scenarioIndex}-${Date.now()}`;
      const configured = await hostConfigure(revision, scenario.params, requestId);
      configureCount += 1;
      if (!configured.ok) {
        const message = `configure rejected [${configured.error.code}] ${configured.error.message}`;
        for (const name of scenario.names || declared) {
          if (!scenario.names || scenario.names.includes(name)) failures.push({ parameter: name, message });
        }
        scenarioReports.push({ label: scenario.label, status: 'fail', error: configured.error });
        continue;
      }
      const after = await frame.evaluate(() => {
        // Find the single formal API used by this page's adapter without
        // touching private simulator state.
        const candidates = Object.keys(window).filter((key) => /^__vep[A-Z]/.test(key)
          && window[key] && typeof window[key].getState === 'function');
        if (candidates.length !== 1) throw new Error(`formal API candidates=${candidates.join(',')}`);
        return { api: candidates[0], state: window[candidates[0]].getState(),
          runtimeParams: window.__vepLabRuntime.params };
      });
      const names = scenario.names || declared;
      const rows = [];
      for (const name of names) {
        const key = readbackKey(number, name);
        const expected = scenario.params[name];
        const actual = after.state[key];
        const hasKey = Object.hasOwn(after.state, key);
        const pass = hasKey && closeEnough(actual, expected, capability.parameters[name]);
        const row = { name, readbackKey: key, expected, actual: hasKey ? actual : '<missing>',
          source: `${after.api}.getState()`, scenario: scenario.label,
          revision: configured.value.revision, status: pass ? 'pass' : 'fail' };
        rows.push(row);
        if (pass) {
          const isNonDefault = !closeEnough(expected, capability.parameters[name].default,
            capability.parameters[name]);
          // Keep the non-default observation as the report's canonical evidence
          // even when a later mode-only scenario sends this parameter's default.
          if (isNonDefault || !evidence[name]) evidence[name] = row;
          if (isNonDefault) nonDefaultEvidence.add(name);
        } else failures.push({ parameter: name, expected, actual, readbackKey: key,
          scenario: scenario.label, reason: hasKey ? 'value_mismatch' : 'readback_key_missing' });
      }
      scenarioReports.push({ label: scenario.label, status: rows.every((row) => row.status === 'pass') ? 'pass' : 'fail',
        requestId, revision: configured.value.revision, api: after.api, rows });
      console.log(`${number} ${scenario.label}: ${rows.filter((row) => row.status === 'pass').length}/${rows.length}`);
    }

    const readBack = declared.filter((name) => Object.hasOwn(evidence, name));
    const notNonDefault = readBack.filter((name) => !nonDefaultEvidence.has(name));
    const parametersVerified = readBack.filter((name) => nonDefaultEvidence.has(name));
    const missing = declared.filter((name) => !readBack.includes(name));
    if (missing.length) failures.push(...missing.filter((name) => !failures.some((item) => item.parameter === name))
      .map((name) => ({ parameter: name, reason: 'not_read_back_in_any_valid_scenario' })));
    if (notNonDefault.length) failures.push(...notNonDefault.map((name) => ({
      parameter: name, reason: 'only_default_value_was_read_back',
      default: capability.parameters[name].default,
    })));
    const pass = failures.length === 0 && parametersVerified.length === declared.length;
    const result = {
      number,
      directory,
      experimentId,
      targetId: 'default',
      status: pass ? 'pass' : 'fail',
      parameterCount: parametersVerified.length,
      declaredParameterCount: declared.length,
      parametersVerified,
      parameterNonDefaultVerified: parametersVerified,
      parameterReadback: Object.fromEntries(parametersVerified.map((name) => [name, {
        key: evidence[name].readbackKey,
        expected: evidence[name].expected,
        actual: evidence[name].actual,
        source: evidence[name].source,
        scenario: evidence[name].scenario,
        revision: evidence[name].revision,
        status: 'pass',
      }])),
      parameterScenarios: scenarioReports.map((item) => ({ label: item.label, status: item.status,
        requestId: item.requestId, revision: item.revision, api: item.api,
        rows: item.rows?.map(({ name, readbackKey, expected, actual, status }) =>
          ({ name, readbackKey, expected, actual, status })) })),
      parameterConfigureCount: configureCount,
      implementationFix: implementationFixes[number] || null,
      parameterFailures: failures,
      checks: pass ? ['declared_param_roundtrip', 'all_parameters_readback'] : [],
      readback: Object.fromEntries(parametersVerified.map((name) => [name, {
        ok: true, key: evidence[name].readbackKey, value: evidence[name].actual,
      }])),
    };
    output.results.push(result);
    console.log(`${pass ? 'PASS' : 'FAIL'} ${number} ${directory} parameters ${parametersVerified.length}/${declared.length}`);
    if (!pass) console.log(JSON.stringify(failures, null, 2));

    if (previous) {
      const index = previous.results.findIndex((item) => item.experimentId === experimentId
        || item.number === number || item.directory === directory);
      if (index < 0) throw new Error(`合并时找不到原结果：${experimentId}`);
      const old = previous.results[index];
      previous.results[index] = {
        ...old,
        // Preserve every pre-existing action/measurement/context field.
        ...Object.fromEntries(Object.entries(result).filter(([key]) => ![
          'number', 'directory', 'experimentId', 'targetId', 'checks', 'status',
        ].includes(key))),
        checks: [...new Set([...(old.checks || []), ...result.checks])],
        // The overall lab status remains based on the original full evidence;
        // parameter failure is visible in parameterStatus without erasing it.
        parameterStatus: result.status,
        parameterFailures: failures,
      };
    }
  }
  output.status = output.results.every((result) => result.status === 'pass') ? 'pass' : 'fail';
  if (previous) {
    const batchNumbers = new Set(dirs.map((directory) => Number(directory.slice(8, 10))));
    const batchResults = previous.results.filter((item) => batchNumbers.has(item.number));
    previous.parameterVerification = {
      verifiedAt: new Date().toISOString(),
      report: outputRelative,
      policy: output.policy,
      totalDeclared: batchResults.reduce((sum, result) => sum + (result.declaredParameterCount || 0), 0),
      totalVerified: batchResults.reduce((sum, result) => sum + (result.parameterCount || 0), 0),
      status: batchResults.every((item) => item.parameterStatus === 'pass') ? 'pass' : 'fail',
    };
  }
} catch (error) {
  output.status = 'fail';
  output.error = { message: error.message, stack: error.stack };
  console.error('FATAL', error);
  process.exitCode = 1;
} finally {
  output.finishedAt = new Date().toISOString();
  output.pageErrors = pageErrors;
  const destination = path.resolve(root, outputRelative);
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  if (previous && output.results.length === dirs.length) {
    const mergeDestination = path.resolve(root, mergeRelative);
    await writeFile(mergeDestination, `${JSON.stringify(previous, null, 2)}\n`, 'utf8');
    console.log('MERGED', mergeDestination);
  }
  console.log('REPORT', destination);
  await browser.close();
  if (output.status !== 'pass') process.exitCode = 1;
}
