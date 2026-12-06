// 验证分子几何：键索引有效、反应原子数守恒
import { REACTIONS, SUBSTANCES, elementsOf } from '../src/reactions.js';
import { MOLECULES } from '../src/molecules.js';
import { BY_SYM } from '../src/elements.js';
import { geomOf } from '../src/reactView.js';

let fail = 0;
const bad = (m) => { fail++; console.log('  ✗', m); };

console.log('=== 分子几何覆盖 ===');
const ids = new Set();
for (const r of REACTIONS) { r.react.forEach((x) => ids.add(x)); r.prod.forEach((x) => ids.add(x)); }

const noGeom = [];
for (const id of ids) {
  const g = geomOf(id);
  if (!g) { noGeom.push(id); continue; }
  // 键索引有效性
  g.bonds.forEach((b, bi) => {
    if (b[0] >= g.atoms.length || b[1] >= g.atoms.length) bad(`${id} 键#${bi} 索引越界 (${b[0]},${b[1]}) / ${g.atoms.length} 原子`);
    if (b[0] === b[1]) bad(`${id} 键#${bi} 自环`);
    if (![1, 2, 3].includes(b[2])) bad(`${id} 键#${bi} 键级非法 ${b[2]}`);
  });
  // 元素符号存在
  g.atoms.forEach((a, ai) => {
    if (!BY_SYM[a[0]]) bad(`${id} 原子#${ai} 未知元素 ${a[0]}`);
  });
  // 与化学式元素一致
  const gEls = [...new Set(g.atoms.map((a) => a[0]))].sort().join(',');
  const fEls = [...new Set(elementsOf(id))].sort().join(',');
  if (gEls !== fEls) bad(`${id} 几何元素[${gEls}] ≠ 化学式元素[${fEls}]`);
}
if (noGeom.length) console.log('  无几何（按单原子兜底）:', noGeom.join(' '));
else console.log('  全部物质有几何 ✓');

console.log('\n=== 反应原子数守恒（按化学计量系数）===');
const countAtoms = (list, coefs) => {
  let n = 0;
  const byEl = {};
  for (const id of list) {
    const g = geomOf(id);
    if (!g) continue;
    const k = coefs[id] || 1;
    n += g.atoms.length * k;
    for (const a of g.atoms) byEl[a[0]] = (byEl[a[0]] || 0) + k;
  }
  return { n, byEl };
};

let unbal = 0, missingCoef = 0;
for (const r of REACTIONS) {
  if (!r.coef) { missingCoef++; console.log(`  ✗ ${r.id} 缺少 coef`); continue; }
  const A = countAtoms(r.react, r.coef.react);
  const B = countAtoms(r.prod, r.coef.prod);
  if (A.n !== B.n) {
    unbal++;
    console.log(`  ✗ ${r.id}  原子数不守恒 ${A.n} vs ${B.n}   ${r.plain}`);
  }
}
console.log(`  原子数不守恒: ${unbal}   缺系数: ${missingCoef}`);

// 元素级守恒（更严格）
console.log('\n=== 反应元素级守恒 ===');
let elUnbal = 0;
for (const r of REACTIONS) {
  if (!r.coef) continue;
  const A = countAtoms(r.react, r.coef.react).byEl;
  const B = countAtoms(r.prod, r.coef.prod).byEl;
  const ka = Object.keys(A).sort().join(','), kb = Object.keys(B).sort().join(',');
  if (ka !== kb) { elUnbal++; bad(`${r.id} 元素种类不匹配 [${ka}] vs [${kb}]   ${r.plain}`); continue; }
  for (const k of Object.keys(A)) {
    if (A[k] !== B[k]) { elUnbal++; bad(`${r.id} 元素 ${k} 不守恒: ${A[k]} vs ${B[k]}   ${r.plain}`); break; }
  }
}
if (!elUnbal) console.log('  全部反应元素级守恒 ✓');

/* ---------- 化学式原子数 vs 几何原子数 ----------
 * 比上面的「元素种类一致」严格得多：Cu(NO₃)₂ 的几何如果放成 2 个 Cu + 1 个硝酸根，
 * 元素种类照样对，但原子数是错的。这一条曾经查出 7 处错误（硝酸盐/硫氰酸盐工厂
 * 把「阴离子个数」参数当成了「阳离子个数」、MgOH2 错写成 CaOH2 等）。
 */
console.log('\n=== 化学式原子数 vs 几何原子数 ===');
const SUB = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9' };
function parseFormula(f) {
  const s = f.replace(/[₀-₉]/g, (c) => SUB[c]);
  const stack = [{}];
  let i = 0;
  const add = (el, n) => { const t = stack[stack.length - 1]; t[el] = (t[el] || 0) + n; };
  while (i < s.length) {
    const c = s[i];
    if (c === '(') { stack.push({}); i++; }
    else if (c === ')') {
      i++;
      let num = '';
      while (i < s.length && /\d/.test(s[i])) num += s[i++];
      const k = num ? +num : 1;
      const top = stack.pop();
      const dst = stack[stack.length - 1];
      for (const e in top) dst[e] = (dst[e] || 0) + top[e] * k;
    } else if (/[A-Z]/.test(c)) {
      let el = c; i++;
      while (i < s.length && /[a-z]/.test(s[i])) el += s[i++];
      let num = '';
      while (i < s.length && /\d/.test(s[i])) num += s[i++];
      add(el, num ? +num : 1);
    } else i++;
  }
  return stack[0];
}

let atomMismatch = 0, checked = 0;
for (const id of Object.keys(MOLECULES)) {
  const s = SUBSTANCES[id];
  if (!s) continue;                     // 几何库里有、物质表里没有的（历史遗留），跳过
  checked++;
  const want = parseFormula(s.formula);
  const got = {};
  for (const a of MOLECULES[id].atoms) got[a[0]] = (got[a[0]] || 0) + 1;
  const wa = Object.keys(want).sort(), ga = Object.keys(got).sort();
  if (!(wa.join() === ga.join() && wa.every((k) => want[k] === got[k]))) {
    atomMismatch++;
    bad(`${id.padEnd(10)} ${s.formula.padEnd(12)} 化学式 ${JSON.stringify(want)} ≠ 几何 ${JSON.stringify(got)}`);
  }
}
console.log(`  已检查 ${checked} 个物质，原子组成不符 ${atomMismatch} 个`);

console.log('\n失败项:', fail);
process.exit(fail ? 1 : 0);
