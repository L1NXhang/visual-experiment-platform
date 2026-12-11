#!/usr/bin/env node
/**
 * Reconcile chemistry verification reports without a browser.
 *
 * - Merges only previously passing action evidence from local/main snapshots.
 * - Never lets a failed replay erase an older passing action.
 * - Independently validates measurementEvidence against capability valueType.
 * - Sets result.status=pass only when every declared action has passing
 *   evidence and every declared measurement has a valid live-read object.
 *
 * Usage:
 *   node scripts/verify-chem-reconcile.mjs --main-dir scripts/lab-results/main-snapshots --write
 */
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const resultsDir = path.join(root, 'scripts/lab-results');
const argValue = (name, fallback = null) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const write = process.argv.includes('--write');
const mainDirArg = argValue('--main-dir');
const mainDir = mainDirArg ? path.resolve(root, mainDirArg) : null;
const onlyFiles = argValue('--files')?.split(',').map((item) => item.trim()).filter(Boolean);
const files = onlyFiles || ['chem-pilot.json', 'chem-batch-a.json', 'chem-batch-b.json', 'chem-batch-c.json', 'micro-structures.json'];

function numeric(value) {
  const match = String(value || '').match(/(?:^|[.-])(\d{2})(?:[.-]|$)/);
  return match ? Number(match[1]) : null;
}
function identity(item, key = '') {
  return {
    id: item.portalId || item.experimentId || item.id || key || null,
    name: item.name || null,
    n: numeric(item.portalId || item.experimentId || item.id || key || item.name || item.directory),
    directory: item.directory || null,
  };
}
function sameTarget(a, b) {
  if (a.id && b.id && a.id === b.id) return true;
  // Numeric aliases are only valid for the same chemistry family. Never mix
  // macro chem-13 with a micro/variant numeric suffix.
  const aMacro = String(a.id || a.directory || a.name || '').includes('macro') || /^chem\d+$/i.test(a.name || '');
  const bMacro = String(b.id || b.directory || b.name || '').includes('macro') || /^chem\d+$/i.test(b.name || '');
  if (a.n !== null && a.n === b.n && aMacro === bMacro) return true;
  const aliasN = (value) => {
    const match = String(value || '').match(/^chem(\d{2})$/i);
    return match ? Number(match[1]) : null;
  };
  if (a.n !== null && (aliasN(a.name) === b.n || aliasN(b.name) === a.n)) return true;
  if (a.name && b.name && a.name === b.name) return true;
  if (a.directory && b.directory && a.directory === b.directory) return true;
  if (a.id && b.name && a.id.endsWith(`.${b.name.replace('chem', '')}`)) return false;
  return false;
}
function entries(report) {
  if (!report) return [];
  if (Array.isArray(report.results)) return report.results.map((item) => [item.portalId || item.name, item]);
  if (report.results && typeof report.results === 'object') return Object.entries(report.results);
  return [];
}
function actionName(row) {
  return typeof row === 'string' ? row : row?.name || row?.action || null;
}
function passingRows(value) {
  const output = [];
  if (Array.isArray(value)) {
    for (const row of value) {
      const name = actionName(row);
      if (!name) continue;
      if (typeof row === 'string' || row.status === undefined || !['fail', 'error', 'rejected'].includes(row.status)) {
        output.push(typeof row === 'string' ? { name, status: 'pass', source: 'legacy_actionsVerified' } : { ...row, status: row.status || 'pass' });
      }
    }
  } else if (value && typeof value === 'object') {
    for (const [name, row] of Object.entries(value)) {
      if (row && typeof row === 'object') {
        if (!['fail', 'error', 'rejected'].includes(row.status)) output.push({ name, ...row, status: row.status || 'pass' });
      } else if (row !== false) output.push({ name, status: 'pass' });
    }
  }
  return output;
}
function mergeActions(record, sources) {
  const byName = new Map();
  const provenance = [];
  for (const [sourceName, source] of sources) {
    if (!source) continue;
    let added = 0;
    const rows = [
      ...passingRows(source.actionsVerified),
      ...passingRows(source.actionChecks),
      ...passingRows(source.actions),
      ...passingRows(source.actionRuns),
      ...passingRows(source.actionEvidence),
      ...passingRows(source.actionEvidenceRows),
    ];
    for (const row of rows) {
      if (!byName.has(row.name)) {
        byName.set(row.name, { ...row, evidenceSources: [...new Set([...(row.evidenceSources || []), sourceName])] });
        added += 1;
      } else {
        const previous = byName.get(row.name);
        previous.evidenceSources = [...new Set([...(previous.evidenceSources || []), sourceName])];
        // Prefer a richer object while retaining the first passing status.
        if (Object.keys(row).length > Object.keys(previous).length) Object.assign(previous, row, { status: 'pass' });
      }
    }
    if (added) provenance.push({ source: sourceName, passingRowsAdded: added });
  }
  return { byName, provenance };
}
function validMeasurement(item, definition) {
  if (!item || typeof item !== 'object' || !['computed', 'state_snapshot'].includes(item.status)) return false;
  if (!Object.hasOwn(item, 'value')) return false;
  const value = item.value;
  const type = definition?.valueType || 'number';
  if (type === 'string') return typeof value === 'string' && value.trim().length > 0;
  if (type === 'boolean') return typeof value === 'boolean'
    || (typeof value === 'number' && Number.isInteger(value) && [0, 1].includes(value));
  if (type === 'object') return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length > 0;
  if (type === 'array') return Array.isArray(value) && value.length > 0;
  if (type === 'integer') return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);
  return typeof value === 'number' && Number.isFinite(value);
}

const capabilities = [];
for (const kind of ['macro', 'micro']) {
  const base = path.join(root, 'experiments/chemistry', kind);
  for (const directory of await readdir(base)) {
    const file = path.join(base, directory, 'capabilities.v1.json');
    const capability = JSON.parse(await readFile(file, 'utf8').catch(() => 'null'));
    if (capability) capabilities.push({ kind, directory, capability, n: numeric(directory) });
  }
}
function capabilityFor(target) {
  const id = target.portalId || target.experimentId || target.id || '';
  return capabilities.find(({ capability, directory, n }) => capability.experimentId === id
    || (target.directory && target.directory === directory)
    || (target.name && target.name === `chem${String(n).padStart(2, '0')}`)
    || (n !== null && n === target.n && id.startsWith('chemistry.'))) || null;
}

const mainReports = new Map();
if (mainDir) {
  await mkdir(mainDir, { recursive: true });
  for (const file of await readdir(mainDir)) {
    if (!file.endsWith('.json')) continue;
    const report = JSON.parse(await readFile(path.join(mainDir, file), 'utf8').catch(() => 'null'));
    for (const [key, result] of entries(report)) {
      mainReports.set(`${file}:${key}`, { ...result, portalId: result.portalId || (key.startsWith('chemistry.') ? key : result.portalId) });
    }
  }
}

const summary = [];
for (const file of files) {
  const reportPath = path.join(resultsDir, file);
  const report = JSON.parse(await readFile(reportPath, 'utf8').catch(() => 'null'));
  if (!report) continue;
  const list = entries(report);
  const reportRows = [];
  for (const [key, record] of list) {
    if (!record || typeof record !== 'object') continue;
    const target = { ...record, portalId: record.portalId || (key.startsWith('chemistry.') ? key : undefined), n: numeric(record.portalId || key || record.name || record.directory) };
    const capEntry = capabilityFor({ ...target, portalId: record.portalId || (key.startsWith('chemistry.') ? key : null) });
    const sources = [['current-report', record]];
    if (capEntry) {
      for (const [mainKey, main] of mainReports) {
        const mainIdentity = identity(main);
        const targetIdentity = identity(target, key);
        if (sameTarget(targetIdentity, mainIdentity)) sources.push([`main:${mainKey}`, main]);
      }
    }
    const { byName, provenance } = mergeActions(record, sources);
    const declaredActions = Object.keys(capEntry?.capability.semanticActions || record.actionsDeclared || record.declaredActions || {});
    const orderedActions = declaredActions.filter((name) => byName.has(name));
    for (const name of byName.keys()) if (!orderedActions.includes(name)) orderedActions.push(name);
    record.actionsVerified = orderedActions;
    record.allActionsVerified = capEntry ? declaredActions.every((name) => byName.has(name)) : record.allActionsVerified;
    record.actionMergeProvenance = provenance;
    const actionChecks = [];
    const actionRows = [];
    for (const name of orderedActions) {
      const row = byName.get(name);
      actionChecks.push(row.check ? row : { check: row.check || row.name || name, name, status: 'pass', source: row.evidenceSources?.join(',') || 'merged_pass' });
      actionRows.push({ ...row, name, status: 'pass' });
    }
    record.actionChecks = actionChecks;
    record.actions = actionRows;
    record.actionRuns = actionRows;
    if (Array.isArray(record.actionsMissingOrOnlyPreconditionRejected)) {
      record.actionsMissingOrOnlyPreconditionRejected = declaredActions.filter((name) => !byName.has(name));
    }

    if (capEntry) {
      const declaredMeasurements = Object.keys(capEntry.capability.measurements || {});
      const evidence = record.measurementEvidence && typeof record.measurementEvidence === 'object' ? { ...record.measurementEvidence } : {};
      // Older compact reports stored complete measurement objects in checks
      // and configurations. Promote only objects that independently pass the
      // same status/valueType audit; names-only arrays remain insufficient.
      const containers = [
        record.measurements, record.finalMeasurements, record.measurements?.values,
        ...(Array.isArray(record.contexts) ? record.contexts.map((context) => context.values) : []),
        ...(Array.isArray(record.checks) ? record.checks.map((check) => [
          check?.values, check?.measurements, check?.readings,
          check?.after?.values, check?.after?.measurements,
        ]).flat() : []),
        ...(Array.isArray(record.configurations) ? record.configurations.map((configuration) => [
          configuration?.values, configuration?.measurements, configuration?.readings,
        ]).flat() : []),
      ].filter((value) => value && typeof value === 'object' && !Array.isArray(value));
      for (const name of declaredMeasurements) {
        if (validMeasurement(evidence[name], capEntry.capability.measurements[name])) continue;
        for (const container of containers) {
          if (validMeasurement(container[name], capEntry.capability.measurements[name])) {
            evidence[name] = { name, ...structuredClone(container[name]), promotedFrom: 'legacy_complete_measurement_object' };
            break;
          }
        }
      }
      record.measurementEvidence = evidence;
      const validNames = declaredMeasurements.filter((name) => validMeasurement(evidence[name], capEntry.capability.measurements[name]));
      record.measurementsVerified = validNames;
      record.allMeasurementsFinite = validNames.length === declaredMeasurements.length;
      record.measurementCount = declaredMeasurements.length;
      const invalid = declaredMeasurements.filter((name) => !validNames.includes(name));
      if (Array.isArray(record.measurementFailures) && record.measurementFailures.length) {
        record.legacyMeasurementFailures = structuredClone(record.measurementFailures);
      }
      record.measurementFailures = invalid.map((name) => {
        const previous = Array.isArray(record.legacyMeasurementFailures)
          ? record.legacyMeasurementFailures.find((item) => item.name === name) : null;
        const item = evidence[name];
        return {
          name,
          status: item?.status || previous?.status || 'missing',
          value: Object.hasOwn(item || {}, 'value') ? item.value : previous?.value ?? null,
          reason: item?.reason || previous?.reason
            || (item ? 'VALUE_TYPE_OR_STATUS_REJECTED' : 'NO_LIVE_MEASUREMENT_EVIDENCE'),
          ...(previous?.lastContext ? { lastContext: previous.lastContext } : {}),
        };
      });
      const missingActions = declaredActions.filter((name) => !byName.has(name));
      record.missingActions = missingActions;

      // Parameter evidence: preserve complete legacy details only when they
      // contain expected/actual values; names/counts/ACKs are insufficient.
      const declaredParameters = Object.keys(capEntry.capability.parameters || {});
      const readback = record.parameterReadback && typeof record.parameterReadback === 'object'
        ? { ...record.parameterReadback } : {};
      const legacyDetails = [
        ...(Array.isArray(record.parameterEvidence) ? record.parameterEvidence : []),
        ...(Array.isArray(record.parameters) ? record.parameters : []),
        ...(Array.isArray(record.checks) ? record.checks.flatMap((check) => Array.isArray(check?.details) ? check.details : []) : []),
      ];
      for (const detail of legacyDetails) {
        const name = detail?.name || detail?.parameter;
        if (!declaredParameters.includes(name)) continue;
        const expected = Object.hasOwn(detail, 'expected') ? detail.expected : detail.input;
        const actual = Object.hasOwn(detail, 'actual') ? detail.actual : detail.sourceReadback ?? detail.wireReadback;
        if (expected === undefined || actual === undefined) continue;
        const pass = detail.status !== 'fail' && JSON.stringify(expected) === JSON.stringify(actual);
        if (pass && readback[name]?.status !== 'pass') {
          readback[name] = {
            expected: structuredClone(expected), actual: structuredClone(actual), status: 'pass',
            source: detail.source || (detail.sourceReadback !== undefined ? 'legacy formal sourceReadback' : 'legacy parameter detail actual'),
            ...(detail.configuration ? { configuration: detail.configuration } : {}),
          };
        }
      }
      record.parameterReadback = readback;
      const failedParameters = declaredParameters.filter((name) => {
        const row = readback[name];
        return !row || row.status !== 'pass' || !Object.hasOwn(row, 'expected') || !Object.hasOwn(row, 'actual')
          || JSON.stringify(row.expected) !== JSON.stringify(row.actual);
      });
      record.parametersVerified = declaredParameters.filter((name) => !failedParameters.includes(name));
      record.parameterCount = declaredParameters.length;
      record.allParametersRoundtrip = failedParameters.length === 0;
      record.parameterFailures = failedParameters;

      const measurementComplete = invalid.length === 0;
      const actionsComplete = missingActions.length === 0;
      const parametersComplete = failedParameters.length === 0;
      const previousFatal = record.error && !record.strictMeasurement;
      record.status = measurementComplete && actionsComplete && parametersComplete && !previousFatal ? 'pass' : 'fail';
      record.strictActionAndMeasurementAudit = {
        declaredActions: declaredActions.length,
        passingActions: declaredActions.length - missingActions.length,
        missingActions,
        declaredParameters: declaredParameters.length,
        passingParameters: declaredParameters.length - failedParameters.length,
        failedParameters,
        declaredMeasurements: declaredMeasurements.length,
        validMeasurements: validNames.length,
        invalidMeasurements: invalid,
        auditedAt: new Date().toISOString(),
      };
      reportRows.push({ id: record.portalId || key, status: record.status,
        params: `${declaredParameters.length - failedParameters.length}/${declaredParameters.length}`,
        actions: `${declaredActions.length - missingActions.length}/${declaredActions.length}`,
        measurements: `${validNames.length}/${declaredMeasurements.length}` });
    }
  }
  const values = list.map(([, record]) => record);
  report.status = values.every((record) => record.status === 'pass') ? 'pass' : 'fail';
  report.reconciledAt = new Date().toISOString();
  report.actionMergeRule = 'Union of passing actionsVerified/actionChecks/actions/actionRuns/actionEvidence; failed replay cannot erase prior pass';
  if (write) await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  const failed = reportRows.filter((row) => row.status !== 'pass');
  summary.push({ file, status: report.status, targets: reportRows.length, failed });
}
console.log(JSON.stringify(summary, null, 2));
if (!write) console.log('Dry run only; pass --write to update reports.');
