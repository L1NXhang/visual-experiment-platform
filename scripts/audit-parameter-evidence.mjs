#!/usr/bin/env node
/**
 * Read-only AC-2 audit using the merged parameter-contract report.
 * Exit 1 when any declared parameter lacks legal state proof or structured
 * negative proof. Fixed conditions are reported separately and never forced
 * to invent a non-default value.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = path.join(root, 'scripts/lab-results/parameter-contract-all.json');
const report = JSON.parse(fs.readFileSync(reportPath, 'utf8').replace(/^\uFEFF/, ''));
const registryText = fs.readFileSync(path.join(root, 'assets/experiments.js'), 'utf8');
const registry = JSON.parse(registryText.slice(registryText.indexOf('=') + 1).trim().replace(/;$/, ''));
const rows = new Map(report.results.map((row) => [`${row.experimentId}:${row.targetId || 'default'}`, row]));
const gaps = [];
const summary = { targets: 0, parameters: 0, nonDefaultState: 0, fixedState: 0, negativeParameters: 0, missing: 0 };
for (const item of registry) {
  for (const ref of item.capabilities?.length ? item.capabilities : [item.capability].filter(Boolean)) {
    const targetId = ref.variantId || 'default';
    const capability = JSON.parse(fs.readFileSync(path.join(root, ref.capabilityPath), 'utf8'));
    const row = rows.get(`${item.id}:${targetId}`);
    summary.targets += 1;
    const missing = [];
    for (const [name, definition] of Object.entries(capability.parameters || {})) {
      summary.parameters += 1;
      const proof = row?.parameters?.[name];
      const fixed = definition.fixedCondition === true
        || (definition.fixedByDefault === true && definition.enum?.length === 1);
      const expectedNonDefault = proof?.nonDefault === true
        || (proof?.expected !== undefined && JSON.stringify(proof.expected) !== JSON.stringify(definition.default));
      const candidate = Number.isInteger(proof?.evidenceCandidate)
        ? proof?.candidates?.[proof.evidenceCandidate] : null;
      const stateOk = proof?.status === 'pass' && proof.expected !== undefined && proof.actual !== undefined
        && JSON.stringify(proof.expected) === JSON.stringify(proof.actual)
        && (fixed ? true : expectedNonDefault)
        && (proof.readback !== 'mappedSourceState' || proof.sourceActual !== undefined)
        && candidate?.pass === true && candidate.run === 'pass' && candidate.runId
        && Number.isInteger(candidate.revision) && candidate.revision === candidate.configuredRevision
        && JSON.stringify(candidate.expected) === JSON.stringify(proof.expected)
        && JSON.stringify(candidate.actual ?? null) === JSON.stringify(proof.actual)
        && JSON.stringify(candidate.sourceActual ?? null) === JSON.stringify(proof.sourceActual ?? null);
      if (stateOk) {
        if (fixed) summary.fixedState += 1;
        else summary.nonDefaultState += 1;
      } else missing.push(`${name}:state`);
      const negative = row?.negative?.[name];
      const negativeOk = negative?.status === 'pass' && negative.accepted !== true
        && negative.beforeRevision === negative.afterRevision && Boolean(negative.error?.code);
      if (negativeOk) summary.negativeParameters += 1;
      else missing.push(`${name}:negative`);
      if (!stateOk || !negativeOk) summary.missing += 1;
    }
    if (Object.keys(capability.parameters || {}).length === 0) {
      const negative = row?.negative?.__unknownParameter__;
      if (negative?.status !== 'pass' || negative.beforeRevision !== negative.afterRevision) {
        missing.push('__unknownParameter__:negative');
        summary.missing += 1;
      }
    }
    if (missing.length) gaps.push({ id: item.id, targetId, missing });
  }
}
const output = { generatedAt: new Date().toISOString(), source: path.relative(root, reportPath), summary, gaps };
if (process.argv.includes('--write')) {
  fs.writeFileSync(path.join(root, 'scripts/lab-results/parameter-evidence-audit.json'), JSON.stringify(output, null, 2) + '\n');
}
console.log(JSON.stringify({ summary, gaps }, null, 2));
if (gaps.length) process.exitCode = 1;
