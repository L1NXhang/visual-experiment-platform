/**
 * molecules-org-oxy.js — 高中有机化学（含氧 / 含氮 / 糖 / 聚合物）分子几何 + 元数据
 *
 * 覆盖：醇、醚、醛、酮、羧酸及盐、醇盐、酯、胺、氨基酸、糖、8 个聚合物重复单元。
 * 烃类（烷 / 烯 / 炔 / 芳香烃 / 卤代烃 / 酚）见姊妹文件 molecules-org-hydro.js。
 *
 * 建模原则（与 orgbuild.js 约定一致）：
 *   1. 坐标全部由 orgbuild.js 工具按 chemdata.js 文献键长生成，不手写坐标。
 *   2. 羰基 / 酯基 / 羧基碳为 sp² 平面三角形（120°）；sp³ 碳四面体 109.47°。
 *   3. 离子型物质按「结构单元」建模：阴、阳离子之间不连共价键，
 *      离子放在阴离子外侧合理距离处；非成键距离由 checkMol 审计。
 *   4. 聚合物重复单元不加封端 H，两端用 stub 表示链向两侧延伸；
 *      原子数与「单体加聚 / 缩聚脱小分子」的化学计量严格对应。
 *   5. 特定环境下的文献键长用 putL 强制指定，并在 META.lit 登记。
 */
import {
  add, mul, cross, norm, pos, dirTo, r4, L, put, putL, pickFarthest,
  fillSp3, sp3Others, sp3Two, sp2Others, sp2Third, perpBasis,
  carbonChain, benzeneRing, graft, stub,
} from './orgbuild.js';

/* ================================================================ 小工具 */

/** 在 mol 的 anchor 外侧放一个不连共价键的离子（阴阳离子之间只作离子作用） */
function hangIon(mol, anchor, sym, dir, dist) {
  const A = mol.atoms[anchor];
  const u = norm(dir);
  const i = mol.atoms.length;
  mol.atoms.push([
    sym,
    r4(A[1] + u[0] * dist),
    r4(A[2] + u[1] * dist),
    r4(A[3] + u[2] * dist),
  ]);
  return i;
}

/** 以 N 为中心的 NH₄⁺ 四面体片段（供 graft 拼接） */
function nh4Fragment() {
  const mol = { atoms: [['N', 0, 0, 0]], bonds: [] };
  const d0 = norm([1, 1, 1]);
  put(mol, 0, 'H', d0, 1);
  for (const d of sp3Others(d0)) put(mol, 0, 'H', d, 1);
  return mol;
}

/** 在 N 上补 nH 个氢（N 已有一个 C/Ag 邻居） */
function fillNH(mol, ni, neighbor, nH) {
  const u = dirTo(mol, ni, neighbor);
  const hs = sp3Others(u);
  for (let k = 0; k < nH; k++) put(mol, ni, 'H', hs[k], 1);
}

/** 扫描分子里所有 —OH，返回羟基官能团描述 [C, O, H] */
function ohGroups(mol) {
  const gs = [];
  mol.atoms.forEach((a, i) => {
    if (a[0] !== 'O') return;
    const hb = mol.bonds.find((b) => (b[0] === i || b[1] === i) &&
      mol.atoms[b[0] === i ? b[1] : b[0]][0] === 'H');
    if (!hb) return;
    const hi = hb[0] === i ? hb[1] : hb[0];
    const cb = mol.bonds.find((b) => (b[0] === i || b[1] === i) &&
      mol.atoms[b[0] === i ? b[1] : b[0]][0] === 'C');
    const ci = cb ? (cb[0] === i ? cb[1] : cb[0]) : -1;
    gs.push({ name: '羟基', atoms: [ci, i, hi] });
  });
  return gs;
}

/** 标准 120° 平面方向（xy 平面） */
const TRI = [[1, 0, 0], [-0.5, 0.8660254, 0], [-0.5, -0.8660254, 0]];

const M = {};

/* ================================================================ 醇 / 醚 */

/** 甲醇 CH₃OH */
M.CH3OH = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const oi = put(mol, 0, 'O', [1, 0, 0], 1);
  for (const d of sp3Others([1, 0, 0])) put(mol, 0, 'H', d, 1);
  const uOC = dirTo(mol, oi, 0);
  const hi = put(mol, oi, 'H', pickFarthest(mol, pos(mol, oi), sp3Others(uOC), L('O', 'H', 1)), 1);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '羟基', atoms: [0, oi, hi] }] };
})();

/** 乙醇 C₂H₅OH：CH₃—CH₂—OH */
M.C2H6O = (() => {
  const mol = carbonChain(2, (i) => (i === 1 ? [{ oh: true }] : []));
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: ohGroups(mol) };
})();

/** 1-丙醇 C₃H₈O：CH₃—CH₂—CH₂—OH */
M.C3H8O = (() => {
  const mol = carbonChain(3, (i) => (i === 2 ? [{ oh: true }] : []));
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: ohGroups(mol) };
})();

/** 乙二醇 C₂H₆O₂：HO—CH₂—CH₂—OH */
M.C2H6O2 = (() => {
  const mol = carbonChain(2, () => [{ oh: true }]);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: ohGroups(mol) };
})();

/** 甘油（丙三醇）C₃H₈O₃：HO—CH₂—CH(OH)—CH₂—OH */
M.C3H8O3 = (() => {
  const mol = carbonChain(3, () => [{ oh: true }]);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: ohGroups(mol) };
})();

/** 乙醚 C₄H₁₀O：CH₃CH₂—O—CH₂CH₃ */
M.C4H10O = (() => {
  const mol = { atoms: [['O', 0, 0, 0]], bonds: [] };
  const l1 = put(mol, 0, 'C', [-1, 0, 0], 1);
  const l2 = put(mol, l1, 'C', [-1, 0, 0], 1);
  const r1 = put(mol, 0, 'C', [1, 0, 0], 1);
  const r2 = put(mol, r1, 'C', [1, 0, 0], 1);
  fillSp3(mol, l1, sp3Two(dirTo(mol, l1, 0), dirTo(mol, l1, l2)), []);
  fillSp3(mol, r1, sp3Two(dirTo(mol, r1, 0), dirTo(mol, r1, r2)), []);
  for (const dd of sp3Others(dirTo(mol, l2, l1))) put(mol, l2, 'H', dd, 1);
  for (const dd of sp3Others(dirTo(mol, r2, r1))) put(mol, r2, 'H', dd, 1);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '醚键', atoms: [l1, 0, r1] }] };
})();

/* ================================================================ 醛 / 酮 */

/** 甲醛 HCHO：平面三角形，羰基碳 sp² */
M.CH2O = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  put(mol, 0, 'O', TRI[0], 2);
  const h1 = put(mol, 0, 'H', TRI[1], 1);
  const h2 = put(mol, 0, 'H', TRI[2], 1);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '醛基', atoms: [0, 1, h1] }] };
})();

/** 乙醛 CH₃CHO */
M.CH3CHO = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };      // C0 醛基碳
  put(mol, 0, 'O', TRI[0], 2);
  const h = put(mol, 0, 'H', TRI[1], 1);
  const c1 = put(mol, 0, 'C', TRI[2], 1);
  for (const dd of sp3Others(mul(norm(TRI[2]), -1))) put(mol, c1, 'H', dd, 1);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '醛基', atoms: [0, 1, h] }] };
})();

/** 丙酮 CH₃COCH₃ */
M.CH3COCH3 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };      // C0 羰基碳
  const c1 = put(mol, 0, 'C', TRI[0], 1);
  put(mol, 0, 'O', TRI[1], 2);
  const c2 = put(mol, 0, 'C', TRI[2], 1);
  for (const [ci, u] of [[c1, mul(norm(TRI[0]), -1)], [c2, mul(norm(TRI[2]), -1)]]) {
    for (const dd of sp3Others(u)) put(mol, ci, 'H', dd, 1);
  }
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '羰基', atoms: [0, 2] }] };
})();

/* ================================================================ 羧酸 / 盐 / 醇盐 */

/** 羧基片段挂到 sp² 碳上：=O 沿 d0，—OH 沿 d1（C—O 取羧酸文献值 136 pm） */
function carboxylAcid(mol, cIdx, d0, d1) {
  put(mol, cIdx, 'O', d0, 2);
  const oi = putL(mol, cIdx, 'O', d1, 1, 1.36);
  const uOC = dirTo(mol, oi, cIdx);
  const hi = put(mol, oi, 'H', pickFarthest(mol, pos(mol, oi), sp3Others(uOC), L('O', 'H', 1)), 1);
  return [oi, hi];
}

/** 羧酸根片段挂到 sp² 碳上：=O 沿 d0，—O⁻ 沿 d1（C—O 取羧酸根文献值 126 pm） */
function carboxylate(mol, cIdx, d0, d1) {
  put(mol, cIdx, 'O', d0, 2);
  const oi = putL(mol, cIdx, 'O', d1, 1, 1.26);
  return oi;
}

/** 甲酸 HCOOH */
M.HCOOH = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  put(mol, 0, 'H', TRI[1], 1);
  const [oi, hi] = carboxylAcid(mol, 0, TRI[0], TRI[2]);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '羧基', atoms: [0, 1, oi, hi] }] };
})();

/** 乙酸 CH₃COOH */
M.CH3COOH = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };      // C0 羧基碳
  const c1 = put(mol, 0, 'C', TRI[1], 1);
  const [oi, hi] = carboxylAcid(mol, 0, TRI[0], TRI[2]);
  for (const dd of sp3Others(mul(norm(TRI[1]), -1))) put(mol, c1, 'H', dd, 1);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '羧基', atoms: [0, 1, oi, hi] }] };
})();

/** 乙酸钠 CH₃COONa：CH₃COO⁻ + Na⁺，离子间不连键 */
M.CH3COONa = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const c1 = put(mol, 0, 'C', TRI[1], 1);
  const oi = carboxylate(mol, 0, TRI[0], TRI[2]);
  hangIon(mol, oi, 'Na', dirTo(mol, 0, oi), 2.40);
  for (const dd of sp3Others(mul(norm(TRI[1]), -1))) put(mol, c1, 'H', dd, 1);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '羧酸根', atoms: [0, 1, oi] }] };
})();

/** 乙酸铵 CH₃COONH₄：CH₃COO⁻ + NH₄⁺，两个单元不连键 */
M.CH3COONH4 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const c1 = put(mol, 0, 'C', TRI[1], 1);
  const oi = carboxylate(mol, 0, TRI[0], TRI[2]);
  for (const dd of sp3Others(mul(norm(TRI[1]), -1))) put(mol, c1, 'H', dd, 1);
  const nh4 = nh4Fragment();
  graft(mol, nh4, 0, [0, 0, 3.4], [0, 0, 1], [1, 1, 1]);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '羧酸根', atoms: [0, 1, oi] }] };
})();

/** 甲酸钠 HCOONa：HCOO⁻ + Na⁺，离子间不连键 */
M.HCOONa = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  put(mol, 0, 'H', TRI[1], 1);
  const oi = carboxylate(mol, 0, TRI[0], TRI[2]);
  hangIon(mol, oi, 'Na', dirTo(mol, 0, oi), 2.40);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '羧酸根', atoms: [0, 1, oi] }] };
})();

/** 乙醇钠 C₂H₅ONa：CH₃CH₂O⁻ + Na⁺，离子间不连键 */
M.C2H5ONa = (() => {
  const mol = {
    atoms: [['C', 0, 0, 0], ['C', r4(L('C', 'C', 1)), 0, 0]],
    bonds: [[0, 1, 1]],
  };
  for (const d of sp3Others([1, 0, 0])) put(mol, 0, 'H', d, 1);
  const d1 = sp3Others([-1, 0, 0]);
  put(mol, 1, 'H', d1[0], 1);
  put(mol, 1, 'H', d1[1], 1);
  const oi = put(mol, 1, 'O', d1[2], 1);
  hangIon(mol, oi, 'Na', dirTo(mol, 1, oi), 2.40);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '醇盐氧基', atoms: [1, oi] }] };
})();

/** 己二酸 C₆H₁₀O₄：HOOC—(CH₂)₄—COOH */
M.C6H10O4 = (() => {
  const cc = L('C', 'C', 1);
  const ang = ((180 - 109.47) / 2) * (Math.PI / 180);   // z 字形碳链：C–C–C = 109.47°
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  let x = 0, z = 0, sgn = 1;
  for (let i = 1; i < 6; i++) {
    x += cc * Math.cos(ang);
    z += sgn * cc * Math.sin(ang);
    sgn = -sgn;
    mol.atoms.push(['C', r4(x), 0, r4(z)]);
    mol.bonds.push([i - 1, i, 1]);
  }
  for (let i = 1; i <= 4; i++) {
    fillSp3(mol, i, sp3Two(dirTo(mol, i, i - 1), dirTo(mol, i, i + 1)), []);
  }
  const groups = [];
  for (const [end, inward] of [[0, 1], [5, 4]]) {
    const u = dirTo(mol, end, inward);
    const [o1, o2] = sp2Others(u);
    const od = put(mol, end, 'O', o1, 2);
    const oi = putL(mol, end, 'O', o2, 1, 1.36);
    const uOC = dirTo(mol, oi, end);
    const hi = put(mol, oi, 'H', pickFarthest(mol, pos(mol, oi), sp3Others(uOC), L('O', 'H', 1)), 1);
    groups.push({ name: '羧基', atoms: [end, od, oi, hi] });
  }
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: groups };
})();

/* ================================================================ 酯 */

/** 乙酸乙酯 CH₃COOC₂H₅ */
M.CH3COOC2H5 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };      // C0 羰基碳
  const c1 = put(mol, 0, 'C', TRI[0], 1);                  // 甲基
  put(mol, 0, 'O', TRI[1], 2);                              // =O
  const oi = putL(mol, 0, 'O', TRI[2], 1, 1.34);            // 酯氧（C—O 134 pm）
  for (const dd of sp3Others(norm(TRI[0]))) put(mol, c1, 'H', dd, 1);
  const uOC = dirTo(mol, oi, 0);
  const c2 = put(mol, oi, 'C', sp3Others(uOC)[0], 1);        // —CH₂—
  const uC2O = dirTo(mol, c2, oi);
  const [e1] = perpBasis(uC2O);
  const c3Dir = norm(add(mul(uC2O, -1 / 3), mul(e1, (2 * Math.SQRT2) / 3)));
  const c3 = put(mol, c2, 'C', c3Dir, 1);                   // 末端甲基
  const e2 = norm(cross(uC2O, c3Dir));
  put(mol, c2, 'H', e2, 1);
  put(mol, c2, 'H', mul(e2, -1), 1);
  for (const dd of sp3Others(dirTo(mol, c3, c2))) put(mol, c3, 'H', dd, 1);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '酯基', atoms: [0, 2, oi] }] };
})();

/** 甲酸甲酯 HCOOCH₃ */
M.HCOOCH3 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  put(mol, 0, 'H', TRI[1], 1);
  put(mol, 0, 'O', TRI[0], 2);
  const oi = putL(mol, 0, 'O', TRI[2], 1, 1.34);
  const uOC = dirTo(mol, oi, 0);
  const c1 = put(mol, oi, 'C', sp3Others(uOC)[0], 1);
  for (const dd of sp3Others(dirTo(mol, c1, oi))) put(mol, c1, 'H', dd, 1);
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '酯基', atoms: [0, 2, oi] }] };
})();

/* ================================================================ 含氮 */

/** 甲胺 CH₃NH₂ */
M.CH3NH2 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const ni = put(mol, 0, 'N', [1, 0, 0], 1);
  for (const d of sp3Others([1, 0, 0])) put(mol, 0, 'H', d, 1);
  fillNH(mol, ni, 0, 2);
  const h = mol.bonds.filter((b) => (b[0] === ni || b[1] === ni) && mol.atoms[b[0] === ni ? b[1] : b[0]][0] === 'H')
    .map((b) => (b[0] === ni ? b[1] : b[0]));
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '氨基', atoms: [ni, h[0], h[1]] }] };
})();

/** 甘氨酸 H₂NCH₂COOH：最简单的氨基酸 */
M.H2NCH2COOH = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };      // C0 羧基碳 sp²
  const [oi, hi] = carboxylAcid(mol, 0, TRI[0], TRI[1]);
  const c1 = put(mol, 0, 'C', TRI[2], 1);
  const o3 = sp3Others(mul(norm(TRI[2]), -1));
  const ni = put(mol, c1, 'N', o3[0], 1);
  put(mol, c1, 'H', o3[1], 1);
  put(mol, c1, 'H', o3[2], 1);
  fillNH(mol, ni, c1, 2);
  const nh = mol.bonds.filter((b) => (b[0] === ni || b[1] === ni) && mol.atoms[b[0] === ni ? b[1] : b[0]][0] === 'H')
    .map((b) => (b[0] === ni ? b[1] : b[0]));
  return {
    atoms: mol.atoms, bonds: mol.bonds,
    _groups: [
      { name: '氨基', atoms: [ni, nh[0], nh[1]] },
      { name: '羧基', atoms: [0, 1, oi, hi] },
    ],
  };
})();

/** 己二胺 C₆H₁₆N₂：H₂N—(CH₂)₆—NH₂ */
M.C6H16N2 = (() => {
  const cc = L('C', 'C', 1);
  const ang = ((180 - 109.47) / 2) * (Math.PI / 180);   // z 字形碳链：C–C–C = 109.47°
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  let x = 0, z = 0, sgn = 1;
  for (let i = 1; i < 6; i++) {
    x += cc * Math.cos(ang);
    z += sgn * cc * Math.sin(ang);
    sgn = -sgn;
    mol.atoms.push(['C', r4(x), 0, r4(z)]);
    mol.bonds.push([i - 1, i, 1]);
  }
  for (let i = 1; i <= 4; i++) {
    fillSp3(mol, i, sp3Two(dirTo(mol, i, i - 1), dirTo(mol, i, i + 1)), []);
  }
  const amines = [];
  for (const [end, inward] of [[0, 1], [5, 4]]) {
    const d = sp3Others(dirTo(mol, end, inward));
    const ni = put(mol, end, 'N', d[0], 1);
    put(mol, end, 'H', d[1], 1);
    put(mol, end, 'H', d[2], 1);
    fillNH(mol, ni, end, 2);
    const nh = mol.bonds.filter((b) => (b[0] === ni || b[1] === ni) && mol.atoms[b[0] === ni ? b[1] : b[0]][0] === 'H')
      .map((b) => (b[0] === ni ? b[1] : b[0]));
    amines.push({ name: '氨基', atoms: [ni, nh[0], nh[1]] });
  }
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: amines };
})();

/** 盐酸苯胺 C₆H₅NH₃Cl：C₆H₅NH₃⁺ + Cl⁻，离子间不连键 */
M.C6H5NH3Cl = (() => {
  const ring = benzeneRing([{ sym: 'N', order: 1 }, undefined, undefined, undefined, undefined, undefined]);
  const mol = { atoms: ring.atoms, bonds: ring.bonds };
  const ni = ring.out[0];
  // 苯胺 C—N 取文献值 140 pm，校正 N 到该键长。
  // 方向必须写成「从环碳指向 N」（向外）：写成 N→C 会把 N 放进苯环里
  // （audit-org 的 sp² 平面性检查抓到过：环碳键角和只有 240°）。
  const uCN = dirTo(mol, 0, ni);
  const nA = mol.atoms[ni];
  nA[1] = r4(mol.atoms[0][1] + uCN[0] * 1.40);
  nA[2] = r4(mol.atoms[0][2] + uCN[1] * 1.40);
  nA[3] = r4(mol.atoms[0][3] + uCN[2] * 1.40);
  const hs = sp3Others(mul(uCN, -1));          // sp3Others 要的是「中心 → 某个邻居」，即 N→C
  for (const d of hs) put(mol, ni, 'H', d, 1);
  hangIon(mol, ni, 'Cl', uCN, 3.0);             // Cl⁻ 放在 N 的外侧
  const nh = mol.bonds.filter((b) => (b[0] === ni || b[1] === ni) && mol.atoms[b[0] === ni ? b[1] : b[0]][0] === 'H')
    .map((b) => (b[0] === ni ? b[1] : b[0]));
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '氨基（质子化）', atoms: [ni, ...nh] }] };
})();

/** 甘氨酸钠 H₂NCH₂COONa：H₂NCH₂COO⁻ + Na⁺，离子间不连键 */
M.H2NCH2COONa = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const oi = carboxylate(mol, 0, TRI[0], TRI[1]);
  const c1 = put(mol, 0, 'C', TRI[2], 1);
  const o3 = sp3Others(mul(norm(TRI[2]), -1));
  const ni = put(mol, c1, 'N', o3[0], 1);
  put(mol, c1, 'H', o3[1], 1);
  put(mol, c1, 'H', o3[2], 1);
  fillNH(mol, ni, c1, 2);
  hangIon(mol, oi, 'Na', dirTo(mol, 0, oi), 2.40);
  const nh = mol.bonds.filter((b) => (b[0] === ni || b[1] === ni) && mol.atoms[b[0] === ni ? b[1] : b[0]][0] === 'H')
    .map((b) => (b[0] === ni ? b[1] : b[0]));
  return {
    atoms: mol.atoms, bonds: mol.bonds,
    _groups: [
      { name: '氨基', atoms: [ni, nh[0], nh[1]] },
      { name: '羧酸根', atoms: [0, 1, oi] },
    ],
  };
})();

/** 盐酸甘氨酸 ClH₃NCH₂COOH：⁺H₃NCH₂COOH + Cl⁻，离子间不连键 */
M.H2NCH2COOHHCl = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const [oi, hi] = carboxylAcid(mol, 0, TRI[0], TRI[1]);
  const c1 = put(mol, 0, 'C', TRI[2], 1);
  const o3 = sp3Others(mul(norm(TRI[2]), -1));
  const ni = put(mol, c1, 'N', o3[0], 1);
  put(mol, c1, 'H', o3[1], 1);
  put(mol, c1, 'H', o3[2], 1);
  fillNH(mol, ni, c1, 3);                                  // —NH₃⁺
  hangIon(mol, ni, 'Cl', mul(dirTo(mol, ni, c1), -1), 3.0);
  const nh = mol.bonds.filter((b) => (b[0] === ni || b[1] === ni) && mol.atoms[b[0] === ni ? b[1] : b[0]][0] === 'H')
    .map((b) => (b[0] === ni ? b[1] : b[0]));
  return {
    atoms: mol.atoms, bonds: mol.bonds,
    _groups: [
      { name: '氨基（质子化）', atoms: [ni, ...nh] },
      { name: '羧基', atoms: [0, 1, oi, hi] },
    ],
  };
})();

/** 银氨溶液 Ag(NH₃)₂OH：[Ag(NH₃)₂]⁺ 直线配位 + OH⁻，两单元不连键 */
M.AgNH32OH = (() => {
  const mol = { atoms: [['Ag', 0, 0, 0]], bonds: [] };
  const n1 = putL(mol, 0, 'N', [1, 0, 0], 1, 2.10);
  const n2 = putL(mol, 0, 'N', [-1, 0, 0], 1, 2.10);
  fillNH(mol, n1, 0, 3);
  fillNH(mol, n2, 0, 3);
  // OH⁻ 放在配离子外侧，不配位
  const oi = hangIon(mol, 0, 'O', [0.35, 1, 0.2], 2.60);
  const uOH = dirTo(mol, oi, 0);
  put(mol, oi, 'H', pickFarthest(mol, pos(mol, oi), sp3Others(uOH), L('O', 'H', 1)), 1);
  return {
    atoms: mol.atoms, bonds: mol.bonds,
    _groups: [
      { name: '配位键 Ag—N', atoms: [0, n1] },
      { name: '配位键 Ag—N', atoms: [0, n2] },
    ],
  };
})();

/* ================================================================ 糖（链状） */

/** 葡萄糖 C₆H₁₂O₆（链状）：CHO—(CHOH)₄—CH₂OH，C1 醛基 sp² */
M.C6H12O6 = (() => {
  const cc = L('C', 'C', 1);
  const ang = ((180 - 109.47) / 2) * (Math.PI / 180);   // z 字形碳链：C–C–C = 109.47°
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  let x = 0, z = 0, sgn = 1;
  for (let i = 1; i < 6; i++) {
    x += cc * Math.cos(ang);
    z += sgn * cc * Math.sin(ang);
    sgn = -sgn;
    mol.atoms.push(['C', r4(x), 0, r4(z)]);
    mol.bonds.push([i - 1, i, 1]);
  }
  const u01 = dirTo(mol, 0, 1);
  const [pb] = perpBasis(u01);
  const h = Math.sqrt(3) / 2;
  const oAld = put(mol, 0, 'O', norm(add(mul(u01, -0.5), mul(pb, h))), 2);
  const hAld = put(mol, 0, 'H', norm(add(mul(u01, -0.5), mul(pb, -h))), 1);
  for (let i = 1; i <= 4; i++) {
    fillSp3(mol, i, sp3Two(dirTo(mol, i, i - 1), dirTo(mol, i, i + 1)), [{ oh: true }]);
  }
  fillSp3(mol, 5, sp3Others(dirTo(mol, 5, 4)), [{ oh: true }]);
  // 醛基 = 羰基碳 + 羰基氧 + 醛基 H（索引必须用 put 的返回值，不能写死 1、2——那是链上的碳）
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '醛基', atoms: [0, oAld, hAld] }, ...ohGroups(mol)] };
})();

/** 果糖 C₆H₁₂O₆（链状）：CH₂OH—CO—(CHOH)₃—CH₂OH，酮羰基在 C2（0 起下标的原子 1） */
M.C6H12O6F = (() => {
  const cc = L('C', 'C', 1);
  const ang = ((180 - 109.47) / 2) * (Math.PI / 180);   // z 字形碳链：C–C–C = 109.47°
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  let x = 0, z = 0, sgn = 1;
  for (let i = 1; i < 6; i++) {
    x += cc * Math.cos(ang);
    z += sgn * cc * Math.sin(ang);
    sgn = -sgn;
    mol.atoms.push(['C', r4(x), 0, r4(z)]);
    mol.bonds.push([i - 1, i, 1]);
  }
  fillSp3(mol, 0, sp3Others(dirTo(mol, 0, 1)), [{ oh: true }]);        // C0 = CH₂OH
  const oKet = put(mol, 1, 'O', sp2Third(dirTo(mol, 1, 0), dirTo(mol, 1, 2)), 2);   // C1 = 酮羰基
  for (const i of [2, 3, 4]) {                                          // C2/C3/C4 = CHOH
    fillSp3(mol, i, sp3Two(dirTo(mol, i, i - 1), dirTo(mol, i, i + 1)), [{ oh: true }]);
  }
  fillSp3(mol, 5, sp3Others(dirTo(mol, 5, 4)), [{ oh: true }]);        // C5 = CH₂OH
  return { atoms: mol.atoms, bonds: mol.bonds, _groups: [{ name: '酮羰基', atoms: [1, oKet] }, ...ohGroups(mol)] };
})();

/* ================================================================ 聚合物重复单元 */

/** 聚乙烯 PE：—CH₂—CH₂—，重复单元 C₂H₄ */
M.PE = (() => {
  const mol = {
    atoms: [['C', 0, 0, 0], ['C', r4(L('C', 'C', 1)), 0, 0]],
    bonds: [[0, 1, 1]],
  };
  const d0 = sp3Others([1, 0, 0]);
  put(mol, 0, 'H', d0[0], 1);
  put(mol, 0, 'H', d0[1], 1);
  const d1 = sp3Others([-1, 0, 0]);
  put(mol, 1, 'H', d1[0], 1);
  put(mol, 1, 'H', d1[1], 1);
  stub(mol, 0, [-1, 0, 0]);
  stub(mol, 1, [1, 0, 0]);
  return { atoms: mol.atoms, bonds: mol.bonds, stubs: mol.stubs };
})();

/** 聚丙烯 PP：—CH₂—CH(CH₃)—，重复单元 C₃H₆ */
M.PP = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const c1 = put(mol, 0, 'C', [1, 0, 0], 1);
  const d0 = sp3Others([1, 0, 0]);
  put(mol, 0, 'H', d0[0], 1);
  put(mol, 0, 'H', d0[1], 1);
  stub(mol, 0, [-1, 0, 0]);
  const d1 = sp3Others([-1, 0, 0]);
  const cm = put(mol, c1, 'C', d1[0], 1);
  put(mol, c1, 'H', d1[1], 1);
  stub(mol, c1, d1[2]);
  for (const dd of sp3Others(dirTo(mol, cm, c1))) put(mol, cm, 'H', dd, 1);
  return { atoms: mol.atoms, bonds: mol.bonds, stubs: mol.stubs };
})();

/** 聚氯乙烯 PVC：—CH₂—CHCl—，重复单元 C₂H₃Cl */
M.PVC = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const c1 = put(mol, 0, 'C', [1, 0, 0], 1);
  const d0 = sp3Others([1, 0, 0]);
  put(mol, 0, 'H', d0[0], 1);
  put(mol, 0, 'H', d0[1], 1);
  stub(mol, 0, [-1, 0, 0]);
  const d1 = sp3Others([-1, 0, 0]);
  put(mol, c1, 'Cl', d1[0], 1);
  put(mol, c1, 'H', d1[1], 1);
  stub(mol, c1, d1[2]);
  return { atoms: mol.atoms, bonds: mol.bonds, stubs: mol.stubs };
})();

/** 聚苯乙烯 PS：—CH₂—CH(C₆H₅)—，重复单元 C₈H₈ */
M.PS = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const c1 = put(mol, 0, 'C', [1, 0, 0], 1);
  const d0 = sp3Others([1, 0, 0]);
  put(mol, 0, 'H', d0[0], 1);
  put(mol, 0, 'H', d0[1], 1);
  stub(mol, 0, [-1, 0, 0]);
  const ring = benzeneRing([null, undefined, undefined, undefined, undefined, undefined]);
  const target = add(pos(mol, c1), mul(norm([1, 0, 0]), L('C', 'C', 1)));
  graft(mol, ring, 0, target, [1, 0, 0], [-1, 0, 0]);
  const ring0 = mol.atoms.length - ring.atoms.length;
  mol.bonds.push([c1, ring0, 1]);
  const d1 = sp3Others([-1, 0, 0]);
  put(mol, c1, 'H', d1[0], 1);
  stub(mol, c1, d1[1]);
  return { atoms: mol.atoms, bonds: mol.bonds, stubs: mol.stubs };
})();

/** 聚异戊二烯 PIP：—CH₂—C(CH₃)=CH—CH₂—（1,4-加成），重复单元 C₅H₈ */
M.PIP = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };      // C1 双键碳（带甲基）
  const c2 = put(mol, 0, 'C', [1, 0, 0], 2);
  const [a, b] = sp2Others([1, 0, 0]);
  const c0 = put(mol, 0, 'C', a, 1);
  const cm = put(mol, 0, 'C', b, 1);
  const [e, f] = sp2Others([-1, 0, 0]);
  const c3 = put(mol, c2, 'C', e, 1);
  put(mol, c2, 'H', f, 1);
  const u0 = dirTo(mol, c0, 0);
  const h0 = sp3Others(u0);
  put(mol, c0, 'H', h0[0], 1);
  put(mol, c0, 'H', h0[1], 1);
  stub(mol, c0, mul(u0, -1));
  const u3 = dirTo(mol, c3, c2);
  const h3 = sp3Others(u3);
  put(mol, c3, 'H', h3[0], 1);
  put(mol, c3, 'H', h3[1], 1);
  stub(mol, c3, mul(u3, -1));
  for (const dd of sp3Others(dirTo(mol, cm, 0))) put(mol, cm, 'H', dd, 1);
  return { atoms: mol.atoms, bonds: mol.bonds, stubs: mol.stubs };
})();

/** 聚对苯二甲酸乙二醇酯 PET：—O—CH₂CH₂—O—CO—C₆H₄—CO—，重复单元 C₁₀H₈O₄ */
M.PET = (() => {
  const mol = { atoms: [['O', 0, 0, 0]], bonds: [] };
  const c1 = put(mol, 0, 'C', [1, 0, 0], 1);
  const c2 = put(mol, c1, 'C', [1, 0, 0], 1);
  const o3 = put(mol, c2, 'O', [1, 0, 0], 1);
  const c4 = put(mol, o3, 'C', [1, 0, 0], 1);
  put(mol, c4, 'O', [0, 1, 0], 2);
  const ring = benzeneRing([null, undefined, undefined, null, undefined, undefined]);
  const target = add(pos(mol, c4), mul(norm([1, 0, 0]), L('C', 'C', 1)));
  graft(mol, ring, 0, target, [1, 0, 0], [-1, 0, 0]);
  const rb = mol.atoms.length - ring.atoms.length;
  mol.bonds.push([c4, rb + 0, 1]);
  const c12 = put(mol, rb + 3, 'C', [1, 0, 0], 1);
  put(mol, c12, 'O', [0, 1, 0], 2);
  fillSp3(mol, c1, sp3Two(dirTo(mol, c1, 0), dirTo(mol, c1, c2)), []);
  fillSp3(mol, c2, sp3Two(dirTo(mol, c2, c1), dirTo(mol, c2, o3)), []);
  stub(mol, 0, [-1, 0, 0]);
  stub(mol, c12, [1, 0, 0]);
  return { atoms: mol.atoms, bonds: mol.bonds, stubs: mol.stubs };
})();

/** 尼龙-66 PA66：—NH—(CH₂)₆—NH—CO—(CH₂)₄—CO—，重复单元 C₁₂H₂₂N₂O₂ */
M.PA66 = (() => {
  const mol = { atoms: [['N', 0, 0, 0]], bonds: [] };
  let prev = 0;
  const six = [];
  for (let i = 0; i < 6; i++) {
    const c = put(mol, prev, 'C', [1, 0, 0], 1);
    six.push(c);
    prev = c;
  }
  const n7 = put(mol, prev, 'N', [1, 0, 0], 1);
  const c8 = put(mol, n7, 'C', [1, 0, 0], 1);
  put(mol, c8, 'O', [0, 1, 0], 2);
  const four = [];
  prev = c8;
  for (let i = 0; i < 4; i++) {
    const c = put(mol, prev, 'C', [1, 0, 0], 1);
    four.push(c);
    prev = c;
  }
  const c14 = put(mol, prev, 'C', [1, 0, 0], 1);
  put(mol, c14, 'O', [0, 1, 0], 2);
  // 亚甲基氢
  for (const ci of [...six, ...four]) {
    const nb = mol.bonds.filter((b) => b[0] === ci || b[1] === ci).map((b) => (b[0] === ci ? b[1] : b[0]));
    fillSp3(mol, ci, sp3Two(dirTo(mol, ci, nb[0]), dirTo(mol, ci, nb[1])), []);
  }
  // 两个酰胺 N 各 1 个 H
  put(mol, 0, 'H', sp3Others([1, 0, 0])[0], 1);
  put(mol, n7, 'H', sp3Others(dirTo(mol, n7, six[5]))[0], 1);
  stub(mol, 0, [-1, 0, 0]);
  stub(mol, c14, [1, 0, 0]);
  return { atoms: mol.atoms, bonds: mol.bonds, stubs: mol.stubs };
})();

/** 酚醛树脂 PF（线型）：HO—C₆H₃(—CH₂—)，OH 与 —CH₂— 邻位，重复单元 C₇H₆O */
M.PF = (() => {
  const ring = benzeneRing([{ sym: 'O', order: 1 }, { sym: 'C', order: 1 }, undefined, undefined, undefined, null]);
  const mol = { atoms: ring.atoms, bonds: ring.bonds };
  const oi = ring.out[0];
  const ci = ring.out[1];
  const uOC = dirTo(mol, oi, 0);
  put(mol, oi, 'H', pickFarthest(mol, pos(mol, oi), sp3Others(uOC), L('O', 'H', 1)), 1);
  const uCC = dirTo(mol, ci, 1);
  const ch = sp3Others(uCC);
  put(mol, ci, 'H', ch[0], 1);
  put(mol, ci, 'H', ch[1], 1);
  stub(mol, ci, mul(uCC, -1));
  stub(mol, 5, [Math.cos((5 * 60 * Math.PI) / 180), Math.sin((5 * 60 * Math.PI) / 180), 0]);
  return { atoms: mol.atoms, bonds: mol.bonds, stubs: mol.stubs };
})();

/* ================================================================ 导出几何 */

/** 去掉内部辅助字段，输出纯几何 */
function clean(entry) {
  const out = { atoms: entry.atoms, bonds: entry.bonds };
  if (entry.stubs) out.stubs = entry.stubs;
  return out;
}

export const ORG_MOLECULES_OXY = Object.fromEntries(
  Object.entries(M).map(([id, e]) => [id, clean(e)]),
);

/* ================================================================ 元数据 */

const SRC = {
  alcohol: '人教版选择性必修3《有机化学基础》醇与醚；键长取 chemdata 文献平均值（Wells, Structural Inorganic Chemistry, 5th ed.）',
  aldehyde: '人教版选择性必修3《有机化学基础》醛/酮；C=O 120 pm 见 chemdata 键长表（Huheey, Inorganic Chemistry）',
  acid: '人教版选择性必修3《有机化学基础》羧酸；羧基 C=O 120 pm、C—OH 136 pm 见 CRC Handbook of Chemistry and Physics',
  ester: '人教版选择性必修3《有机化学基础》酯；酯基 C—O 134 pm 见 CRC Handbook of Chemistry and Physics',
  amine: '人教版选择性必修3《有机化学基础》胺/氨基酸；C—N 147 pm、N—H 101 pm 见 chemdata 键长表',
  sugar: '人教版选择性必修3《有机化学基础》糖类；链状开链结构，C=O 120 pm 见 chemdata 键长表',
  polymer: '人教版选择性必修3《有机化学基础》合成高分子；重复单元按加聚/缩聚化学计量给出，骨架键长取 chemdata 平均值',
};

export const ORG_META_OXY = {
  /* ---------------- 醇 / 醚 ---------------- */
  CH3OH: {
    name: '甲醇', formula: 'CH₄O', cls: '醇', groups: M.CH3OH._groups,
    mw: 32.04, state: 'liquid', color: '#f0f0ea', polarity: '极性', hyb: 'sp³',
    src: SRC.alcohol, note: '最简单的饱和一元醇；—OH 为官能团。',
  },
  C2H6O: {
    name: '乙醇', formula: 'C₂H₅OH', cls: '醇', groups: M.C2H6O._groups,
    mw: 46.07, state: 'liquid', color: '#f0f0ea', polarity: '极性', hyb: 'sp³',
    src: SRC.alcohol,
  },
  C3H8O: {
    name: '1-丙醇', formula: 'C₃H₈O', cls: '醇', groups: M.C3H8O._groups,
    mw: 60.10, state: 'liquid', color: '#f0f0ea', polarity: '极性', hyb: 'sp³',
    src: SRC.alcohol,
  },
  C2H6O2: {
    name: '乙二醇', formula: 'C₂H₆O₂', cls: '醇', groups: M.C2H6O2._groups,
    mw: 62.07, state: 'liquid', color: '#f0f0ea', polarity: '极性', hyb: 'sp³',
    src: SRC.alcohol, note: '二元醇，两个羟基分别连在两个碳上。',
  },
  C3H8O3: {
    name: '甘油（丙三醇）', formula: 'C₃H₈O₃', cls: '醇', groups: M.C3H8O3._groups,
    mw: 92.09, state: 'liquid', color: '#f0f0ea', polarity: '极性', hyb: 'sp³',
    src: SRC.alcohol, note: '三元醇，丙三醇。',
  },
  C4H10O: {
    name: '乙醚', formula: 'C₄H₁₀O', cls: '醚', groups: M.C4H10O._groups,
    mw: 74.12, state: 'liquid', color: '#f0f0ea', polarity: '弱极性', hyb: 'sp³',
    src: SRC.alcohol, note: '醚键 C—O—C，氧上无羟基氢。',
  },

  /* ---------------- 醛 / 酮 ---------------- */
  CH2O: {
    name: '甲醛', formula: 'HCHO', cls: '醛', groups: M.CH2O._groups,
    mw: 30.03, state: 'gas', color: '#e8e8e8', polarity: '极性', hyb: 'sp²',
    src: SRC.aldehyde, note: '最简单的醛；水溶液为福尔马林。',
  },
  CH3CHO: {
    name: '乙醛', formula: 'CH₃CHO', cls: '醛', groups: M.CH3CHO._groups,
    mw: 44.05, state: 'liquid', color: '#ece8e0', polarity: '极性', hyb: 'sp²',
    src: SRC.aldehyde,
  },
  CH3COCH3: {
    name: '丙酮', formula: 'CH₃COCH₃', cls: '酮', groups: M.CH3COCH3._groups,
    mw: 58.08, state: 'liquid', color: '#f0f0ea', polarity: '极性', hyb: 'sp²',
    src: SRC.aldehyde, note: '最简单的酮，羰基两端均连烃基。',
  },

  /* ---------------- 羧酸 / 盐 / 醇盐 ---------------- */
  HCOOH: {
    name: '甲酸', formula: 'HCOOH', cls: '羧酸', groups: M.HCOOH._groups,
    mw: 46.03, state: 'liquid', color: '#f0f0ea', polarity: '极性', hyb: 'sp²',
    lit: { 'C-O': 136 }, src: SRC.acid,
  },
  CH3COOH: {
    name: '乙酸', formula: 'CH₃COOH', cls: '羧酸', groups: M.CH3COOH._groups,
    mw: 60.05, state: 'liquid', color: '#f4f4f0', polarity: '极性', hyb: 'sp²',
    lit: { 'C-O': 136 }, src: SRC.acid,
  },
  CH3COONa: {
    name: '乙酸钠', formula: 'CH₃COONa', cls: '羧酸盐', groups: M.CH3COONa._groups,
    mw: 82.03, state: 'solid', color: '#fafafa', polarity: '极性', hyb: 'sp²',
    lit: { 'C-O': 126 }, src: SRC.acid, note: 'CH₃COO⁻ 与 Na⁺ 之间为离子作用，未连共价键。',
  },
  CH3COONH4: {
    name: '乙酸铵', formula: 'CH₃COONH₄', cls: '羧酸盐', groups: M.CH3COONH4._groups,
    mw: 77.08, state: 'solid', color: '#fafafa', polarity: '极性', hyb: 'sp²',
    lit: { 'C-O': 126 }, src: SRC.acid, note: 'CH₃COO⁻ 与 NH₄⁺ 两个单元之间不连键。',
  },
  HCOONa: {
    name: '甲酸钠', formula: 'HCOONa', cls: '羧酸盐', groups: M.HCOONa._groups,
    mw: 68.01, state: 'solid', color: '#fafafa', polarity: '极性', hyb: 'sp²',
    lit: { 'C-O': 126 }, src: SRC.acid, note: 'HCOO⁻ 与 Na⁺ 之间为离子作用，未连共价键。',
  },
  C2H5ONa: {
    name: '乙醇钠', formula: 'C₂H₅ONa', cls: '醇盐', groups: M.C2H5ONa._groups,
    mw: 68.05, state: 'solid', color: '#fafafa', polarity: '极性', hyb: 'sp³',
    src: SRC.alcohol, note: 'CH₃CH₂O⁻ 与 Na⁺ 之间为离子作用，未连共价键。',
  },
  C6H10O4: {
    name: '己二酸', formula: 'C₆H₁₀O₄', cls: '羧酸', groups: M.C6H10O4._groups,
    mw: 146.14, state: 'solid', color: '#fafafa', polarity: '极性', hyb: 'sp²',
    lit: { 'C-O': 136 }, src: SRC.acid, note: '二元羧酸，两端各一个羧基。',
  },

  /* ---------------- 酯 ---------------- */
  CH3COOC2H5: {
    name: '乙酸乙酯', formula: 'CH₃COOC₂H₅', cls: '酯', groups: M.CH3COOC2H5._groups,
    mw: 88.11, state: 'liquid', color: '#f0f0ea', polarity: '弱极性', hyb: 'sp²',
    lit: { 'C-O': 134 }, src: SRC.ester,
  },
  HCOOCH3: {
    name: '甲酸甲酯', formula: 'HCOOCH₃', cls: '酯', groups: M.HCOOCH3._groups,
    mw: 60.05, state: 'gas', color: '#e8e8e8', polarity: '弱极性', hyb: 'sp²',
    lit: { 'C-O': 134 }, src: SRC.ester,
  },

  /* ---------------- 含氮 ---------------- */
  CH3NH2: {
    name: '甲胺', formula: 'CH₃NH₂', cls: '胺', groups: M.CH3NH2._groups,
    mw: 31.06, state: 'gas', color: '#e8e8e8', polarity: '极性', hyb: 'sp³',
    src: SRC.amine,
  },
  H2NCH2COOH: {
    name: '甘氨酸', formula: 'H₂NCH₂COOH', cls: '氨基酸', groups: M.H2NCH2COOH._groups,
    mw: 75.07, state: 'solid', color: '#fafafa', polarity: '极性', hyb: '羧基碳 sp² / α-C sp³',
    lit: { 'C-O': 136 }, src: SRC.amine, note: '最简单的 α-氨基酸。',
  },
  C6H16N2: {
    name: '己二胺', formula: 'C₆H₁₆N₂', cls: '胺', groups: M.C6H16N2._groups,
    mw: 116.21, state: 'solid', color: '#fafafa', polarity: '极性', hyb: 'sp³',
    src: SRC.amine, note: '二元胺，尼龙-66 的单体之一。',
  },
  C6H5NH3Cl: {
    name: '盐酸苯胺', formula: 'C₆H₅NH₃Cl', cls: '胺', groups: M.C6H5NH3Cl._groups,
    mw: 129.59, state: 'solid', color: '#fafafa', polarity: '极性', hyb: 'sp³',
    lit: { 'C-N': 140 }, src: SRC.amine, note: 'C₆H₅NH₃⁺ 与 Cl⁻ 之间为离子作用，未连共价键。',
  },
  H2NCH2COONa: {
    name: '甘氨酸钠', formula: 'H₂NCH₂COONa', cls: '羧酸盐', groups: M.H2NCH2COONa._groups,
    mw: 97.05, state: 'solid', color: '#fafafa', polarity: '极性', hyb: '羧基碳 sp² / α-C sp³',
    lit: { 'C-O': 126 }, src: SRC.amine, note: 'H₂NCH₂COO⁻ 与 Na⁺ 之间为离子作用，未连共价键。',
  },
  H2NCH2COOHHCl: {
    name: '盐酸甘氨酸', formula: 'ClH₃NCH₂COOH', cls: '氨基酸', groups: M.H2NCH2COOHHCl._groups,
    mw: 111.53, state: 'solid', color: '#fafafa', polarity: '极性', hyb: '羧基碳 sp² / α-C sp³',
    lit: { 'C-O': 136 }, src: SRC.amine, note: '⁺H₃NCH₂COOH 与 Cl⁻ 之间为离子作用，未连共价键。',
  },
  AgNH32OH: {
    name: '银氨溶液', formula: 'Ag(NH₃)₂OH', cls: '胺', groups: M.AgNH32OH._groups,
    mw: 158.94, state: 'aq', color: '#eef4f0', polarity: '极性', hyb: 'Ag sp 直线配位',
    lit: { 'Ag-N': 210 }, src: SRC.amine, note: '[Ag(NH₃)₂]⁺ 中 Ag 与 2 个 N 直线配位；OH⁻ 为外界阴离子，不配位。',
  },

  /* ---------------- 糖（链状） ---------------- */
  C6H12O6: {
    name: '葡萄糖（链状）', formula: 'C₆H₁₂O₆', cls: '糖', groups: M.C6H12O6._groups,
    mw: 180.16, state: 'solid', color: '#fafafa', polarity: '极性', hyb: '醛碳 sp²，其余 sp³',
    src: SRC.sugar, note: '只建开链结构 CHO—(CHOH)₄—CH₂OH；环状半缩醛结构不在本库建模。',
  },
  C6H12O6F: {
    name: '果糖（链状）', formula: 'C₆H₁₂O₆', cls: '糖', groups: M.C6H12O6F._groups,
    mw: 180.16, state: 'solid', color: '#fafafa', polarity: '极性', hyb: '酮碳 sp²，其余 sp³',
    src: SRC.sugar, note: '只建开链结构 CH₂OH—CO—(CHOH)₃—CH₂OH；与葡萄糖同分异构。',
  },

  /* ---------------- 聚合物重复单元 ---------------- */
  PE: {
    name: '聚乙烯', formula: 'C₂H₄', cls: '聚合物', groups: [],
    mw: 28.05, state: 'solid', color: '#f0f0ea', polarity: '非极性', hyb: 'sp³',
    src: SRC.polymer,
    polymer: { monomer: 'C₂H₄', repeat: 'C₂H₄', n: 1, endNote: '重复单元 —CH₂—CH₂—，两端用 stub 表示链向两端延伸；真实分子量远大于此。' },
  },
  PP: {
    name: '聚丙烯', formula: 'C₃H₆', cls: '聚合物', groups: [],
    mw: 42.08, state: 'solid', color: '#f0f0ea', polarity: '非极性', hyb: 'sp³',
    src: SRC.polymer,
    polymer: { monomer: 'C₃H₆', repeat: 'C₃H₆', n: 1, endNote: '重复单元 —CH₂—CH(CH₃)—，两端用 stub 表示链向两端延伸；真实分子量远大于此。' },
  },
  PVC: {
    name: '聚氯乙烯', formula: 'C₂H₃Cl', cls: '聚合物', groups: [],
    mw: 62.50, state: 'solid', color: '#f0f0ea', polarity: '弱极性', hyb: 'sp³',
    src: SRC.polymer,
    polymer: { monomer: 'C₂H₃Cl', repeat: 'C₂H₃Cl', n: 1, endNote: '重复单元 —CH₂—CHCl—，两端用 stub 表示链向两端延伸；真实分子量远大于此。' },
  },
  PS: {
    name: '聚苯乙烯', formula: 'C₈H₈', cls: '聚合物', groups: [],
    mw: 104.15, state: 'solid', color: '#f0f0ea', polarity: '弱极性', hyb: 'sp³ / 苯环 sp²',
    src: SRC.polymer,
    polymer: { monomer: 'C₈H₈', repeat: 'C₈H₈', n: 1, endNote: '重复单元 —CH₂—CH(C₆H₅)—，两端用 stub 表示链向两端延伸；真实分子量远大于此。' },
  },
  PIP: {
    name: '聚异戊二烯', formula: 'C₅H₈', cls: '聚合物', groups: [],
    mw: 68.12, state: 'solid', color: '#f0f0ea', polarity: '非极性', hyb: '双键碳 sp²，其余 sp³',
    src: SRC.polymer,
    polymer: { monomer: 'C₅H₈', repeat: 'C₅H₈', n: 1, endNote: '1,4-加成重复单元 —CH₂—C(CH₃)=CH—CH₂—，两端用 stub 表示链向两端延伸；真实分子量远大于此。' },
  },
  PET: {
    name: '聚对苯二甲酸乙二醇酯', formula: 'C₁₀H₈O₄', cls: '聚合物', groups: [],
    mw: 192.17, state: 'solid', color: '#f0f0ea', polarity: '极性', hyb: '酯基碳 sp² / 苯环 sp²',
    src: SRC.polymer,
    polymer: { monomer: 'C₈H₆O₄ + C₂H₆O₂', repeat: 'C₁₀H₈O₄', n: 1, endNote: '对苯二甲酸 + 乙二醇脱 2 分子水的重复单元 —O—CH₂CH₂—O—CO—C₆H₄—CO—，stub 在首端 O 与末端羰基 C；真实分子量远大于此。' },
  },
  PA66: {
    name: '尼龙-66', formula: 'C₁₂H₂₂N₂O₂', cls: '聚合物', groups: [],
    mw: 226.32, state: 'solid', color: '#f0f0ea', polarity: '极性', hyb: '酰胺羰基碳 sp²，其余 sp³',
    src: SRC.polymer,
    polymer: { monomer: 'C₆H₁₀O₄ + C₆H₁₆N₂', repeat: 'C₁₂H₂₂N₂O₂', n: 1, endNote: '己二酸 + 己二胺脱 2 分子水的重复单元 —NH—(CH₂)₆—NH—CO—(CH₂)₄—CO—，stub 在首端 N 与末端羰基 C；真实分子量远大于此。' },
  },
  PF: {
    name: '酚醛树脂（线型）', formula: 'C₇H₆O', cls: '聚合物', groups: [],
    mw: 106.12, state: 'solid', color: '#f0f0ea', polarity: '极性', hyb: '苯环 sp²',
    src: SRC.polymer,
    polymer: { monomer: 'C₆H₆O + CH₂O', repeat: 'C₇H₆O', n: 1, endNote: '苯酚 + 甲醛脱 1 分子水的线型重复单元 HO—C₆H₃(—CH₂—)，OH 与 —CH₂— 邻位；stub 在 —CH₂— 碳与环上另一邻位碳；真实分子量远大于此。' },
  },
};
