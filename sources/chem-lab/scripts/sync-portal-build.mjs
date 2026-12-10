#!/usr/bin/env node
/**
 * 将 chem-lab 构建产物同步到两个 micro 门户。
 *
 * 不修改共享 inject-lab-theme.mjs：构建会抹掉注入块，因此本脚本从现有门户
 * HTML 原样保留 <!-- vep-lab-theme:start --> ... end 块，并修正单文件从
 * sources/chem-lab/dist 复制到 experiments/.../micro/<portal> 后的返回链接。
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const START = '<!-- vep-lab-theme:start -->';
const END = '<!-- vep-lab-theme:end -->';
const targets = [
  {
    from: 'sources/chem-lab/dist/index.html',
    to: 'experiments/chemistry/micro/molecule-lab/index.html',
  },
  {
    from: 'sources/chem-lab/dist/organic.html',
    to: 'experiments/chemistry/micro/organic-chemistry/index.html',
  },
];

for (const target of targets) {
  const from = path.join(root, target.from);
  const to = path.join(root, target.to);
  const [built, previous] = await Promise.all([
    readFile(from, 'utf8'),
    readFile(to, 'utf8'),
  ]);
  const match = previous.match(new RegExp(`${START}[\\s\\S]*?${END}`));
  if (!match) throw new Error(`现有门户缺少主题块，拒绝静默删除：${target.to}`);
  let html = built.replace('../../../index.html#/chemistry/micro', '../../../../index.html#/chemistry/micro');
  html = html.replace(new RegExp(`${START}[\\s\\S]*?${END}\\s*`), '');
  if (!/<\/head>/i.test(html)) throw new Error(`构建产物没有 </head>：${target.from}`);
  html = html.replace(/<\/head>/i, `${match[0]}\n</head>`);
  await writeFile(to, html, 'utf8');
  console.log(`已同步并保留主题：${target.to}`);
}
