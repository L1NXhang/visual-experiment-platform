// 在允许目录内构造最小实验树，调用共享 build-registry.mjs 的同一校验逻辑。
// 不写 assets/experiments.js，也不修改任何门户 manifest。
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const temporaryRoot = path.join(here, '..', '.registry-check');
await mkdir(path.join(temporaryRoot, 'experiments/chemistry/micro'), { recursive: true });
for (const portal of ['molecule-lab', 'organic-chemistry']) {
  await cp(
    path.join(root, 'experiments/chemistry/micro', portal),
    path.join(temporaryRoot, 'experiments/chemistry/micro', portal),
    { recursive: true },
  );
  const manifestPath = path.join(temporaryRoot, 'experiments/chemistry/micro', portal, 'experiment.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  delete manifest.art; // 最小校验树不复制全平台图片
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
}
let source = await readFile(path.join(root, 'scripts/build-registry.mjs'), 'utf8');
source = source.replace(
  'const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");',
  `const root = ${JSON.stringify(temporaryRoot.replaceAll('\\', '/'))};`,
);
source = source.replace(
  'const outputFile = path.join(root, "assets", "experiments.js");',
  `const outputFile = ${JSON.stringify(path.join(temporaryRoot, 'experiments.js'))};`,
);
const runner = path.join(here, '.registry-check.generated.mjs');
await writeFile(runner, source, 'utf8');
try {
  await import(`file://${runner.replaceAll('\\', '/')}?t=${Date.now()}`);
} finally {
  const { rm } = await import('node:fs/promises');
  await rm(temporaryRoot, { recursive: true, force: true });
  await rm(runner, { force: true });
}
