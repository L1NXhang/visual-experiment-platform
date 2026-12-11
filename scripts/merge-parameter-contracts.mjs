#!/usr/bin/env node
/**
 * Merge per-batch AC-2 contract reports without discarding earlier passes.
 * A later pass replaces a failed/error row; a later failure never erases a
 * previously passing row.  Output is deterministic by experiment/target.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resultDir = path.join(root, 'scripts/lab-results');
const output = process.argv[2] || 'parameter-contract-all.json';
const files = process.argv.slice(3);
const selected = (files.length ? files : fs.readdirSync(resultDir)
  .filter((name) => /^parameter-contract.*\.json$/.test(name))
  .filter((name) => name !== path.basename(output)))
  .map((name) => path.isAbsolute(name) ? path.relative(resultDir, name) : name);

const key = (row) => `${row.experimentId}:${row.targetId || 'default'}`;
const rows = new Map();
const sources = [];
for (const name of selected.sort()) {
  const file = path.isAbsolute(name) ? name : path.join(resultDir, name);
  if (!fs.existsSync(file)) throw new Error(`missing report: ${name}`);
  const report = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(report.results)) continue;
  sources.push({ file: path.relative(root, file), status: report.status || null });
  for (const row of report.results) {
    if (!row?.experimentId) continue;
    const id = key(row);
    const old = rows.get(id);
    const quality = (item) => (item?.status === 'pass' ? 1_000_000 : 0)
      + (item?.negativeComplete === true ? 100_000 : 0)
      + Object.values(item?.parameters || {}).filter((p) => p?.status === 'pass'
        && p.expected !== undefined && p.actual !== undefined && p.readback
        && p.candidates?.[p.evidenceCandidate]?.runId).length * 1000
      + Object.values(item?.parameters || {}).filter((p) => p?.status === 'pass'
        && p.nonDefault === true && p.readback).length * 100
      + Object.values(item?.negative || {}).filter((n) => n?.status === 'pass'
        && n.beforeRevision === n.afterRevision && n.error?.code).length;
    if (!old || quality(row) > quality(old)
        || (quality(row) === quality(old) && String(row.finishedAt) > String(old.finishedAt))) {
      rows.set(id, row);
    }
  }
}
const results = [...rows.values()].sort((a, b) => key(a).localeCompare(key(b), 'en'));
const summary = {
  targets: results.length,
  passed: results.filter((row) => row.status === 'pass').length,
  failed: results.filter((row) => row.status !== 'pass').length,
  scalarParameters: results.reduce((n, row) => n + Object.values(row.parameters || {})
    .filter((p) => p.status === 'pass').length, 0),
  structuredDeferred: results.reduce((n, row) => n + Object.values(row.parameters || {})
    .filter((p) => p.status === 'not_executed_here').length, 0),
  negativeTargets: results.filter((row) => row.negativeComplete === true).length,
};
const merged = {
  schemaVersion: 2,
  kind: 'parameter_contract_merged',
  generatedAt: new Date().toISOString(),
  rule: 'non-default configure + run formal state; invalid configure rejected without revision change; previous pass retained',
  summary,
  sources,
  results,
};
const outputFile = path.isAbsolute(output) ? output : path.join(resultDir, output);
fs.writeFileSync(outputFile, JSON.stringify(merged, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
if (summary.failed || summary.structuredDeferred) {
  for (const row of results.filter((x) => x.status !== 'pass'
      || Object.values(x.parameters || {}).some((p) => p.status === 'not_executed_here'))) {
    const pending = Object.entries(row.parameters || {})
      .filter(([, p]) => p.status !== 'pass').map(([name, p]) => `${name}:${p.status}`);
    console.log(`PENDING ${key(row)} ${row.status} ${pending.join(',')}`);
  }
}
