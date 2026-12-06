/**
 * verify-predict.mjs — 验证元素反应判定器与物态字段
 */
import { REACTIONS, SUBSTANCES } from '../src/reactions.js';
import { predictPair, guessFormula, elementCoverage } from '../src/predict.js';
import { BY_SYM } from '../src/elements.js';

let fail = 0;
const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fail++; };

console.log('=== 1. 物态字段完整性 ===');
const noState = REACTIONS.filter((r) => !r.state);
ok(noState.length === 0, `所有反应都有 state 字段（缺失 ${noState.length}）`);

const badRef = [];
for (const r of REACTIONS) {
  for (const id of r.react) if (!r.state[id]) badRef.push(`${r.id}/${id}`);
}
ok(badRef.length === 0, `每个反应物都有物态要求（缺失 ${badRef.length}）`);

const badVal = [];
const VALID = new Set(['solid', 'liquid', 'gas', 'aq']);
for (const r of REACTIONS) {
  for (const [id, st] of Object.entries(r.state)) if (!VALID.has(st)) badVal.push(`${r.id}/${id}=${st}`);
}
ok(badVal.length === 0, `物态取值全部合法（非法 ${badVal.length}）`);

console.log('\n=== 2. 判定器：同元素 ===');
for (const s of ['C', 'O', 'Fe', 'H']) {
  const r = predictPair(s, s);
  ok(r.verdict === 'no', `${s}+${s} → ${r.verdict}（应为 no）`);
}

console.log('\n=== 3. 判定器：稀有气体 ===');
const inert = [['He', 'O'], ['Ne', 'F'], ['Ar', 'Cl'], ['He', 'H']];
for (const [a, b] of inert) {
  const r = predictPair(a, b);
  ok(r.verdict === 'no', `${a}+${b} → ${r.verdict}（应为 no）`);
}
// 重稀有气体：Xe 的三个氟化反应已收进库里 → yes；Kr/Rn 库里没有 → 仍是 unknown
const xe = predictPair('Xe', 'F');
ok(xe.verdict === 'yes' && xe.reactions.length === 3,
  `Xe+F → ${xe.verdict}，${xe.reactions.length} 个直接反应（XeF₂/XeF₄/XeF₆）`);
const kr = predictPair('Kr', 'F');
ok(kr.verdict === 'unknown', `Kr+F → ${kr.verdict}（应为 unknown，重稀有气体可氟化但库中未收）`);
const xeCl = predictPair('Xe', 'Cl');
ok(xeCl.verdict === 'no', `Xe+Cl → ${xeCl.verdict}（应为 no，库里没有氙的氯化物）`);

console.log('\n=== 4. 判定器：金属 + 金属（单质不直接反应） ===');
for (const [a, b] of [['Fe', 'Cu'], ['Na', 'K'], ['Al', 'Mg'], ['Ag', 'Au']]) {
  const r = predictPair(a, b);
  ok(r.reactions.length === 0, `${a}+${b} 单质不直接反应（直接反应 ${r.reactions.length} 个）`);
  ok(guessFormula(a, b) === null, `${a}+${b} 不推测化学式`);
}
// 金属 + 金属：即使库里有同时含两种元素的反应，只要反应物里没有单质就不算证据
// （Na+K 会被 I2/KI + Na2S2O3 这类 K、Na 都在化合物里的反应误判成 yes）
ok(predictPair('Na', 'K').verdict === 'no', `Na+K → no（化合物间的反应不算证据）`);
ok(predictPair('Ag', 'Au').verdict === 'no', `Ag+Au → no（库中无跨元素体系）`);

console.log('\n=== 5. 判定器：单质直接反应 ===');
const known = [
  // 原有 11 个
  ['C', 'O'], ['H', 'O'], ['Mg', 'O'], ['Fe', 'O'], ['Na', 'O'],
  ['S', 'O'], ['P', 'O'], ['H', 'Cl'], ['N', 'H'], ['Na', 'Cl'], ['N', 'O'],
  // reactions-ext.js 扩充的 20 个
  ['F', 'H'], ['Li', 'O'], ['B', 'O'], ['Cr', 'O'], ['Ti', 'O'],
  ['Sn', 'O'], ['Ni', 'O'], ['Co', 'O'], ['W', 'O'], ['Mo', 'O'],
  ['V', 'O'], ['Se', 'O'], ['Se', 'H'], ['As', 'O'], ['Bi', 'O'],
  ['Xe', 'F'], ['Au', 'Cl'], ['Pt', 'O'],
  // reactions-hs.js 高中补充的单质对单质
  ['K', 'Cl'], ['Ca', 'O'], ['Ca', 'Cl'], ['Al', 'O'], ['Al', 'Cl'],
  ['Fe', 'Cl'], ['Fe', 'S'], ['Cu', 'O'], ['Cu', 'S'], ['Cu', 'Cl'],
  ['Zn', 'O'], ['Si', 'O'], ['Br', 'H'], ['I', 'H'], ['Hg', 'O'],
  ['Hg', 'S'], ['Pb', 'O'], ['H', 'S'],
];
for (const [a, b] of known) {
  const r = predictPair(a, b);
  ok(r.verdict === 'yes' && r.reactions.length > 0,
    `${a}+${b} → ${r.verdict}，${r.reactions.length} 个直接反应`);
}
// 库内单质对单质反应总数：
//   31（原有 + reactions-ext 扩充，其中 Xe+F 占 3 条）
// + 21（reactions-hs 高中补充）= 52
// 注意：这是硬编码的库容量断言，扩充反应库时需要同步更新。
const nSimple = REACTIONS.filter((r) => r.react.length === 2 && r.react.every((id) => {
  const els = (SUBSTANCES[id].formula.match(/[A-Z][a-z]?/g) || []);
  return new Set(els).size === 1;
})).length;
ok(nSimple === 52, `库内单质对单质反应共 ${nSimple} 个（应为 52）`);

console.log('\n=== 5c. 扩充元素：化合物参与的反应也应能查到 ===');
const extCross = [
  ['F', 'Na'],     // F₂ + NaCl → NaF + Cl₂
  ['Cr', 'Al'],    // Cr₂O₃ + Al 铝热
  ['Ti', 'Mg'],    // TiO₂ + Mg
  ['Cd', 'S'],     // CdCl₂ + H₂S → CdS↓
  ['Li', 'H'],     // Li + H₂O
  ['Cs', 'H'],     // Cs + H₂O
  ['Sr', 'C'],     // SrCO₃ 分解
  ['B', 'H'],      // B₂O₃ + H₂O → H₃BO₃
  ['As', 'Cl'],    // As₂O₃ + HCl
  ['Bi', 'Cl'],    // Bi₂O₃ + HCl
];
for (const [a, b] of extCross) {
  const r = predictPair(a, b);
  ok(r.verdict === 'yes' && (r.cross.length > 0 || r.reactions.length > 0),
    `${a}+${b} → ${r.verdict}，直接 ${r.reactions.length} / 跨元素 ${r.cross.length}`);
}

console.log('\n=== 5b. 判定器：跨元素反应体系（化合物参与） ===');
const cross = [
  ['Zn', 'Cu'], ['Fe', 'Cu'], ['Cu', 'Ag'], ['Al', 'Fe'],
  ['Cl', 'K'], ['C', 'Cu'], ['H', 'Cu'], ['Fe', 'S'], ['Cu', 'O'],
  ['C', 'H'], ['C', 'Cl'], ['Al', 'Cl'],
];
for (const [a, b] of cross) {
  const r = predictPair(a, b);
  ok(r.verdict === 'yes' && (r.cross.length > 0 || r.reactions.length > 0),
    `${a}+${b} → ${r.verdict}，直接 ${r.reactions.length} / 跨元素 ${r.cross.length}`);
}

console.log('\n=== 6. 化学式推测 ===');
const expect = [
  ['Mg', 'S', 'MgS'], ['Ag', 'S', 'Ag2S'], ['Al', 'O', 'Al2O3'],
  ['Ca', 'N', 'Ca3N2'], ['Si', 'Cl', 'SiCl4'], ['K', 'O', 'K2O'],
  ['Ba', 'Cl', 'BaCl2'], ['Li', 'Br', 'LiBr'], ['C', 'O', 'CO2'],
  ['Na', 'Cl', 'NaCl'], ['Fe', 'O', 'Fe2O3'], ['Cu', 'S', 'CuS'],
  ['H', 'S', 'H2S'], ['Zn', 'O', 'ZnO'], ['P', 'O', 'P2O5'],
  ['Ca', 'O', 'CaO'], ['Mg', 'N', 'Mg3N2'], ['Al', 'Cl', 'AlCl3'],
];
for (const [a, b, want] of expect) {
  const g = guessFormula(a, b);
  ok(g && g.formula === want, `${a}+${b} → ${g ? g.formula : 'null'}（应为 ${want}）`);
}

console.log('\n=== 6b. 成键类型判定 ===');
const bondCases = [
  ['Mg', 'S', 'ionic'],     // 金属+非金属 → 离子键（尽管 Δχ=1.27 < 1.7）
  ['Na', 'Cl', 'ionic'],
  ['Ca', 'O', 'ionic'],
  ['Al', 'O', 'ionic'],
  ['C', 'O', 'covalent'],   // 非金属+非金属，Δχ=0.89
  ['H', 'S', 'covalent'],   // Δχ=0.38
  ['N', 'O', 'covalent'],   // Δχ=0.40
  ['Si', 'Cl', 'polar'],    // 类金属+非金属
];
for (const [a, b, want] of bondCases) {
  const r = predictPair(a, b);
  ok(r.bond === want, `${a}+${b} → ${r.bond}（应为 ${want}）`);
}
// 对库里 unknown 的组合，若推测出的化学式恰好是库中某反应的产物，说明推测靠谱
const cov = elementCoverage();
let hit = 0, miss = 0;
for (const r of REACTIONS) {
  const els = [...new Set(r.react.flatMap((id) => {
    const f = SUBSTANCES[id].formula;
    return f.match(/[A-Z][a-z]?/g) || [];
  }))];
  if (els.length !== 2) continue;
  if (r.react.some((id) => SUBSTANCES[id].state === 'aq')) continue;
  const g = guessFormula(els[0], els[1]);
  if (!g) continue;
  const inProd = r.prod.some((id) => {
    const f = SUBSTANCES[id].formula.replace(/[₀-₉]/g, '');
    return f === g.formula;
  });
  if (inProd) hit++; else miss++;
}
console.log(`  推测产物与库内产物吻合 ${hit} 个，不吻合 ${miss} 个（不吻合多为多变价元素或含氧酸）`);

console.log('\n=== 8. 元素覆盖统计 ===');
const withRx = Object.entries(cov).filter(([, v]) => v.asReact > 0);
ok(withRx.length >= 18, `有反应物记录的元素 ${withRx.length} 个（≥18）`);
const zero = Object.keys(BY_SYM).length - withRx.length;
console.log(`  库中无反应记录的元素 ${zero} 个（这些元素与任何元素组合都会判为 unknown）`);

console.log(`\n${fail === 0 ? '✓ 全部通过' : `✗ 失败 ${fail} 项`}`);
process.exit(fail === 0 ? 0 : 1);
