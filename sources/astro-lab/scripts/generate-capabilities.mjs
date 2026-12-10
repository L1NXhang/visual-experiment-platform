#!/usr/bin/env node
// Generate experiments/physics/solar-system/capabilities.M1.json ... M9.json
// from the same definitions used by the browser adapter.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAPABILITIES, MODEL_IDS } from '../src/lab/capability-specs.js';

const here = dirname(fileURLToPath(import.meta.url));
const outputDirectory = resolve(here, '../../../experiments/physics/solar-system');
const checkOnly = process.argv.includes('--check');

await mkdir(outputDirectory, { recursive: true });
let changed = 0;
for (const id of MODEL_IDS) {
  const file = resolve(outputDirectory, `capabilities.${id}.json`);
  const text = `${JSON.stringify(CAPABILITIES[id], null, 2)}\n`;
  if (checkOnly) {
    let current = null;
    try { current = await readFile(file, 'utf8'); } catch { /* missing */ }
    if (current !== text) {
      console.error(`能力文件不是最新：${file}`);
      changed += 1;
    }
  } else {
    await writeFile(file, text, 'utf8');
    console.log(`wrote capabilities.${id}.json`);
  }
}
if (checkOnly && changed) process.exit(1);
if (checkOnly) console.log(`capability specs up to date: ${MODEL_IDS.join(', ')}`);
