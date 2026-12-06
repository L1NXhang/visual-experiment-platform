// 验证元素数据库：电子总数 = Z，壳层分布正确
import { ELEMENTS } from '../src/elements.js';

let bad = 0;
const problems = [];

for (const e of ELEMENTS) {
  const total = e.config.reduce((s, [, , c]) => s + c, 0);
  if (total !== e.Z) {
    bad++;
    problems.push(`${e.sym}(Z=${e.Z}) 电子数 ${total} ≠ ${e.Z}  组态: ${e.configText}`);
  }
  const shellTotal = e.shells.reduce((s, [, c]) => s + c, 0);
  if (shellTotal !== e.Z) {
    bad++;
    problems.push(`${e.sym} 壳层电子数 ${shellTotal} ≠ ${e.Z}`);
  }
  // 亚层容量检查
  const cap = { 0: 2, 1: 6, 2: 10, 3: 14 };
  for (const [n, l, c] of e.config) {
    if (c > cap[l]) { bad++; problems.push(`${e.sym} ${n}${l} 有 ${c} 个电子，超过容量 ${cap[l]}`); }
    if (n <= l) { bad++; problems.push(`${e.sym} ${n}${l} 非法（n 必须 > l）`); }
  }
  // 壳层容量
  const shellCap = { 1: 2, 2: 8, 3: 18, 4: 32, 5: 32, 6: 18, 7: 8 };
  for (const [n, c] of e.shells) {
    const lim = n <= 4 ? 2 * n * n : (n === 5 ? 32 : n === 6 ? 32 : 8);
    if (c > lim) { bad++; problems.push(`${e.sym} 第${n}层 ${c} 个电子超过 ${lim}`); }
  }
}

console.log('元素总数:', ELEMENTS.length);
console.log('问题数:', bad);
problems.slice(0, 40).forEach((p) => console.log('  ✗', p));

// 抽查几个关键的
const check = [1, 2, 6, 7, 8, 11, 17, 20, 24, 26, 29, 46, 47, 79, 82, 92, 118];
console.log('\n抽查:');
for (const z of check) {
  const e = ELEMENTS[z - 1];
  console.log(`  ${String(z).padStart(3)} ${e.sym.padEnd(3)} ${e.configShort.padEnd(28)} 壳层[${e.shells.map(([n, c]) => c).join(',')}] 价电子${e.valenceElectrons} 族列${e.col} 行${e.row}`);
}

// 周期表坐标冲突检查
const seen = new Map();
let overlap = 0;
for (const e of ELEMENTS) {
  const k = `${e.row},${e.col}`;
  if (seen.has(k)) { overlap++; console.log(`  ✗ 位置冲突 ${k}: ${seen.get(k)} / ${e.sym}`); }
  seen.set(k, e.sym);
}
console.log('\n位置冲突:', overlap);
