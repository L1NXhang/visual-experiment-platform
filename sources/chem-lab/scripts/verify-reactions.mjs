// 验证反应库：物质引用完整性、方程式配平、类型分布
import { REACTIONS, SUBSTANCES, REACTION_TYPES, stats, elementsOf } from '../src/reactions.js';
import { BY_SYM } from '../src/elements.js';

let fail = 0;
const bad = (m) => { fail++; console.log('  ✗', m); };

console.log('=== 反应库统计 ===');
const st = stats();
console.log('反应数:', st.reactions, ' 涉及物质:', st.substances);
for (const [k, v] of Object.entries(st.byType)) {
  console.log(`  ${REACTION_TYPES[k]?.name || k}: ${v}`);
  if (!REACTION_TYPES[k]) bad(`未定义的反应类型 ${k}`);
}

/* ---------- 物质引用完整性 ---------- */
console.log('\n=== 物质引用检查 ===');
const missing = new Set();
for (const r of REACTIONS) {
  for (const x of r.react) if (!SUBSTANCES[x]) missing.add(`${r.id}.react: ${x}`);
  for (const x of r.prod) if (!SUBSTANCES[x]) missing.add(`${r.id}.prod: ${x}`);
}
if (missing.size) [...missing].forEach((m) => bad('未定义物质 ' + m));
else console.log('  全部反应物/产物均已定义 ✓');

/* ---------- 元素守恒（从化学式解析原子数） ---------- */
function parseFormula(f) {
  // 去下标数字转普通数字
  const sub = '₀₁₂₃₄₅₆₇₈₉';
  const sup = '⁰¹²³⁴⁵⁶⁷⁸⁹';
  let s = f;
  for (let i = 0; i < 10; i++) {
    s = s.split(sub[i]).join(String(i));
    s = s.split(sup[i]).join(String(i));
  }
  // 去掉电荷标记、状态、括号外的分隔符
  s = s.replace(/[·]/g, '').replace(/\(g\)|\(s\)|\(l\)|\(aq\)/g, '');
  const count = {};
  // 处理括号
  const stack = [count];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '(') { const nc = {}; stack.push(nc); i++; }
    else if (c === ')') {
      i++;
      let num = '';
      while (i < s.length && /\d/.test(s[i])) num += s[i++];
      const top = stack.pop();
      const n = num ? +num : 1;
      const dst = stack[stack.length - 1];
      for (const [k, v] of Object.entries(top)) dst[k] = (dst[k] || 0) + v * n;
    } else if (/[A-Z]/.test(c)) {
      let sym = c; i++;
      while (i < s.length && /[a-z]/.test(s[i])) sym += s[i++];
      let num = '';
      while (i < s.length && /\d/.test(s[i])) num += s[i++];
      const dst = stack[stack.length - 1];
      dst[sym] = (dst[sym] || 0) + (num ? +num : 1);
    } else if (c === '/') {
      i++; // 「I₂/KI」这类溶液：斜杠只是分隔符，两边都要解析
    } else i++;
  }
  return count;
}

console.log('\n=== 方程式配平检查（原子守恒）===');
// 方程式里的系数要手工给，所以这里只检查「反应物元素 ⊇ 产物元素」
// 以及元素种类一致（不检查个数，因为没写系数）
let unbalanced = 0;
for (const r of REACTIONS) {
  const lhs = {}, rhs = {};
  for (const x of r.react) {
    const f = parseFormula(SUBSTANCES[x].formula);
    for (const [k, v] of Object.entries(f)) lhs[k] = (lhs[k] || 0) + v;
  }
  for (const x of r.prod) {
    const f = parseFormula(SUBSTANCES[x].formula);
    for (const [k, v] of Object.entries(f)) rhs[k] = (rhs[k] || 0) + v;
  }
  const lk = Object.keys(lhs).sort().join(',');
  const rk = Object.keys(rhs).sort().join(',');
  if (lk !== rk) {
    unbalanced++;
    bad(`${r.id} 元素种类不守恒\n      反应物[${lk}] vs 产物[${rk}]`);
  }
}
if (!unbalanced) console.log('  所有反应元素种类守恒 ✓');

/* ---------- 必填字段 ---------- */
console.log('\n=== 字段完整性 ===');
let fieldBad = 0;
for (const r of REACTIONS) {
  for (const f of ['id', 'type', 'eq', 'plain', 'react', 'prod', 'cond', 'phen', 'micro', 'note']) {
    if (r[f] === undefined || r[f] === null || r[f] === '') { fieldBad++; bad(`${r.id} 缺字段 ${f}`); }
  }
  if (!Array.isArray(r.react) || !r.react.length) { fieldBad++; bad(`${r.id} react 为空`); }
  if (!Array.isArray(r.prod) || !r.prod.length) { fieldBad++; bad(`${r.id} prod 为空`); }
  if (!Array.isArray(r.micro) || r.micro.length < 3) { fieldBad++; bad(`${r.id} micro 步骤不足 3 条`); }
  if (!r.cond || !Array.isArray(r.cond.temp)) { fieldBad++; bad(`${r.id} cond.temp 缺失`); }
}
if (!fieldBad) console.log('  字段完整 ✓');

/* ---------- id 唯一 ---------- */
const ids = new Set();
let dup = 0;
for (const r of REACTIONS) { if (ids.has(r.id)) { dup++; bad('重复 id ' + r.id); } ids.add(r.id); }
console.log('\nid 唯一:', dup === 0 ? '✓' : `✗ ${dup} 个重复`);

/* ---------- 元素覆盖：网络图用 ---------- */
console.log('\n=== 涉及元素 ===');
const els = new Set();
for (const r of REACTIONS) {
  for (const x of [...r.react, ...r.prod]) elementsOf(x).forEach((e) => els.add(e));
}
const known = [...els].filter((e) => BY_SYM[e]);
const unknown = [...els].filter((e) => !BY_SYM[e]);
console.log('  涉及元素', els.size, '个:', [...els].sort().join(' '));
if (unknown.length) bad('元素表里没有: ' + unknown.join(' '));
else console.log('  全部可在周期表中找到 ✓');

console.log('\n失败项:', fail);
process.exit(fail ? 1 : 0);
