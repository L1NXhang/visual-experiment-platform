/**
 * molecules-org-hydro.js — 高中有机化学「烃 / 卤代烃 / 芳香族」分子库
 *
 * 收录（共 29 个）：
 *   烷烃 / 环烷烃：甲烷、乙烷、丙烷、正丁烷、环己烷（椅式）
 *   烯烃 / 二烯烃 / 炔烃：乙烯、丙烯、1-丁烯、异戊二烯、乙炔、1,2-二溴乙烯
 *   芳香族：苯、甲苯、溴苯、硝基苯、溴化苄、苯乙烯、苯酚、2,4,6-三溴苯酚、
 *           苯酚钠、苯胺、苯甲酸、对苯二甲酸
 *   卤代烃：一氯甲烷、氯乙烷、溴乙烷、1,2-二溴乙烷、氯乙烯、1,2-二溴丙烷
 *
 * 建模原则（与 orgbuild.js 头部约定一致）：
 *   - 坐标全部由 orgbuild.js 的工具生成，不手写坐标；键方向一律「从中心原子指向邻居」。
 *   - sp² 中心平面三角形 120°，sp³ 碳四面体 109.47°，sp 碳直线 180°。
 *   - 苯环为凯库勒式，边长 1.44 Å（真实 139 pm，取单/双键平均，使两种键级偏差
 *     都落在 8% 容差内）。
 *   - 离子型结构单元（苯酚钠）：阴阳离子之间不连共价键，只按最近邻距离摆放。
 *
 * 导出：
 *   ORG_MOLECULES_HYDRO  几何 { atoms: [sym,x,y,z], bonds: [i,j,order] }
 *   ORG_META_HYDRO       元数据（名称 / 化学式 / 分类 / 官能团 / 分子量 / 物态 /
 *                         颜色 / 极性 / 杂化 / 文献键长 / 出处 / 教学说明）
 */
import * as O from './orgbuild.js';

/* ================================================================ 局部小工具 */

/** 平面内把方向 u 绕 z 轴旋转 deg 度（用于保持 sp² 中心共面） */
function rotXY(u, deg) {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  return O.norm([u[0] * c - u[1] * s, u[0] * s + u[1] * c, 0]);
}

/** 正四面体四个方向（CH₄ 用） */
const TET = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map(O.norm);

/** 放一个不连共价键的离子原子（离子结构单元的阳离子），只登记坐标 */
function putIon(mol, anchor, sym, dir, len) {
  const A = mol.atoms[anchor];
  const u = O.norm(dir);
  const i = mol.atoms.length;
  mol.atoms.push([
    sym,
    O.r4(A[1] + u[0] * len),
    O.r4(A[2] + u[1] * len),
    O.r4(A[3] + u[2] * len),
  ]);
  return i;
}

/* ================================================================ 几何 */
export const ORG_MOLECULES_HYDRO = {};
const M = ORG_MOLECULES_HYDRO;

/* ---------------------------------------------------------------- 烷烃 / 环烷烃 */

/** 甲烷 CH₄：正四面体，C 为 sp³ */
M.CH4 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  for (const d of TET) O.put(mol, 0, 'H', d, 1);
  return mol;
})();

/** 乙烷 C₂H₆ */
M.C2H6 = O.carbonChain(2);

/** 丙烷 C₃H₈ */
M.C3H8 = O.carbonChain(3);

/** 正丁烷 C₄H₁₀（碳链 z 字形，C–C–C 109.47°） */
M.C4H10 = O.carbonChain(4);

/** 环己烷 C₆H₁₂：椅式构象 */
M.C6H12 = O.chairRing6();

/* ---------------------------------------------------------------- 烯烃 / 二烯 / 炔烃 */

/** 乙烯 C₂H₄：平面形，两个 C 均 sp² */
M.C2H4 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const c1 = O.put(mol, 0, 'C', [1, 0, 0], 2);
  const [e1] = O.perpBasis([1, 0, 0]);
  const h = Math.sqrt(3) / 2;
  for (const s of [1, -1]) {
    O.put(mol, 0, 'H', O.norm(O.add(O.mul([1, 0, 0], -0.5), O.mul(e1, s * h))), 1);
    O.put(mol, c1, 'H', O.norm(O.add(O.mul([-1, 0, 0], -0.5), O.mul(e1, s * h))), 1);
  }
  return mol;
})();

/** 丙烯 C₃H₆：CH₂=CH—CH₃ */
M.C3H6 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };      // C0 = =CH₂
  const c1 = O.put(mol, 0, 'C', [1, 0, 0], 2);
  const [e1] = O.perpBasis([1, 0, 0]);
  const h = Math.sqrt(3) / 2;
  for (const s of [1, -1]) {
    O.put(mol, 0, 'H', O.norm(O.add(O.mul([1, 0, 0], -0.5), O.mul(e1, s * h))), 1);
  }
  const c2 = O.put(mol, c1, 'C', O.norm(O.add(O.mul([-1, 0, 0], -0.5), O.mul(e1, h))), 1);
  O.put(mol, c1, 'H', O.norm(O.add(O.mul([-1, 0, 0], -0.5), O.mul(e1, -h))), 1);
  for (const d of O.sp3Others(O.dirTo(mol, c2, c1))) O.put(mol, c2, 'H', d, 1);
  return mol;
})();

/** 1-丁烯 C₄H₈：CH₂=CH—CH₂—CH₃ */
M.C4H8 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const c1 = O.put(mol, 0, 'C', [1, 0, 0], 2);
  const [e1] = O.perpBasis([1, 0, 0]);
  const h = Math.sqrt(3) / 2;
  for (const s of [1, -1]) {
    O.put(mol, 0, 'H', O.norm(O.add(O.mul([1, 0, 0], -0.5), O.mul(e1, s * h))), 1);
  }
  const c2 = O.put(mol, c1, 'C', O.norm(O.add(O.mul([-1, 0, 0], -0.5), O.mul(e1, h))), 1);
  O.put(mol, c1, 'H', O.norm(O.add(O.mul([-1, 0, 0], -0.5), O.mul(e1, -h))), 1);
  // c2 = —CH₂—，再接末端甲基 c3
  const u21 = O.dirTo(mol, c2, c1);
  const c3 = O.put(mol, c2, 'C', O.sp3Others(u21)[0], 1);
  const u23 = O.dirTo(mol, c2, c3);
  for (const d of O.sp3Two(u21, u23)) O.put(mol, c2, 'H', d, 1);
  for (const d of O.sp3Others(O.dirTo(mol, c3, c2))) O.put(mol, c3, 'H', d, 1);
  return mol;
})();

/**
 * 异戊二烯（2-甲基-1,3-丁二烯）C₅H₈：CH₂=C(CH₃)—CH=CH₂
 * 主链两个双键取同一平面（共轭二烯），甲基挂在中间的 sp² 碳上。
 */
M.C5H8 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };      // B = 中间碳 C2
  const u1 = [1, 0, 0];
  const u2 = rotXY(u1, -120);
  const u3 = O.sp2Third(u1, u2);
  const A = O.put(mol, 0, 'C', u1, 2);                    // 端位 =CH₂
  const D = O.put(mol, 0, 'C', u2, 1);                    // C3
  const Mm = O.put(mol, 0, 'C', u3, 1);                   // 甲基
  // A = =CH₂
  for (const s of [1, -1]) O.put(mol, A, 'H', rotXY(O.mul(u1, -1), s * 120), 1);
  // D：=E 与 H 互成 120°
  const uDB = O.mul(u2, -1);
  const E = O.put(mol, D, 'C', rotXY(uDB, 120), 2);
  O.put(mol, D, 'H', rotXY(uDB, 240), 1);
  // E = =CH₂
  const uED = O.dirTo(mol, E, D);
  for (const s of [1, -1]) O.put(mol, E, 'H', rotXY(uED, s * 120), 1);
  // 甲基
  for (const d of O.sp3Others(O.dirTo(mol, Mm, 0))) O.put(mol, Mm, 'H', d, 1);
  return mol;
})();

/** 乙炔 C₂H₂：直线形，两个 C 均 sp */
M.C2H2 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const c1 = O.put(mol, 0, 'C', [1, 0, 0], 3);
  O.put(mol, 0, 'H', [-1, 0, 0], 1);
  O.put(mol, c1, 'H', [1, 0, 0], 1);
  return mol;
})();

/** 1,2-二溴乙烯 C₂H₂Br₂：按反式（E）建模 */
M.C2H2Br2 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const c1 = O.put(mol, 0, 'C', [1, 0, 0], 2);
  const [e1] = O.perpBasis([1, 0, 0]);
  const h = Math.sqrt(3) / 2;
  // C0：Br 在上、H 在下
  O.put(mol, 0, 'Br', O.norm(O.add(O.mul([1, 0, 0], -0.5), O.mul(e1, h))), 1);
  O.put(mol, 0, 'H', O.norm(O.add(O.mul([1, 0, 0], -0.5), O.mul(e1, -h))), 1);
  // C1：Br 在下、H 在上（反式）
  O.put(mol, c1, 'Br', O.norm(O.add(O.mul([-1, 0, 0], -0.5), O.mul(e1, -h))), 1);
  O.put(mol, c1, 'H', O.norm(O.add(O.mul([-1, 0, 0], -0.5), O.mul(e1, h))), 1);
  return mol;
})();

/* ---------------------------------------------------------------- 芳香族 */

/** 苯 C₆H₆：凯库勒式平面六边形 */
M.C6H6 = (() => {
  const r = O.benzeneRing();
  return { atoms: r.atoms, bonds: r.bonds };
})();

/** 甲苯 C₇H₈：苯环 + —CH₃ */
M.C6H5CH3 = (() => {
  const r = O.benzeneRing([{ sym: 'C', order: 1 }]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  const ci = r.out[0];
  for (const d of O.sp3Others(O.dirTo(mol, ci, 0))) O.put(mol, ci, 'H', d, 1);
  return mol;
})();

/** 溴苯 C₆H₅Br */
M.C6H5Br = (() => {
  const r = O.benzeneRing([{ sym: 'Br', order: 1 }]);
  return { atoms: r.atoms, bonds: r.bonds };
})();

/** 硝基苯 C₆H₅NO₂：硝基按「1 个 N=O + 1 个 N—O」画（与 molecules-hs.js 一致） */
M.C6H5NO2 = (() => {
  const r = O.benzeneRing([{ sym: 'N', order: 1 }]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  const ni = r.out[0];
  const uC = O.dirTo(mol, ni, 0);          // N → 环碳（已有一根键的方向）
  const [e1] = O.perpBasis(uC);
  const h = Math.sqrt(3) / 2;
  // 硝基 N 是 sp²：另外两根 N—O 键与 N—C 键均成 120°，必须背向环碳（−0.5），
  // 写成 +0.5 会让两个 O 朝环的方向折回去（夹角只有 60°）
  O.put(mol, ni, 'O', O.norm(O.add(O.mul(uC, -0.5), O.mul(e1, h))), 2);
  O.put(mol, ni, 'O', O.norm(O.add(O.mul(uC, -0.5), O.mul(e1, -h))), 1);
  return mol;
})();

/** 溴化苄（苄溴）C₇H₇Br：苯环 + —CH₂Br */
M.C7H7Br = (() => {
  const r = O.benzeneRing([{ sym: 'C', order: 1 }]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  const ci = r.out[0];
  O.fillSp3(mol, ci, O.sp3Others(O.dirTo(mol, ci, 0)), [{ sym: 'Br' }, null, null]);
  return mol;
})();

/** 苯乙烯 C₈H₈：苯环 + —CH=CH₂ */
M.C8H8 = (() => {
  const r = O.benzeneRing([{ sym: 'C', order: 1 }]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  const ca = r.out[0];                                   // 与环相连的乙烯基碳
  const uR = O.dirTo(mol, ca, 0);
  const cb = O.put(mol, ca, 'C', rotXY(uR, 120), 2);
  O.put(mol, ca, 'H', rotXY(uR, 240), 1);
  const uCB = O.dirTo(mol, cb, ca);
  for (const s of [1, -1]) O.put(mol, cb, 'H', rotXY(uCB, s * 120), 1);
  return mol;
})();

/** 苯酚 C₆H₅OH */
M.C6H5OH = (() => {
  const r = O.benzeneRing([{ sym: 'O', order: 1 }]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  const oi = r.out[0];
  const uOC = O.dirTo(mol, oi, 0);
  const hDir = O.pickFarthest(mol, O.pos(mol, oi), O.sp3Others(uOC), O.L('O', 'H', 1));
  O.put(mol, oi, 'H', hDir, 1);
  return mol;
})();

/** 2,4,6-三溴苯酚 C₆H₃Br₃O：OH 在 1 位，Br 在 2/4/6 位 */
M.C6H3Br3O = (() => {
  const r = O.benzeneRing([
    { sym: 'O', order: 1 },                              // 1 位 —OH
    { sym: 'Br', order: 1 },                              // 2 位
    undefined,                                            // 3 位 H
    { sym: 'Br', order: 1 },                              // 4 位
    undefined,                                            // 5 位 H
    { sym: 'Br', order: 1 },                              // 6 位
  ]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  const oi = r.out[0];
  const uOC = O.dirTo(mol, oi, 0);
  const hDir = O.pickFarthest(mol, O.pos(mol, oi), O.sp3Others(uOC), O.L('O', 'H', 1));
  O.put(mol, oi, 'H', hDir, 1);
  return mol;
})();

/** 苯酚钠 C₆H₅ONa：酚氧负离子 + Na⁺（离子结构单元，不连共价键） */
M.C6H5ONa = (() => {
  const r = O.benzeneRing([{ sym: 'O', order: 1 }]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  const oi = r.out[0];
  const uOC = O.dirTo(mol, oi, 0);
  putIon(mol, oi, 'Na', O.mul(uOC, -1), O.L('Na', 'O', 1));
  return mol;
})();

/** 苯胺 C₆H₅NH₂：C—N 取实测约 140 pm（登记 lit） */
M.C6H5NH2 = (() => {
  const r = O.benzeneRing([null, undefined, undefined, undefined, undefined, undefined]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  const outDir = O.norm(O.pos(mol, 0));                 // 环碳 0 的外法线
  const ni = O.putL(mol, 0, 'N', outDir, 1, 1.40);
  const hs = O.sp3Others(O.dirTo(mol, ni, 0));
  O.put(mol, ni, 'H', hs[0], 1);
  O.put(mol, ni, 'H', hs[1], 1);
  return mol;
})();

/** 苯甲酸 C₆H₅COOH：羧基 C—O 取 136 pm（登记 lit） */
M.C6H5COOH = (() => {
  const r = O.benzeneRing([{ sym: 'C', order: 1 }]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  const ca = r.out[0];
  const uR = O.dirTo(mol, ca, 0);
  O.put(mol, ca, 'O', rotXY(uR, 120), 2);               // =O
  const oi = O.putL(mol, ca, 'O', rotXY(uR, 240), 1, 1.36);
  const uOC = O.dirTo(mol, oi, ca);
  const hDir = O.pickFarthest(mol, O.pos(mol, oi), O.sp3Others(uOC), O.L('O', 'H', 1));
  O.put(mol, oi, 'H', hDir, 1);
  return mol;
})();

/** 对苯二甲酸 C₈H₆O₄：两个 —COOH 处于对位（1、4 位） */
M.C8H6O4 = (() => {
  const r = O.benzeneRing([
    { sym: 'C', order: 1 }, undefined, undefined,
    { sym: 'C', order: 1 }, undefined, undefined,
  ]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  for (const ca of [r.out[0], r.out[3]]) {
    const uR = O.dirTo(mol, ca, 0);
    O.put(mol, ca, 'O', rotXY(uR, 120), 2);
    const oi = O.putL(mol, ca, 'O', rotXY(uR, 240), 1, 1.36);
    const uOC = O.dirTo(mol, oi, ca);
    const hDir = O.pickFarthest(mol, O.pos(mol, oi), O.sp3Others(uOC), O.L('O', 'H', 1));
    O.put(mol, oi, 'H', hDir, 1);
  }
  return mol;
})();

/* ---------------------------------------------------------------- 卤代烃 */

/** 一氯甲烷 CH₃Cl */
M.CH3Cl = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  O.put(mol, 0, 'Cl', [1, 0, 0], 1);
  for (const d of O.sp3Others([1, 0, 0])) O.put(mol, 0, 'H', d, 1);
  return mol;
})();

/** 氯乙烷 C₂H₅Cl：CH₃CH₂Cl */
M.C2H5Cl = O.carbonChain(2, (i) => (i === 1 ? [{ sym: 'Cl' }] : []));

/** 溴乙烷 C₂H₅Br：CH₃CH₂Br */
M.C2H5Br = O.carbonChain(2, (i) => (i === 1 ? [{ sym: 'Br' }] : []));

/** 1,2-二溴乙烷 C₂H₄Br₂：BrCH₂—CH₂Br */
M.C2H4Br2 = O.carbonChain(2, () => [{ sym: 'Br' }]);

/** 氯乙烯 C₂H₃Cl：CH₂=CHCl */
M.C2H3Cl = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const c1 = O.put(mol, 0, 'C', [1, 0, 0], 2);
  const [e1] = O.perpBasis([1, 0, 0]);
  const h = Math.sqrt(3) / 2;
  for (const s of [1, -1]) {
    O.put(mol, 0, 'H', O.norm(O.add(O.mul([1, 0, 0], -0.5), O.mul(e1, s * h))), 1);
  }
  O.put(mol, c1, 'Cl', O.norm(O.add(O.mul([-1, 0, 0], -0.5), O.mul(e1, h))), 1);
  O.put(mol, c1, 'H', O.norm(O.add(O.mul([-1, 0, 0], -0.5), O.mul(e1, -h))), 1);
  return mol;
})();

/** 1,2-二溴丙烷 C₃H₆Br₂：CH₂Br—CHBr—CH₃ */
M.C3H6Br2 = O.carbonChain(3, (i) => (i === 0 ? [{ sym: 'Br' }] : i === 1 ? [{ sym: 'Br' }] : []));

/* ================================================================ 元数据 */
const SRC_BASIC = '人教版高中化学必修第二册第七章（有机化合物）；键长取自 chemdata.js 文献表（Huheey《Inorganic Chemistry》附录 / Wells《Structural Inorganic Chemistry》5th ed. 平均键长）';

export const ORG_META_HYDRO = {
  /* ---- 烷烃 / 环烷烃 ---- */
  CH4: {
    name: '甲烷', formula: 'CH₄', cls: '烷烃',
    mw: 16.04, state: 'gas', color: '#f4f4f8', polarity: '非极性', hyb: 'sp³',
    src: SRC_BASIC,
  },
  C2H6: {
    name: '乙烷', formula: 'C₂H₆', cls: '烷烃',
    groups: [{ name: '碳碳单键', atoms: [0, 1] }],
    mw: 30.07, state: 'gas', color: '#f4f4f8', polarity: '非极性', hyb: 'sp³',
    src: SRC_BASIC,
  },
  C3H8: {
    name: '丙烷', formula: 'C₃H₈', cls: '烷烃',
    groups: [{ name: '碳碳单键', atoms: [0, 1] }, { name: '碳碳单键', atoms: [1, 2] }],
    mw: 44.10, state: 'gas', color: '#f4f4f8', polarity: '非极性', hyb: 'sp³',
    src: SRC_BASIC,
  },
  C4H10: {
    name: '正丁烷', formula: 'C₄H₁₀', cls: '烷烃',
    groups: [
      { name: '碳碳单键', atoms: [0, 1] },
      { name: '碳碳单键', atoms: [1, 2] },
      { name: '碳碳单键', atoms: [2, 3] },
    ],
    mw: 58.12, state: 'gas', color: '#d8e8f8', polarity: '非极性', hyb: 'sp³',
    src: SRC_BASIC,
  },
  C6H12: {
    name: '环己烷', formula: 'C₆H₁₂', cls: '环烷烃',
    groups: [
      { name: '碳碳单键', atoms: [0, 1] }, { name: '碳碳单键', atoms: [1, 2] },
      { name: '碳碳单键', atoms: [2, 3] }, { name: '碳碳单键', atoms: [3, 4] },
      { name: '碳碳单键', atoms: [4, 5] }, { name: '碳碳单键', atoms: [5, 0] },
    ],
    mw: 84.16, state: 'liquid', color: '#f0f4f8', polarity: '非极性', hyb: 'sp³',
    src: SRC_BASIC,
    note: '椅式构象；真实分子存在椅式/船式构象互变，本模型取最稳定的椅式（D3d）。',
  },

  /* ---- 烯烃 / 二烯烃 / 炔烃 ---- */
  C2H4: {
    name: '乙烯', formula: 'C₂H₄', cls: '烯烃',
    groups: [{ name: '碳碳双键', atoms: [0, 1] }],
    mw: 28.05, state: 'gas', color: '#d8e8f8', polarity: '非极性', hyb: 'sp²',
    src: SRC_BASIC,
  },
  C3H6: {
    name: '丙烯', formula: 'C₃H₆', cls: '烯烃',
    groups: [{ name: '碳碳双键', atoms: [0, 1] }],
    mw: 42.08, state: 'gas', color: '#d8e8f8', polarity: '弱极性', hyb: 'sp²',
    src: SRC_BASIC,
  },
  C4H8: {
    name: '1-丁烯', formula: 'C₄H₈', cls: '烯烃',
    groups: [{ name: '碳碳双键', atoms: [0, 1] }],
    mw: 56.11, state: 'gas', color: '#d8e8f8', polarity: '弱极性', hyb: 'sp²',
    src: SRC_BASIC,
  },
  C5H8: {
    name: '异戊二烯（2-甲基-1,3-丁二烯）', formula: 'C₅H₈', cls: '二烯烃',
    groups: [
      { name: '碳碳双键', atoms: [0, 1] },
      { name: '碳碳双键', atoms: [2, 6] },
      { name: '碳碳单键', atoms: [0, 2] },
    ],
    mw: 68.12, state: 'liquid', color: '#f0f4e8', polarity: '弱极性', hyb: 'sp²',
    src: SRC_BASIC,
    note: '共轭二烯主链取平面构象；甲基碳为 sp³。',
  },
  C2H2: {
    name: '乙炔', formula: 'C₂H₂', cls: '炔烃',
    groups: [{ name: '碳碳三键', atoms: [0, 1] }],
    mw: 26.04, state: 'gas', color: '#d8e8f8', polarity: '非极性', hyb: 'sp',
    src: SRC_BASIC,
  },
  C2H2Br2: {
    name: '1,2-二溴乙烯', formula: 'C₂H₂Br₂', cls: '卤代烃',
    groups: [
      { name: '碳碳双键', atoms: [0, 1] },
      { name: '碳溴键', atoms: [0, 2] },
      { name: '碳溴键', atoms: [1, 4] },
    ],
    mw: 185.85, state: 'liquid', color: '#e8d8c8', polarity: '极性', hyb: 'sp²',
    src: SRC_BASIC,
    note: '按反式（E）建模；1,2-二溴乙烯存在顺式（Z）/反式（E）两种几何异构体。',
  },

  /* ---- 芳香族 ---- */
  C6H6: {
    name: '苯', formula: 'C₆H₆', cls: '芳香烃',
    groups: [{ name: '苯环', atoms: [0, 1, 2, 3, 4, 5] }],
    mw: 78.11, state: 'liquid', color: '#f0f0e8', polarity: '弱极性', hyb: 'sp²',
    src: SRC_BASIC,
    note: '凯库勒式单双键交替；真实苯环 6 根 C–C 键等长（139 pm），模型边长取 1.44 Å 为单/双键平均。',
  },
  C6H5CH3: {
    name: '甲苯', formula: 'C₇H₈', cls: '芳香烃',
    groups: [
      { name: '苯环', atoms: [0, 1, 2, 3, 4, 5] },
      { name: '碳碳单键', atoms: [0, 6] },
    ],
    mw: 92.14, state: 'liquid', color: '#f0f0e8', polarity: '弱极性', hyb: 'sp²',
    src: SRC_BASIC,
    note: '苯环碳 sp²，甲基碳 sp³。',
  },
  C6H5Br: {
    name: '溴苯', formula: 'C₆H₅Br', cls: '卤代烃',
    groups: [
      { name: '苯环', atoms: [0, 1, 2, 3, 4, 5] },
      { name: '碳溴键', atoms: [0, 6] },
    ],
    mw: 157.01, state: 'liquid', color: '#d8c8b0', polarity: '弱极性', hyb: 'sp²',
    src: SRC_BASIC,
  },
  C6H5NO2: {
    name: '硝基苯', formula: 'C₆H₅NO₂', cls: '芳香烃',
    groups: [
      { name: '苯环', atoms: [0, 1, 2, 3, 4, 5] },
      { name: '硝基', atoms: [6, 12, 13] },
    ],
    mw: 123.11, state: 'liquid', color: '#e8d8a0', polarity: '极性', hyb: 'sp²',
    src: SRC_BASIC,
    note: '硝基按 1 个 N=O + 1 个 N—O 画；共振使两根 N–O 实际等长，此处为教学简化。',
  },
  C7H7Br: {
    name: '溴化苄（苄溴）', formula: 'C₇H₇Br', cls: '卤代烃',
    groups: [
      { name: '苯环', atoms: [0, 1, 2, 3, 4, 5] },
      { name: '碳溴键', atoms: [6, 12] },
    ],
    mw: 171.04, state: 'liquid', color: '#e8d8c8', polarity: '极性', hyb: 'sp³',
    src: SRC_BASIC,
    note: '—CH₂Br 中亚甲基碳为 sp³。',
  },
  C8H8: {
    name: '苯乙烯', formula: 'C₈H₈', cls: '芳香烃',
    groups: [
      { name: '苯环', atoms: [0, 1, 2, 3, 4, 5] },
      { name: '碳碳双键', atoms: [6, 12] },
    ],
    mw: 104.15, state: 'liquid', color: '#f0f0e8', polarity: '弱极性', hyb: 'sp²',
    src: SRC_BASIC,
  },
  C6H5OH: {
    name: '苯酚', formula: 'C₆H₅OH', cls: '酚',
    groups: [
      { name: '苯环', atoms: [0, 1, 2, 3, 4, 5] },
      { name: '羟基', atoms: [0, 6, 12] },
    ],
    mw: 94.11, state: 'solid', color: '#f0e8f0', polarity: '极性', hyb: 'sp²',
    src: SRC_BASIC,
  },
  C6H3Br3O: {
    name: '2,4,6-三溴苯酚', formula: 'C₆H₃Br₃O', cls: '酚',
    groups: [
      { name: '苯环', atoms: [0, 1, 2, 3, 4, 5] },
      { name: '羟基', atoms: [0, 6, 12] },
      { name: '碳溴键', atoms: [1, 7] },
      { name: '碳溴键', atoms: [3, 9] },
      { name: '碳溴键', atoms: [5, 11] },
    ],
    mw: 330.80, state: 'solid', color: '#f4f0e0', polarity: '极性', hyb: 'sp²',
    src: SRC_BASIC,
    note: '苯酚与浓溴水反应的取代产物，Br 占据羟基的邻、对位。',
  },
  C6H5ONa: {
    name: '苯酚钠', formula: 'C₆H₅ONa', cls: '酚盐',
    groups: [
      { name: '苯环', atoms: [0, 1, 2, 3, 4, 5] },
      { name: '碳氧键', atoms: [0, 6] },
    ],
    mw: 116.10, state: 'solid', color: '#f4f0f4', polarity: '极性', hyb: 'sp²',
    src: SRC_BASIC,
    note: '离子型结构单元：Na⁺ 与酚氧负离子之间为离子作用，图中不画共价键，Na 按 Na–O 最近邻距离摆放。',
  },
  C6H5NH2: {
    name: '苯胺', formula: 'C₆H₅NH₂', cls: '胺',
    groups: [
      { name: '苯环', atoms: [0, 1, 2, 3, 4, 5] },
      { name: '氨基', atoms: [11, 12, 13] },
    ],
    mw: 93.13, state: 'liquid', color: '#f0ece0', polarity: '极性', hyb: 'sp²',
    lit: { 'C-N': 140 },
    src: '人教版必修第二册第七章；苯胺 C–N 约 140 pm，取自 NIST CCCBDB / CRC Handbook of Chemistry and Physics 97th ed. 芳胺键长数据。',
  },
  C6H5COOH: {
    name: '苯甲酸', formula: 'C₇H₆O₂', cls: '羧酸',
    groups: [
      { name: '苯环', atoms: [0, 1, 2, 3, 4, 5] },
      { name: '羧基', atoms: [6, 12, 13, 14] },
    ],
    mw: 122.12, state: 'solid', color: '#f4f4f0', polarity: '极性', hyb: 'sp²',
    lit: { 'C-O': 136 },
    src: '人教版必修第二册第七章；羧基 C–OH 约 136 pm，取自 CRC Handbook / Wells《Structural Inorganic Chemistry》5th ed. 羧酸键长数据。',
  },
  C8H6O4: {
    name: '对苯二甲酸', formula: 'C₈H₆O₄', cls: '羧酸',
    groups: [
      { name: '苯环', atoms: [0, 1, 2, 3, 4, 5] },
      { name: '羧基', atoms: [6, 12, 13, 14] },
      { name: '羧基', atoms: [9, 15, 16, 17] },
    ],
    mw: 166.13, state: 'solid', color: '#f4f4f0', polarity: '极性', hyb: 'sp²',
    lit: { 'C-O': 136 },
    src: '人教版选择性必修3 有机化学基础；羧基 C–OH 约 136 pm，取自 CRC Handbook / Wells 羧酸键长数据。',
    note: '两个羧基处于苯环对位；是合成聚酯（PET）的单体。',
  },

  /* ---- 卤代烃 ---- */
  CH3Cl: {
    name: '一氯甲烷', formula: 'CH₃Cl', cls: '卤代烃',
    groups: [{ name: '碳氯键', atoms: [0, 1] }],
    mw: 50.49, state: 'gas', color: '#d8f0d8', polarity: '极性', hyb: 'sp³',
    src: SRC_BASIC,
  },
  C2H5Cl: {
    name: '氯乙烷', formula: 'C₂H₅Cl', cls: '卤代烃',
    groups: [{ name: '碳氯键', atoms: [1, 5] }],
    mw: 64.51, state: 'gas', color: '#d8f0d8', polarity: '极性', hyb: 'sp³',
    src: SRC_BASIC,
  },
  C2H5Br: {
    name: '溴乙烷', formula: 'C₂H₅Br', cls: '卤代烃',
    groups: [{ name: '碳溴键', atoms: [1, 5] }],
    mw: 108.97, state: 'liquid', color: '#e8d8c8', polarity: '极性', hyb: 'sp³',
    src: SRC_BASIC,
  },
  C2H4Br2: {
    name: '1,2-二溴乙烷', formula: 'C₂H₄Br₂', cls: '卤代烃',
    groups: [
      { name: '碳溴键', atoms: [0, 2] },
      { name: '碳溴键', atoms: [1, 5] },
    ],
    mw: 187.86, state: 'liquid', color: '#e8d8c8', polarity: '极性', hyb: 'sp³',
    src: SRC_BASIC,
    note: '乙烯与溴加成的产物；碳链取交叉式附近的锯齿形构象。',
  },
  C2H3Cl: {
    name: '氯乙烯', formula: 'C₂H₃Cl', cls: '卤代烃',
    groups: [
      { name: '碳碳双键', atoms: [0, 1] },
      { name: '碳氯键', atoms: [1, 4] },
    ],
    mw: 62.50, state: 'gas', color: '#d8f0d8', polarity: '极性', hyb: 'sp²',
    src: SRC_BASIC,
    note: '氯原子孤对与双键 p-π 共轭；C–Cl 键比氯乙烷短，模型仍按通用 C–Cl 键长。',
  },
  C3H6Br2: {
    name: '1,2-二溴丙烷', formula: 'C₃H₆Br₂', cls: '卤代烃',
    groups: [
      { name: '碳溴键', atoms: [0, 3] },
      { name: '碳溴键', atoms: [1, 6] },
    ],
    mw: 201.89, state: 'liquid', color: '#e8d8c8', polarity: '极性', hyb: 'sp³',
    src: SRC_BASIC,
  },
};
