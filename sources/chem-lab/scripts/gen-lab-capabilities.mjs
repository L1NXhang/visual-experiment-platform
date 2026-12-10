#!/usr/bin/env node
/**
 * 从真实源码目录生成两个微观门户的能力清单。
 * 只写 experiments/chemistry/micro/{molecule-lab,organic-chemistry}/capabilities.v1.json。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildMoleculeCapability,
  buildOrganicCapability,
} from '../src/lab/capability-specs.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const check = process.argv.includes('--check');
const targets = [
  ['molecule-lab', buildMoleculeCapability()],
  ['organic-chemistry', buildOrganicCapability()],
];

for (const [portal, capability] of targets) {
  const file = path.join(root, 'experiments/chemistry/micro', portal, 'capabilities.v1.json');
  const text = `${JSON.stringify(capability, null, 2)}\n`;
  if (check) {
    const { readFile } = await import('node:fs/promises');
    let current = '';
    try { current = await readFile(file, 'utf8'); } catch { /* missing */ }
    if (current !== text) {
      console.error(`能力清单不是最新：${path.relative(root, file)}`);
      process.exitCode = 1;
    } else {
      console.log(`能力清单已同步：${portal}`);
    }
  } else {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text, 'utf8');
    console.log(`已写入 ${path.relative(root, file)}`);
  }
}
