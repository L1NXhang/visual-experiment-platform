// 构建 sources/ 下的各子站，并把单文件产物写入 experiments/ 对应目录
// 用法：node sources/build-experiments.mjs   或   npm run build:experiments
//
// 平台本身是零构建的静态站点；本脚本只负责把子站源码重新构建成单文件页面，
// 让 experiments/ 里的页面与源码保持同步。
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const isWin = process.platform === 'win32';

function run(args, cwd) {
  // Windows 下 npm 是 .cmd，必须经 cmd.exe 启动
  const r = isWin
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', `npm ${args.join(' ')}`], { cwd, stdio: 'inherit' })
    : spawnSync('npm', args, { cwd, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`命令失败：npm ${args.join(' ')}（cwd=${cwd}）`);
    process.exit(r.status ?? 1);
  }
}

const targets = [
  { source: 'holo-phys-lab', out: 'dist/index.html', to: 'experiments/physics/holo-phys-lab/index.html' },
  { source: 'chem-lab', out: 'dist/index.html', to: 'experiments/chemistry/micro/molecule-lab/index.html' },
  { source: 'chem-lab', out: 'dist/organic.html', to: 'experiments/chemistry/micro/organic-chemistry/index.html' },
  { source: 'astro-lab', out: 'dist/index.html', to: 'experiments/physics/solar-system/index.html' },
];

for (const source of new Set(targets.map((t) => t.source))) {
  const dir = join(here, source);
  console.log(`\n== ${source}`);
  if (!existsSync(join(dir, 'node_modules'))) {
    run(existsSync(join(dir, 'package-lock.json')) ? ['ci'] : ['install'], dir);
  }
  run(['run', 'build'], dir);
}

console.log('\n== 写入 experiments/');
for (const t of targets) {
  const from = join(here, t.source, t.out);
  const to = join(root, t.to);
  if (!existsSync(from)) {
    console.error(`缺少构建产物：sources/${t.source}/${t.out}`);
    process.exit(1);
  }
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to);
  console.log(`${t.to}  ←  sources/${t.source}/${t.out}  (${(statSync(to).size / 1024).toFixed(0)} KB)`);
}

console.log('\n完成。宏观实验台页面（experiments/chemistry/macro/*）是既有构建产物，本脚本不改动。');
