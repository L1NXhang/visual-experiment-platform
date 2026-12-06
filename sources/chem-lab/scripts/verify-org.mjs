/**
 * verify-org.mjs — 有机化学模式数据层验证
 *
 * 与现有 verify-reactions / verify-geom 的关系：
 *   有机数据放在独立文件里（不合并进主库），所以有独立的验证脚本，
 *   主库的基线（332 反应 / 239 物质 / audit 数值）不受影响。
 *
 * 检查项：
 *   1. 分子几何：键索引、元素符号、化学式原子数 == 几何原子数、非成键重叠、stub 合法性
 *   2. 物质表：有机分子 id 必须都在 ORG_SUBSTANCES 里，化学式与 META 一致
 *   3. 反应引用完整性：反应物/产物 id 都能在（主库 ∪ 有机库）物质表里找到
 *   4. 方程式配平：按化学式解析的原子数守恒（逐元素）
 *   5. 原子守恒与几何一致：按几何原子数再算一遍，两种口径必须一致
 *   6. 字段完整性 + 反应类型已定义 + id 唯一且带 org- 前缀
 *   7. 反应类型表：新增类型的线型/颜色不与现有 10 种冲突
 *   8. 条件系统：温度区间可满足（与 audit-cond 同一条规则）
 *   9. 聚合物：重复单元恰好 2 个 stub，polymer 反应的产物必须是重复单元
 *  10. 机理可推导：每条反应都能算出原子映射与断键/成键事件
 */
import { ORG_MOLECULES, ORG_MOLECULE_META, isRepeatUnit, orgGeomOf } from '../src/molecules-org.js';
import { ORG_SUBSTANCES, ORG_REACTION_TYPES, ORG_REACTIONS } from '../src/reactions-org.js';
import { ORG_ALL_SUBSTANCES, ORG_ALL_TYPES, mechanismOf, mechSummary } from '../src/organicMech.js';
import { checkMol, formulaAtoms } from '../src/orgbuild.js';
import { REACTION_TYPES } from '../src/reactions.js';

let fail = 0;
const bad = (m) => { fail++; console.log('  ✗', m); };
const info = (m) => console.log('  ·', m);

/* ---------------------------------------------------------------- 1 几何 */
console.log('=== 1. 分子几何 ===');
let geomBad = 0;
const ids = Object.keys(ORG_MOLECULES);
for (const id of ids) {
  const meta = ORG_MOLECULE_META[id];
  if (!meta) { geomBad++; bad(`${id} 没有 META 条目`); continue; }
  if (!meta.formula) { geomBad++; bad(`${id} META 缺 formula`); continue; }
  const issues = checkMol(id, ORG_MOLECULES[id], meta);
  for (const s of issues) { geomBad++; bad(s); }
}
console.log(`  有机分子 ${ids.length} 个，几何问题 ${geomBad} 个`);
const repeatIds = ids.filter((id) => isRepeatUnit(id));
console.log(`  其中聚合物重复单元 ${repeatIds.length} 个：${repeatIds.join(' ')}`);
for (const id of repeatIds) {
  const n = ORG_MOLECULES[id].stubs.length;
  if (n !== 2) bad(`${id} 重复单元应恰好 2 个 stub，实际 ${n}`);
  if (!ORG_MOLECULE_META[id].polymer) bad(`${id} 是重复单元但 META 缺 polymer 字段`);
}

/* ---------------------------------------------------------------- 2 物质表 */
console.log('\n=== 2. 物质表 ===');
let subBad = 0;
for (const id of ids) {
  const s = ORG_SUBSTANCES[id];
  if (!s) { subBad++; bad(`${id} 有几何但 ORG_SUBSTANCES 里没有物质条目`); continue; }
  const a = formulaAtoms(s.formula), b = formulaAtoms(ORG_MOLECULE_META[id].formula);
  const ka = Object.keys(a).sort().join(), kb = Object.keys(b).sort().join();
  if (ka !== kb || !Object.keys(a).every((k) => a[k] === b[k])) {
    subBad++; bad(`${id} 物质表化学式 ${s.formula} 与 META ${ORG_MOLECULE_META[id].formula} 不一致`);
  }
  if (!['gas', 'liquid', 'solid', 'aq'].includes(s.state)) { subBad++; bad(`${id} 物态非法 ${s.state}`); }
  if (!s.name || !s.color) { subBad++; bad(`${id} 物质表缺 name / color`); }
}
console.log(`  有机物质 ${Object.keys(ORG_SUBSTANCES).length} 个，问题 ${subBad} 个`);

// 反向检查：有物质条目但没有几何 → 视图里点开会是空的
const noGeom = Object.keys(ORG_SUBSTANCES).filter((id) => !ORG_MOLECULES[id]);
if (noGeom.length) { subBad++; bad(`以下有机物质没有几何数据：${noGeom.join(' ')}`); }
else console.log('  每个有机物质都有几何数据 ✓');

/* ---------------------------------------------------------------- 3 引用完整性 */
console.log('\n=== 3. 反应引用完整性 ===');
const missing = new Set();
for (const r of ORG_REACTIONS) {
  for (const x of r.react || []) if (!ORG_ALL_SUBSTANCES[x]) missing.add(`${r.id}.react: ${x}`);
  for (const x of r.prod || []) if (!ORG_ALL_SUBSTANCES[x]) missing.add(`${r.id}.prod: ${x}`);
}
if (missing.size) [...missing].forEach((m) => bad('未定义物质 ' + m));
else console.log('  全部反应物/产物均已定义 ✓');

/* ---------------------------------------------------------------- 4/5 配平 */
console.log('\n=== 4. 方程式配平（按化学式）===');
let unbal = 0;
for (const r of ORG_REACTIONS) {
  const acc = { react: {}, prod: {} };
  for (const side of ['react', 'prod']) {
    for (const id of r[side] || []) {
      const s = ORG_ALL_SUBSTANCES[id];
      if (!s) continue;
      const k = (r.coef && r.coef[side] && r.coef[side][id]) || 1;
      const f = formulaAtoms(s.formula);
      for (const el in f) acc[side][el] = (acc[side][el] || 0) + f[el] * k;
    }
  }
  const els = [...new Set([...Object.keys(acc.react), ...Object.keys(acc.prod)])].sort();
  const diff = els.filter((e) => (acc.react[e] || 0) !== (acc.prod[e] || 0));
  if (diff.length) {
    unbal++;
    bad(`${r.id} 不守恒：${diff.map((e) => `${e} ${acc.react[e] || 0}→${acc.prod[e] || 0}`).join('，')}   ${r.plain}`);
  }
}
if (!unbal) console.log('  全部反应逐元素守恒 ✓');

console.log('\n=== 5. 原子守恒（按几何原子数，与化学式口径交叉验证）===');
let geomUnbal = 0;
for (const r of ORG_REACTIONS) {
  const acc = { react: {}, prod: {} };
  for (const side of ['react', 'prod']) {
    for (const id of r[side] || []) {
      const g = orgGeomOf(id);      // 有机库 → 主库 → 单原子兜底，无机反应物也计入
      if (!g) continue;
      const k = (r.coef && r.coef[side] && r.coef[side][id]) || 1;
      for (const a of g.atoms) acc[side][a[0]] = (acc[side][a[0]] || 0) + k;
    }
  }
  const els = [...new Set([...Object.keys(acc.react), ...Object.keys(acc.prod)])].sort();
  const diff = els.filter((e) => (acc.react[e] || 0) !== (acc.prod[e] || 0));
  if (diff.length) {
    geomUnbal++;
    bad(`${r.id} 几何口径不守恒：${diff.map((e) => `${e} ${acc.react[e] || 0}→${acc.prod[e] || 0}`).join('，')}`);
  }
}
if (!geomUnbal) console.log('  有机侧几何原子数与化学式口径一致 ✓');

/* ---------------------------------------------------------------- 6 字段 */
console.log('\n=== 6. 字段完整性与 id ===');
let fieldBad = 0;
const seen = new Set();
for (const r of ORG_REACTIONS) {
  for (const f of ['id', 'type', 'eq', 'plain', 'react', 'prod', 'cond', 'phen', 'micro', 'note', 'src', 'mechNote', 'coef']) {
    if (r[f] === undefined || r[f] === null || r[f] === '') { fieldBad++; bad(`${r.id} 缺字段 ${f}`); }
  }
  if (!Array.isArray(r.react) || !r.react.length) { fieldBad++; bad(`${r.id} react 为空`); }
  if (!Array.isArray(r.prod) || !r.prod.length) { fieldBad++; bad(`${r.id} prod 为空`); }
  if (!Array.isArray(r.micro) || r.micro.length < 3) { fieldBad++; bad(`${r.id} micro 步骤不足 3 条`); }
  if (!r.cond || !Array.isArray(r.cond.temp)) { fieldBad++; bad(`${r.id} cond.temp 缺失`); }
  if (!ORG_ALL_TYPES[r.type]) { fieldBad++; bad(`${r.id} 未定义的反应类型 ${r.type}`); }
  if (!String(r.id).startsWith('org-')) { fieldBad++; bad(`${r.id} id 必须以 org- 开头`); }
  if (seen.has(r.id)) { fieldBad++; bad('重复 id ' + r.id); }
  seen.add(r.id);
}
if (!fieldBad) console.log(`  ${ORG_REACTIONS.length} 条反应字段完整、id 唯一 ✓`);

/* ---------------------------------------------------------------- 7 类型表 */
console.log('\n=== 7. 反应类型表 ===');
const baseDash = new Set(Object.values(REACTION_TYPES).map((t) => String(t.dash)));
const baseColor = new Set(Object.values(REACTION_TYPES).map((t) => String(t.color).toLowerCase()));
const newDash = new Map(), newColor = new Map();
let typeBad = 0;
for (const [k, t] of Object.entries(ORG_REACTION_TYPES)) {
  if (REACTION_TYPES[k]) { typeBad++; bad(`新增类型 ${k} 与现有类型重名`); }
  if (!t.name || !t.desc || !t.color || t.width == null) { typeBad++; bad(`类型 ${k} 字段不全`); }
  const d = String(t.dash), c = String(t.color).toLowerCase();
  if (baseDash.has(d)) { typeBad++; bad(`类型 ${k} 的线型 ${d} 与现有 10 种冲突`); }
  if (baseColor.has(c)) { typeBad++; bad(`类型 ${k} 的颜色 ${c} 与现有 10 种冲突`); }
  if (newDash.has(d)) { typeBad++; bad(`类型 ${k} 与 ${newDash.get(d)} 线型相同`); }
  if (newColor.has(c)) { typeBad++; bad(`类型 ${k} 与 ${newColor.get(c)} 颜色相同`); }
  newDash.set(d, k); newColor.set(c, k);
}
if (!typeBad) console.log(`  新增 ${Object.keys(ORG_REACTION_TYPES).length} 种类型，线型与颜色均不冲突 ✓`);

/* ---------------------------------------------------------------- 8 条件 */
console.log('\n=== 8. 条件系统 ===');
let condBad = 0;
for (const r of ORG_REACTIONS) {
  const t = r.cond && r.cond.temp;
  if (!Array.isArray(t) || t.length !== 2) { condBad++; bad(`${r.id} cond.temp 格式错`); continue; }
  const [lo, hi] = t;
  if (hi < lo) { condBad++; bad(`${r.id} 温度区间上下限颠倒`); continue; }
  const bothMul5 = lo % 5 === 0 && hi % 5 === 0;
  if (!bothMul5 && hi - lo < 5) { condBad++; bad(`${r.id} 温度区间 [${lo}, ${hi}] 不可满足（需 5 的倍数或宽度 ≥5）`); }
}
if (!condBad) console.log('  全部温度区间可满足 ✓');

/* ---------------------------------------------------------------- 9 聚合物 */
console.log('\n=== 9. 聚合物反应 ===');
let polyBad = 0;
let polyN = 0;
for (const r of ORG_REACTIONS) {
  const prodRepeat = (r.prod || []).some((id) => isRepeatUnit(id));
  if (r.polymer && !prodRepeat) { polyBad++; bad(`${r.id} 标了 polymer 但产物里没有重复单元`); }
  if (!r.polymer && prodRepeat) { polyBad++; bad(`${r.id} 产物含重复单元但没标 polymer`); }
  if (r.polymer) polyN++;
}
if (!polyBad) console.log(`  ${polyN} 条聚合物反应，产物均为重复单元 ✓`);

/* ---------------------------------------------------------------- 10 机理 */
console.log('\n=== 10. 机理可推导性 ===');
let mechBad = 0;
let pinnedN = 0;
const noPin = [];
for (const r of ORG_REACTIONS) {
  const m = mechanismOf(r);
  if (!m.ok) { mechBad++; bad(`${r.id} 机理推导失败：${m.reason}`); continue; }
  if (m.pinned) pinnedN++;
  else noPin.push(`${r.id.padEnd(28)} ${mechSummary(m)}`);
}
if (!mechBad) console.log(`  ${ORG_REACTIONS.length} 条反应全部可推导原子映射与断键/成键 ✓`);
console.log(`  其中 ${pinnedN} 条有机理关键原子显式声明（mech.map）`);
if (noPin.length) {
  console.log('  以下反应完全依赖自动映射，请人工复核断键位置是否合理：');
  noPin.forEach((s) => info(s));
}

/* ---------------------------------------------------------------- 统计 */
console.log('\n=== 统计 ===');
const byType = {};
for (const r of ORG_REACTIONS) byType[r.type] = (byType[r.type] || 0) + 1;
for (const [k, v] of Object.entries(byType)) console.log(`  ${(ORG_ALL_TYPES[k]?.name || k).padEnd(8)} ${v}`);
const used = new Set();
for (const r of ORG_REACTIONS) { (r.react || []).forEach((x) => used.add(x)); (r.prod || []).forEach((x) => used.add(x)); }
const orphan = Object.keys(ORG_SUBSTANCES).filter((id) => !used.has(id));
console.log(`  有机物质 ${Object.keys(ORG_SUBSTANCES).length} 个，其中未参与任何反应 ${orphan.length} 个${orphan.length ? '：' + orphan.join(' ') : ''}`);

console.log(`\n失败项: ${fail}`);
process.exit(fail ? 1 : 0);
