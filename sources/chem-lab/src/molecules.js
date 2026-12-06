/**
 * molecules.js — 分子几何库（文献键长 + VSEPR 键角）
 *
 * 全部坐标由 build.js 的构造器按 chemdata.js 的文献值生成，
 * 不是手写坐标。可用 `node scripts/audit-geom.mjs` 审计。
 *
 * 坐标单位 Å。键：[原子索引a, 原子索引b, 键级]
 */
import * as B from './build.js';
import { COVALENT_R } from './chemdata.js';
import { HS_MOLECULES } from './molecules-hs.js';
import { BY_SYM } from './elements.js';

const r4 = (v) => Math.round(v * 10000) / 10000;
/**
 * 文献无键长时的估算：共价半径和（Å）。
 * 优先 Slater 1964 / Clementi–Raimondi 的 COVALENT_R；
 * 查不到就退到 elements.js 的原子半径（覆盖全部 118 种元素）；
 * 都没有才用 150 pm。不同来源的半径口径不完全一致，但比固定 1.5 Å 靠谱得多。
 */
const covPm = (a) => COVALENT_R[a] ?? BY_SYM[a]?.radius ?? 150;
const Lr = (a, b) => (covPm(a) + covPm(b)) / 100;
/** 文献键长（Å）；查不到时按共价半径和估算（原来固定兜底 1.5 Å，对 Na–S、K–S 明显偏短） */
const L = (a, b, order = 1, fallback) => B.lenOf(a, b, order, fallback ?? Lr(a, b));

/* ================================================================ 单质 */
const M = {};

M.H2 = B.linear({ center: 'H', ligands: [['H', 1]] });
M.O2 = B.linear({ center: 'O', ligands: [['O', 2]] });
M.N2 = B.linear({ center: 'N', ligands: [['N', 3]] });
M.Cl2 = B.linear({ center: 'Cl', ligands: [['Cl', 1]] });
M.Br2 = B.linear({ center: 'Br', ligands: [['Br', 1]] });
M.I2 = B.linear({ center: 'I', ligands: [['I', 1]] });
M.F2 = B.linear({ center: 'F', ligands: [['F', 1]] });

/* ================================================================ 氢化物 */
M.H2O = B.bent({ center: 'O', ligands: [['H', 1], ['H', 1]], angle: 104.5 });
M.H2S = B.bent({ center: 'S', ligands: [['H', 1], ['H', 1]], angle: 92 });
M.NH3 = B.pyramidal({ center: 'N', ligands: [['H', 1], ['H', 1], ['H', 1]], angle: 107 });
M.HCl = B.linear({ center: 'Cl', ligands: [['H', 1]] });
M.HF = B.linear({ center: 'F', ligands: [['H', 1]] });
M.HBr = B.linear({ center: 'Br', ligands: [['H', 1]] });
M.HI = B.linear({ center: 'I', ligands: [['H', 1]] });
M.SiH4 = B.tetra({ center: 'Si', ligands: [['H', 1], ['H', 1], ['H', 1], ['H', 1]] });
M.PH3 = B.pyramidal({ center: 'P', ligands: [['H', 1], ['H', 1], ['H', 1]], angle: 93.5 });

/* ================================================================ 碳的氧化物 */
M.CO2 = B.linear({ center: 'C', ligands: [['O', 2], ['O', 2]] });
M.CO = B.linear({ center: 'C', ligands: [['O', 3]] });

/* ================================================================ 氮氧化物 */
M.NO = B.linear({ center: 'N', ligands: [['O', 2]] });
M.NO2 = B.bent({ center: 'N', ligands: [['O', 2], ['O', 2]], angle: 134 });

/* ================================================================ 硫氧化物 */
M.SO2 = B.bent({ center: 'S', ligands: [['O', 2], ['O', 2]], angle: 119 });
M.SO3 = B.trigonal({ center: 'S', ligands: [['O', 2], ['O', 2], ['O', 2]] });

/* ================================================================ 碳氢化合物 */
M.CH4 = B.tetra({ center: 'C', ligands: [['H', 1], ['H', 1], ['H', 1], ['H', 1]] });

/** 乙烯 C₂H₄：平面形，每个 C 为 sp²，C=C 134 pm，C-H 109 pm，键角约 120° */
M.C2H4 = (() => {
  const cc = L('C', 'C', 2);            // 1.34
  const ch = L('C', 'H', 1);            // 1.09
  const z = cc / 2;
  // C-C 沿 z 轴，H 在 xz 平面内，H-C-H 键角约 117°
  const hc = (117 / 2) * Math.PI / 180;
  const hx = ch * Math.sin(hc), hz = ch * Math.cos(hc);
  return {
    atoms: [
      ['C', 0, 0, r4(-z)], ['C', 0, 0, r4(z)],
      ['H', r4(hx), 0, r4(-z - hz)], ['H', r4(-hx), 0, r4(-z - hz)],
      ['H', r4(hx), 0, r4(z + hz)], ['H', r4(-hx), 0, r4(z + hz)],
    ],
    bonds: [[0, 1, 2], [0, 2, 1], [0, 3, 1], [1, 4, 1], [1, 5, 1]],
  };
})();

/** 乙炔 C₂H₂：直线形，每个 C 为 sp，C≡C 120 pm，C-H 106 pm */
M.C2H2 = (() => {
  const cc = L('C', 'C', 3);            // 1.20
  const ch = 1.06;
  const z = cc / 2;
  return {
    atoms: [
      ['C', 0, 0, r4(-z)], ['C', 0, 0, r4(z)],
      ['H', 0, 0, r4(-z - ch)], ['H', 0, 0, r4(z + ch)],
    ],
    bonds: [[0, 1, 3], [0, 2, 1], [1, 3, 1]],
  };
})();

/** 乙烷 C₂H₆：交叉式构象，C-C 154 pm，C-H 109 pm，键角 109.5° */
M.C2H6 = (() => {
  const cc = L('C', 'C', 1);            // 1.54
  const ch = L('C', 'H', 1);            // 1.09
  const z = cc / 2;
  // 四面体角：H 与 C-C 轴的夹角 = 180° - 109.47° = 70.53°
  const th = (70.53 * Math.PI) / 180;
  const ax = ch * Math.sin(th), az = ch * Math.cos(th);
  const atoms = [['C', 0, 0, r4(-z)], ['C', 0, 0, r4(z)]];
  const bonds = [[0, 1, 1]];
  // 第一个 C 的 3 个 H（方位角 0/120/240）
  for (let i = 0; i < 3; i++) {
    const p = (i * 120 * Math.PI) / 180;
    atoms.push(['H', r4(ax * Math.cos(p)), r4(ax * Math.sin(p)), r4(-z - az)]);
    bonds.push([0, atoms.length - 1, 1]);
  }
  // 第二个 C 的 3 个 H（错开 60°，交叉式）
  for (let i = 0; i < 3; i++) {
    const p = ((i * 120 + 60) * Math.PI) / 180;
    atoms.push(['H', r4(ax * Math.cos(p)), r4(ax * Math.sin(p)), r4(z + az)]);
    bonds.push([1, atoms.length - 1, 1]);
  }
  return { atoms, bonds };
})();

/** 乙醇 C₂H₆O：CH₃-CH₂-OH */
M.C2H6O = (() => {
  const cc = L('C', 'C', 1), co = L('C', 'O', 1), ch = L('C', 'H', 1), oh = L('O', 'H', 1);
  const th = (70.53 * Math.PI) / 180;
  const ax = ch * Math.sin(th), az = ch * Math.cos(th);
  const atoms = [['C', 0, 0, 0], ['C', r4(cc), 0, 0]];
  const bonds = [[0, 1, 1]];
  // C0 的 3 个 H（背向 C1）
  for (let i = 0; i < 3; i++) {
    const p = (i * 120 * Math.PI) / 180;
    atoms.push(['H', r4(-az), r4(ax * Math.cos(p)), r4(ax * Math.sin(p))]);
    bonds.push([0, atoms.length - 1, 1]);
  }
  // C1 的 2 个 H + O（朝向 +x）
  const h2 = 109.5 * Math.PI / 180;
  atoms.push(['H', r4(cc + ch * Math.cos(Math.PI - h2) * -1), r4(ch * Math.sin(h2)), 0]);
  bonds.push([1, atoms.length - 1, 1]);
  atoms.push(['H', r4(cc + ch * Math.cos(Math.PI - h2) * -1), r4(-ch * Math.sin(h2)), 0]);
  bonds.push([1, atoms.length - 1, 1]);
  const oc = 109.5 * Math.PI / 180;
  const ox = cc + co * Math.cos(Math.PI - oc), oy = co * Math.sin(Math.PI - oc);
  atoms.push(['O', r4(ox), 0, r4(oy)]);
  bonds.push([1, atoms.length - 1, 1]);
  // O-H
  atoms.push(['H', r4(ox + oh * 0.7), 0, r4(oy + oh * 0.7)]);
  bonds.push([atoms.length - 2, atoms.length - 1, 1]);
  return { atoms, bonds };
})();

/** 一氯甲烷 CH₃Cl：四面体，C-Cl 177 pm */
M.CH3Cl = B.tetra({ center: 'C', ligands: [['Cl', 1], ['H', 1], ['H', 1], ['H', 1]] });

/** 甲醛 CH₂O：平面三角形，C=O 120 pm，C-H 109 pm */
M.CH2O = B.trigonal({ center: 'C', ligands: [['O', 2], ['H', 1], ['H', 1]] });

/** 乙醛 CH₃CHO */
M.CH3CHO = (() => {
  const cc = L('C', 'C', 1), co = L('C', 'O', 2), ch = L('C', 'H', 1);
  const th = (70.53 * Math.PI) / 180;
  const ax = ch * Math.sin(th), az = ch * Math.cos(th);
  const atoms = [['C', 0, 0, 0], ['C', r4(cc), 0, 0]];
  const bonds = [[0, 1, 1]];
  for (let i = 0; i < 3; i++) {
    const p = (i * 120 * Math.PI) / 180;
    atoms.push(['H', r4(-az), r4(ax * Math.cos(p)), r4(ax * Math.sin(p))]);
    bonds.push([0, atoms.length - 1, 1]);
  }
  // C1：sp²，O 与 H 互成 120°
  const a = (120 * Math.PI) / 180;
  atoms.push(['O', r4(cc + co * Math.cos(Math.PI - a)), r4(co * Math.sin(Math.PI - a)), 0]);
  bonds.push([1, atoms.length - 1, 2]);
  atoms.push(['H', r4(cc + ch * Math.cos(Math.PI - a)), r4(-ch * Math.sin(Math.PI - a)), 0]);
  bonds.push([1, atoms.length - 1, 1]);
  return { atoms, bonds };
})();

/** 乙酸 CH₃COOH */
M.CH3COOH = (() => {
  const cc = L('C', 'C', 1), co2 = L('C', 'O', 2), co1 = L('C', 'O', 1), ch = L('C', 'H', 1), oh = L('O', 'H', 1);
  const th = (70.53 * Math.PI) / 180;
  const ax = ch * Math.sin(th), az = ch * Math.cos(th);
  const atoms = [['C', 0, 0, 0], ['C', r4(cc), 0, 0]];
  const bonds = [[0, 1, 1]];
  for (let i = 0; i < 3; i++) {
    const p = (i * 120 * Math.PI) / 180;
    atoms.push(['H', r4(-az), r4(ax * Math.cos(p)), r4(ax * Math.sin(p))]);
    bonds.push([0, atoms.length - 1, 1]);
  }
  const a = (120 * Math.PI) / 180;
  atoms.push(['O', r4(cc + co2 * Math.cos(Math.PI - a)), r4(co2 * Math.sin(Math.PI - a)), 0]);
  bonds.push([1, atoms.length - 1, 2]);
  const ox = cc + co1 * Math.cos(Math.PI - a), oy = -co1 * Math.sin(Math.PI - a);
  atoms.push(['O', r4(ox), r4(oy), 0]);
  bonds.push([1, atoms.length - 1, 1]);
  atoms.push(['H', r4(ox + oh * 0.7), r4(oy - oh * 0.7), 0]);
  bonds.push([atoms.length - 2, atoms.length - 1, 1]);
  return { atoms, bonds };
})();

/** 乙酸钠 CH₃COONa */
M.CH3COONa = (() => {
  const g = M.CH3COOH;
  const atoms = g.atoms.filter((a) => a[0] !== 'H' || g.atoms.indexOf(a) < 7);
  // 去掉羧基上的 H，改成 Na
  const atoms2 = [], bonds2 = [];
  const hIdx = g.atoms.findIndex((a, i) => i >= 7 && a[0] === 'H');
  for (let i = 0; i < g.atoms.length; i++) {
    if (i === hIdx) continue;
    atoms2.push(g.atoms[i]);
  }
  const remap = {};
  let k = 0;
  for (let i = 0; i < g.atoms.length; i++) if (i !== hIdx) remap[i] = k++;
  for (const b of g.bonds) {
    if (b[0] === hIdx || b[1] === hIdx) continue;
    bonds2.push([remap[b[0]], remap[b[1]], b[2]]);
  }
  const o = atoms2.find((a) => a[0] === 'O' && a[2] < -1);
  const no = L('Na', 'O', 1);
  atoms2.push(['Na', r4(o[1] + no * 0.7), r4(o[2] - no * 0.7), 0]);
  bonds2.push([atoms2.indexOf(o), atoms2.length - 1, 1]);
  return { atoms: atoms2, bonds: bonds2 };
})();

/** 1,2-二溴乙烷 C₂H₄Br₂ */
M.C2H4Br2 = (() => {
  const cc = L('C', 'C', 1), cbr = L('C', 'Br', 1), ch = L('C', 'H', 1);
  const z = cc / 2;
  const th = (70.53 * Math.PI) / 180;
  const brA = cbr * Math.sin(th), brZ = cbr * Math.cos(th);
  const hA = ch * Math.sin(th), hZ = ch * Math.cos(th);
  const atoms = [['C', 0, 0, r4(-z)], ['C', 0, 0, r4(z)]];
  const bonds = [[0, 1, 1]];
  // C0：Br 在方位 0°，两个 H 在 120°/240°
  atoms.push(['Br', r4(brA), 0, r4(-z - brZ)]);
  bonds.push([0, atoms.length - 1, 1]);
  for (const deg of [120, 240]) {
    const p = (deg * Math.PI) / 180;
    atoms.push(['H', r4(hA * Math.cos(p)), r4(hA * Math.sin(p)), r4(-z - hZ)]);
    bonds.push([0, atoms.length - 1, 1]);
  }
  // C1：Br 在方位 180°（反式），两个 H 在 60°/300°
  atoms.push(['Br', r4(-brA), 0, r4(z + brZ)]);
  bonds.push([1, atoms.length - 1, 1]);
  for (const deg of [60, 300]) {
    const p = (deg * Math.PI) / 180;
    atoms.push(['H', r4(hA * Math.cos(p)), r4(hA * Math.sin(p)), r4(z + hZ)]);
    bonds.push([1, atoms.length - 1, 1]);
  }
  return { atoms, bonds };
})();

/* ================================================================ 含氧酸 */
M.H2SO4 = (() => {
  // S 为 sp³ 四面体：2 个 =O + 2 个 -OH
  const g = B.tetra({ center: 'S', ligands: [['O', 2], ['O', 2], ['O', 1], ['O', 1]] });
  // 每个 -OH 的 H 沿 O 背离 S 的方向，稍偏转避免共线
  B.placeAway(g, 3, 0, 'H', [0.25, 0.5, 0.1], 1);
  B.placeAway(g, 4, 0, 'H', [-0.25, 0.1, 0.5], 1);
  return g;
})();

M.H2SO3 = (() => {
  const g = B.pyramidal({ center: 'S', ligands: [['O', 2], ['O', 1], ['O', 1]], angle: 106 });
  B.placeAway(g, 2, 0, 'H', [0.3, 0.4, 0.2], 1);
  B.placeAway(g, 3, 0, 'H', [-0.3, 0.4, -0.2], 1);
  return g;
})();

M.H2CO3 = (() => {
  // 碳酸：平面三角形 C，1 个 =O + 2 个 -OH
  const g = B.trigonal({ center: 'C', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  B.placeAway(g, 2, 0, 'H', [0, 0, 0.5], 1);
  B.placeAway(g, 3, 0, 'H', [0, 0, -0.5], 1);
  return g;
})();

M.HNO3 = (() => {
  const g = B.trigonal({ center: 'N', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  B.placeAway(g, 2, 0, 'H', [0, 0, 0.5], 1);
  return g;
})();

M.HClO = (() => {
  const hcl = L('H', 'Cl', 1), clo = L('Cl', 'O', 1);
  // H-Cl-O 键角约 103°
  const a = (103 * Math.PI) / 180;
  return {
    atoms: [['H', 0, 0, 0], ['Cl', r4(hcl), 0, 0], ['O', r4(hcl + clo * Math.cos(Math.PI - a)), r4(clo * Math.sin(Math.PI - a)), 0]],
    bonds: [[0, 1, 1], [1, 2, 1]],
  };
})();

M.H2O2 = (() => {
  // 过氧化氢：O-O 148 pm，H-O-O 键角约 95°，二面角约 111°
  const oo = L('O', 'O', 1), oh = L('O', 'H', 1);
  const ho = (95 * Math.PI) / 180;
  const dih = (111 * Math.PI) / 180;
  const hz = oh * Math.sin(ho), hx = oh * Math.cos(ho);
  return {
    atoms: [
      ['O', 0, 0, r4(-oo / 2)], ['O', 0, 0, r4(oo / 2)],
      ['H', r4(hx), r4(hz * Math.sin(dih / 2)), r4(-oo / 2 - hz * Math.cos(dih / 2))],
      ['H', r4(-hx), r4(-hz * Math.sin(dih / 2)), r4(oo / 2 + hz * Math.cos(dih / 2))],
    ],
    bonds: [[0, 1, 1], [0, 2, 1], [1, 3, 1]],
  };
})();

/* ================================================================ 盐类（离子化合物按结构单元建模） */
/** 氢氧化钠 NaOH：Na⁺ 与 OH⁻ */
M.NaOH = (() => {
  const no = L('Na', 'O', 1), oh = L('O', 'H', 1);
  return {
    atoms: [['Na', 0, 0, 0], ['O', r4(no), 0, 0], ['H', r4(no + oh), 0, 0]],
    bonds: [[0, 1, 1], [1, 2, 1]],
  };
})();

M.KOH = (() => {
  const ko = L('K', 'O', 1), oh = L('O', 'H', 1);
  return {
    atoms: [['K', 0, 0, 0], ['O', r4(ko), 0, 0], ['H', r4(ko + oh), 0, 0]],
    bonds: [[0, 1, 1], [1, 2, 1]],
  };
})();

M.CaOH2 = hydroxide('Ca', 2);
M.MgOH2 = hydroxide('Mg', 2);

/** 金属氢氧化物 M(OH)ₙ：按 M-O 键长 + O-H 键长，n 个 OH 呈八面体/四面体分布 */
function hydroxide(metal, n) {
  const mo = L(metal, 'O', 1), oh = L('O', 'H', 1);
  const dirs = n === 1
    ? [[1, 0, 0]]
    : n === 2
      ? [[1, 0, 0], [-1, 0, 0]]
      : n === 3
        ? [[1, 0, 0], [-0.5, 0.866, 0], [-0.5, -0.866, 0]]
        : [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
  const atoms = [[metal, 0, 0, 0]];
  const bonds = [];
  for (const d of dirs) {
    atoms.push(['O', r4(d[0] * mo), r4(d[1] * mo), r4(d[2] * mo)]);
    const oi = atoms.length - 1;
    bonds.push([0, oi, 1]);
    atoms.push(['H', r4(d[0] * (mo + oh)), r4(d[1] * (mo + oh)), r4(d[2] * (mo + oh))]);
    bonds.push([oi, atoms.length - 1, 1]);
  }
  return { atoms, bonds };
}
M.CuOH2 = hydroxide('Cu', 2);
M.FeOH2 = hydroxide('Fe', 2);
M.FeOH3 = hydroxide('Fe', 3);
M.AlOH3 = hydroxide('Al', 3);

/* ================================================================ 碳酸盐 / 硫酸盐 / 硝酸盐 */
/**
 * 碳酸根 CO₃²⁻（平面三角形）+ 阳离子
 * 阳离子放在两个单键 O 背离 C 的方向（螯合式），距离取文献 M-O 键长
 */
function carbonate(metal, nMetal) {
  const g = B.trigonal({ center: 'C', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  if (nMetal === 1) {
    // 单阳离子：位于两个单键 O 的角平分线外侧，到两个 O 等距
    B.placeBisect(g, 2, 3, metal, [0, 0, 1], 1);
  } else {
    B.placeAway(g, 2, 0, metal, [0.2, 0.3, 0.7], 1);
    B.placeAway(g, 3, 0, metal, [-0.2, -0.3, -0.7], 1);
  }
  return g;
}
M.Na2CO3 = carbonate('Na', 2);
M.CaCO3 = carbonate('Ca', 1);
M.BaCO3 = carbonate('Ba', 1);

M.NaHCO3 = (() => {
  const g = B.trigonal({ center: 'C', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  B.placeAway(g, 2, 0, 'H', [0, 0, 0.5], 1);          // 碳酸氢根的 H
  B.placeAway(g, 3, 0, 'Na', [0, 0, -0.6], 1);        // Na 配在另一个 O 上
  return g;
})();

/**
 * 硫酸根 SO₄²⁻（四面体）+ 阳离子
 * 阳离子配在两个单键 O 的外侧
 */
function sulfate(metal, nMetal) {
  const g = B.tetra({ center: 'S', ligands: [['O', 2], ['O', 2], ['O', 1], ['O', 1]] });
  if (nMetal === 1) {
    B.placeBisect(g, 3, 4, metal, [0, 0, 1], 1);
  } else {
    B.placeAway(g, 3, 0, metal, [0.3, 0.3, -0.2], 1);
    B.placeAway(g, 4, 0, metal, [-0.3, -0.3, 0.2], 1);
  }
  return g;
}
M.Na2SO4 = sulfate('Na', 2);
M.K2SO4 = sulfate('K', 2);
M.CuSO4 = sulfate('Cu', 1);
M.ZnSO4 = sulfate('Zn', 1);
M.MgSO4 = sulfate('Mg', 1);
M.MnSO4 = sulfate('Mn', 1);
M.FeSO4 = sulfate('Fe', 1);
M.CaSO4 = sulfate('Ca', 1);
M.BaSO4 = sulfate('Ba', 1);

/**
 * 硫酸铝 Al₂(SO₄)₃：2 个 Al³⁺ + 3 个 SO₄²⁻
 *
 * 结构：中间一个硫酸根桥联两个 Al，每个 Al 再配一个端位硫酸根。
 * 即 端位SO₄ —Al— 桥SO₄ —Al— 端位SO₄
 */
M.Al2SO43 = (() => {
  const frag = B.tetra({ center: 'S', ligands: [['O', 2], ['O', 2], ['O', 1], ['O', 1]] });
  const alo = L('Al', 'O', 1);

  // 桥联硫酸根放原点，两个单键 O（索引 3、4）各接一个 Al
  const g = B.transform(frag, 0, [0, 0, 0], [0, 0, 1]);
  const al1 = B.placeAway(g, 3, 0, 'Al', [0.25, 0.25, 0.1], 1);
  const al2 = B.placeAway(g, 4, 0, 'Al', [-0.25, -0.25, -0.1], 1);

  // 每个 Al 在背离桥联 S 的方向再接一个端位硫酸根
  for (const [alIdx, tilt] of [[al1, [0.3, 0.2, 0.35]], [al2, [-0.3, -0.2, -0.35]]]) {
    const A = g.atoms[alIdx], S0 = g.atoms[0];
    const dir = [A[1] - S0[1] + tilt[0], A[2] - S0[2] + tilt[1], A[3] - S0[3] + tilt[2]];
    const len = Math.hypot(...dir);
    const u = dir.map((v) => v / len);
    const target = [A[1] + u[0] * alo, A[2] + u[1] * alo, A[3] + u[2] * alo];
    // 端位硫酸根：让它的某个单键 O 落在 target，且整根背离 Al
    const O3 = frag.atoms[3], S = frag.atoms[0];
    const refDir = [S[1] - O3[1], S[2] - O3[2], S[3] - O3[3]];
    const t = B.transform(frag, 3, target, u, refDir);
    const base = g.atoms.length;
    for (const a of t.atoms) g.atoms.push(a);
    for (const b of t.bonds) g.bonds.push([b[0] + base, b[1] + base, b[2]]);
    g.bonds.push([alIdx, base + 3, 1]);   // Al—配位 O
  }
  return g;
})();

/**
 * 硝酸盐 M(NO₃)ₙ：1 个金属阳离子 + n 个硝酸根，硝酸根以单键 O 配位到金属
 *
 * 硝酸根是平面三角形（N 为中心，1 个 N=O 双键 + 2 个 N–O 单键）。
 * 配位用单键 O（索引 2），其余原子沿「金属 → 硝酸根」方向展开。
 *
 * @param metal 金属元素符号
 * @param n     硝酸根个数（= 金属化合价）
 */
function nitrate(metal, n) {
  const frag = B.trigonal({ center: 'N', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  // 片段自身坐标系里，「配位 O → N」的方向；变换后要对齐到「金属 → 远端」
  const O2 = frag.atoms[2], N0 = frag.atoms[0];
  const refDir = [N0[1] - O2[1], N0[2] - O2[2], N0[3] - O2[3]];
  const mo = L(metal, 'O', 1);

  const atoms = [[metal, 0, 0, 0]];
  const bonds = [];
  // n 个硝酸根的配位方向：避开 z 轴（视图里分子沿 z 排布，z 向排开会和排布轴重合）
  const dirs = n === 1 ? [[1, 0, 0.35]]
    : n === 2 ? [[1, 0, 0.3], [-1, 0, -0.3]]
    : n === 3 ? [[1, 0, 0.2], [-0.5, 0.866, -0.2], [-0.5, -0.866, 0.2]]
    : [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];

  for (const dir of dirs) {
    const len = Math.hypot(...dir);
    const u = dir.map((v) => v / len);
    // 配位 O 落在金属外侧 mo 处
    const target = [u[0] * mo, u[1] * mo, u[2] * mo];
    const g = B.transform(frag, 2, target, u, refDir);
    const base = atoms.length;
    for (const a of g.atoms) atoms.push(a);
    for (const b of g.bonds) bonds.push([b[0] + base, b[1] + base, b[2]]);
    bonds.push([0, base + 2, 1]);   // 金属—配位 O
  }
  return { atoms, bonds };
}
M.AgNO3 = nitrate('Ag', 1);
M.KNO3 = nitrate('K', 1);
M.CuNO32 = nitrate('Cu', 2);
M.FeNO33 = nitrate('Fe', 3);

/* ================================================================ 氯酸盐 / 高锰酸盐 */
M.KClO3 = (() => {
  const g = B.pyramidal({ center: 'Cl', ligands: [['O', 2], ['O', 2], ['O', 1]], angle: 106 });
  B.placeAway(g, 3, 0, 'K', [0, 0.4, 0.3], 1);
  return g;
})();

M.KMnO4 = (() => {
  const g = B.tetra({ center: 'Mn', ligands: [['O', 2], ['O', 2], ['O', 2], ['O', 2]] });
  B.placeAway(g, 1, 0, 'K', [0.2, 0.2, 0.2], 1);
  return g;
})();

M.K2MnO4 = (() => {
  const g = B.tetra({ center: 'Mn', ligands: [['O', 2], ['O', 2], ['O', 2], ['O', 1]] });
  B.placeAway(g, 3, 0, 'K', [0.3, 0.2, -0.2], 1);
  B.placeAway(g, 1, 0, 'K', [-0.2, 0.3, 0.3], 1);
  return g;
})();

M.NaClO = (() => {
  // Na⁺—Cl—O⁻：Na 与 O 相连（次氯酸钠是离子化合物 Na⁺ClO⁻）
  const no = L('Na', 'O', 1), clo = L('Cl', 'O', 1);
  return {
    atoms: [['Na', 0, 0, 0], ['O', r4(no), 0, 0], ['Cl', r4(no + clo), 0, 0]],
    bonds: [[0, 1, 1], [1, 2, 1]],
  };
})();

/* ================================================================ 硅酸盐 */
/*
 * 偏硅酸根 SiO₃²⁻ / 偏硅酸 H₂SiO₃：Si 周围 3 个 O，平面三角形
 * （1 个 Si=O 双键 + 2 个 Si–O 单键），不是四面体 SiO₄
 */
M.Na2SiO3 = (() => {
  const g = B.trigonal({ center: 'Si', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  B.placeAway(g, 2, 0, 'Na', [0.3, 0.2, 0.5], 1);
  B.placeAway(g, 3, 0, 'Na', [-0.3, -0.2, 0.5], 1);
  return g;
})();

M.H2SiO3 = (() => {
  // H₂SiO₃ = SiO(OH)₂：两个单键 O 各带一个 H
  const g = B.trigonal({ center: 'Si', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  B.placeAway(g, 2, 0, 'H', [0.2, 0.2, 0.5], 1);
  B.placeAway(g, 3, 0, 'H', [-0.2, -0.2, 0.5], 1);
  return g;
})();

M.SiO2 = B.linear({ center: 'Si', ligands: [['O', 2], ['O', 2]] });

M.NaAlO2 = (() => {
  const g = B.linear({ center: 'Al', ligands: [['O', 2], ['O', 2]] });
  B.placeAway(g, 1, 0, 'Na', [0.3, 0.7, 0.2], 1);
  return g;
})();

/* ================================================================ 金属氧化物 */
M.MgO = B.linear({ center: 'Mg', ligands: [['O', 2]] });
M.CaO = B.linear({ center: 'Ca', ligands: [['O', 2]] });
M.CuO = B.linear({ center: 'Cu', ligands: [['O', 2]] });
M.ZnO = B.linear({ center: 'Zn', ligands: [['O', 2]] });
M.MnO2 = B.linear({ center: 'Mn', ligands: [['O', 2], ['O', 2]] });

M.Na2O = (() => {
  const no = L('Na', 'O', 1);
  const a = (109.5 / 2) * Math.PI / 180;
  return {
    atoms: [['O', 0, 0, 0], ['Na', r4(no * Math.sin(a)), r4(no * Math.cos(a)), 0], ['Na', r4(-no * Math.sin(a)), r4(no * Math.cos(a)), 0]],
    bonds: [[0, 1, 1], [0, 2, 1]],
  };
})();

M.Na2O2 = (() => {
  const oo = L('O', 'O', 1), no = L('Na', 'O', 1);
  // Na 在 O-O 键两侧，不共线（避免重叠）
  const a = (60 * Math.PI) / 180;
  return {
    atoms: [
      ['O', 0, 0, r4(-oo / 2)], ['O', 0, 0, r4(oo / 2)],
      ['Na', r4(no * Math.sin(a)), r4(-no * Math.cos(a) * 0.4), r4(-oo / 2)],
      ['Na', r4(-no * Math.sin(a)), r4(no * Math.cos(a) * 0.4), r4(oo / 2)],
    ],
    bonds: [[0, 1, 1], [0, 2, 1], [1, 3, 1]],
  };
})();

/** 三氧化二铝 Al₂O₃：按结构单元建模，2 个 Al 共用 3 个 O（Al 八面体配位的片段） */
M.Al2O3 = (() => {
  // 3 个 O 呈平面三角形，2 个 Al 分别在平面上方和下方，各与 3 个 O 等距
  const ao = L('Al', 'O', 1);
  const atoms = [];
  const bonds = [];
  // O 位于半径 ro 的圆上，Al 在 ±h 处（使 Al-O = ao）
  // 几何：Al 在 (0,0,h)，O 在 (ro,0,0)，ro² + h² = ao²
  // 取 O 间距合理：ro = 1.30
  const ro = 1.30;
  const h = Math.sqrt(Math.max(0.01, ao * ao - ro * ro));
  for (let i = 0; i < 3; i++) {
    const th = (i * 120 * Math.PI) / 180;
    atoms.push(['O', r4(ro * Math.cos(th)), r4(ro * Math.sin(th)), 0]);
  }
  atoms.push(['Al', 0, 0, r4(h)]);
  atoms.push(['Al', 0, 0, r4(-h)]);
  for (let i = 0; i < 3; i++) { bonds.push([i, 3, 1]); bonds.push([i, 4, 1]); }
  return { atoms, bonds };
})();

/** 三氧化二铁 Fe₂O₃：结构同 Al₂O₃ */
M.Fe2O3 = (() => {
  const fo = L('Fe', 'O', 1);
  const atoms = [], bonds = [];
  const ro = 1.40;
  const h = Math.sqrt(Math.max(0.01, fo * fo - ro * ro));
  for (let i = 0; i < 3; i++) {
    const th = (i * 120 * Math.PI) / 180;
    atoms.push(['O', r4(ro * Math.cos(th)), r4(ro * Math.sin(th)), 0]);
  }
  atoms.push(['Fe', 0, 0, r4(h)]);
  atoms.push(['Fe', 0, 0, r4(-h)]);
  for (let i = 0; i < 3; i++) { bonds.push([i, 3, 1]); bonds.push([i, 4, 1]); }
  return { atoms, bonds };
})();

/** 四氧化三铁 Fe₃O₄：按结构单元建模，1 个 Fe 居中 + 2 个 Fe 在外 */
M.Fe3O4 = (() => {
  const fo = L('Fe', 'O', 1);
  const atoms = [['Fe', 0, 0, 0]];
  const bonds = [];
  // 4 个 O 呈四面体围绕中心 Fe
  const dirs = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
  for (const d of dirs) {
    const n = Math.hypot(...d);
    atoms.push(['O', r4((d[0] / n) * fo), r4((d[1] / n) * fo), r4((d[2] / n) * fo)]);
    bonds.push([0, atoms.length - 1, 1]);
  }
  // 另外 2 个 Fe 接在两个 O 的外侧
  B.placeAway({ atoms, bonds }, 1, 0, 'Fe', [0.2, 0.2, 0.2], 1);
  B.placeAway({ atoms, bonds }, 4, 0, 'Fe', [-0.2, -0.2, 0.2], 1);
  return { atoms, bonds };
})();

/* ================================================================ 金属卤化物 */
M.NaCl = B.linear({ center: 'Na', ligands: [['Cl', 1]] });
M.KCl = B.linear({ center: 'K', ligands: [['Cl', 1]] });
M.NaBr = B.linear({ center: 'Na', ligands: [['Br', 1]] });
M.KBr = B.linear({ center: 'K', ligands: [['Br', 1]] });
M.NaI = B.linear({ center: 'Na', ligands: [['I', 1]] });
M.KI = B.linear({ center: 'K', ligands: [['I', 1]] });
M.AgCl = B.linear({ center: 'Ag', ligands: [['Cl', 1]] });
M.AgBr = B.linear({ center: 'Ag', ligands: [['Br', 1]] });
M.AgI = B.linear({ center: 'Ag', ligands: [['I', 1]] });

M.MgCl2 = B.linear({ center: 'Mg', ligands: [['Cl', 1], ['Cl', 1]] });
M.CaCl2 = B.linear({ center: 'Ca', ligands: [['Cl', 1], ['Cl', 1]] });
M.BaCl2 = B.linear({ center: 'Ba', ligands: [['Cl', 1], ['Cl', 1]] });
M.ZnCl2 = B.linear({ center: 'Zn', ligands: [['Cl', 1], ['Cl', 1]] });
M.CuCl2 = B.linear({ center: 'Cu', ligands: [['Cl', 1], ['Cl', 1]] });
M.MnCl2 = B.linear({ center: 'Mn', ligands: [['Cl', 1], ['Cl', 1]] });
M.FeCl2 = B.linear({ center: 'Fe', ligands: [['Cl', 1], ['Cl', 1]] });

/** AlCl₃：平面三角形（单体），Al-Cl 206 pm */
M.AlCl3 = B.trigonal({ center: 'Al', ligands: [['Cl', 1], ['Cl', 1], ['Cl', 1]] });
/** FeCl₃：平面三角形（单体） */
M.FeCl3 = B.trigonal({ center: 'Fe', ligands: [['Cl', 1], ['Cl', 1], ['Cl', 1]] });

/* ================================================================ 硫化物 */
M.FeS = B.linear({ center: 'Fe', ligands: [['S', 2]] });
M.CuS = B.linear({ center: 'Cu', ligands: [['S', 2]] });
M.Na2S = (() => {
  const ns = L('Na', 'S', 1);
  const a = (109.5 / 2) * Math.PI / 180;
  return {
    atoms: [['S', 0, 0, 0], ['Na', r4(ns * Math.sin(a)), r4(ns * Math.cos(a)), 0], ['Na', r4(-ns * Math.sin(a)), r4(ns * Math.cos(a)), 0]],
    bonds: [[0, 1, 1], [0, 2, 1]],
  };
})();

/* ================================================================ 碳化物 / 硫氰酸盐 */
M.CaC2 = (() => {
  const cac = L('Ca', 'C', 1), cc = L('C', 'C', 3);
  return {
    atoms: [['Ca', 0, 0, 0], ['C', r4(cac), 0, 0], ['C', r4(cac + cc), 0, 0]],
    bonds: [[0, 1, 1], [1, 2, 3]],
  };
})();

/**
 * 硫氰酸盐 M(SCN)ₙ：1 个金属阳离子 + n 个硫氰酸根
 *
 * 硫氰酸根 SCN⁻ 是直线形：S–C 182 pm，C≡N 116 pm。
 * 金属与 S 配位（KSCN、Fe(SCN)₃ 均为 S 端配位）。
 *
 * @param metal 金属元素符号
 * @param n     硫氰酸根个数（= 金属化合价）
 */
function thiocyanate(metal, n) {
  const sc = L('S', 'C', 1), cn = L('C', 'N', 3);
  // 片段：S 在原点，C、N 沿 +x（refDir = +x）
  const frag = {
    atoms: [['S', 0, 0, 0], ['C', r4(sc), 0, 0], ['N', r4(sc + cn), 0, 0]],
    bonds: [[0, 1, 1], [1, 2, 3]],
  };
  const ms = L(metal, 'S', 1);

  const atoms = [[metal, 0, 0, 0]];
  const bonds = [];
  const dirs = n === 1 ? [[1, 0, 0.35]]
    : n === 2 ? [[1, 0, 0.3], [-1, 0, -0.3]]
    : n === 3 ? [[1, 0, 0.2], [-0.5, 0.866, -0.2], [-0.5, -0.866, 0.2]]
    : [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];

  for (const dir of dirs) {
    const len = Math.hypot(...dir);
    const u = dir.map((v) => v / len);
    const target = [u[0] * ms, u[1] * ms, u[2] * ms];
    const g = B.transform(frag, 0, target, u, [1, 0, 0]);
    const base = atoms.length;
    for (const a of g.atoms) atoms.push(a);
    for (const b of g.bonds) bonds.push([b[0] + base, b[1] + base, b[2]]);
    bonds.push([0, base, 1]);   // 金属—S
  }
  return { atoms, bonds };
}
M.KSCN = thiocyanate('K', 1);
M.FeSCN = thiocyanate('Fe', 3);

/* ================================================================ 铵盐 */
/**
 * 氯化铵 NH₄Cl：NH₄⁺ 四面体 + Cl⁻
 * N 与 Cl 之间是离子作用，不形成共价键，所以不给它们连键
 */
M.NH4Cl = (() => {
  const g = B.tetra({ center: 'N', ligands: [['H', 1], ['H', 1], ['H', 1], ['H', 1]] });
  // Cl⁻ 放在 NH₄⁺ 的一侧，距离取离子半径和的近似
  g.atoms.push(['Cl', 0, 0, 3.2]);
  return g;   // 无 N-Cl 键
})();

/**
 * 氨水 NH₃·H₂O：按 NH₄⁺ + OH⁻ 建模
 *
 * 「NH₃·H₂O」是旧式写法。氨水里的实际情况是：大部分 NH₃ 以分子形式水合存在，
 * 只有约 1% 电离成 NH₄⁺ 和 OH⁻——这正是氨水显弱碱性的原因。
 * 这里画成 NH₄⁺ 与 OH⁻ 的离子对，是为了让「显碱性」这件事在画面上看得见。
 *
 * N 与 O 之间是静电作用 / 氢键，不是共价键，所以不给它们连键——
 * 与上面 NH₄Cl 的处理一致（画了 N—O 键就等于教错）。
 * N···O 间距取 2.9 Å：N—H···O 氢键的典型距离在 2.7~3.0 Å。
 */
M.NH3H2O = (() => {
  const g = B.tetra({ center: 'N', ligands: [['H', 1], ['H', 1], ['H', 1], ['H', 1]] });
  const oh = L('O', 'H', 1);
  const oi = g.atoms.length;
  g.atoms.push(['O', 0, 0, 2.9]);
  g.atoms.push(['H', 0, 0, r4(2.9 + oh)]);
  g.bonds.push([oi, oi + 1, 1]);   // 只连 O—H，不连 N—O
  return g;
})();

/**
 * 硫酸铵 (NH₄)₂SO₄：SO₄²⁻ 四面体 + 2 个 NH₄⁺
 * 同样，NH₄⁺ 与 SO₄²⁻ 之间是离子作用，不连键
 */
M.NH42SO4 = (() => {
  const g = B.tetra({ center: 'S', ligands: [['O', 2], ['O', 2], ['O', 1], ['O', 1]] });
  const nh = L('N', 'H', 1);
  const dirs = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
  // 2 个 NH₄⁺ 放在两个单键 O 的外侧
  [[3, [0.3, 0.3, 0.3]], [4, [-0.3, -0.3, -0.3]]].forEach(([oi, tilt]) => {
    const o = g.atoms[oi];
    const d = Math.hypot(o[1], o[2], o[3]);
    const dist = 3.0;   // O 与 N 的离子间距
    const k = (d + dist) / d;
    const ni = g.atoms.length;
    g.atoms.push(['N', r4(o[1] * k + tilt[0]), r4(o[2] * k + tilt[1]), r4(o[3] * k + tilt[2])]);
    for (const dd of dirs) {
      const n = Math.hypot(...dd);
      g.atoms.push(['H', r4(g.atoms[ni][1] + (dd[0] / n) * nh), r4(g.atoms[ni][2] + (dd[1] / n) * nh), r4(g.atoms[ni][3] + (dd[2] / n) * nh)]);
      g.bonds.push([ni, g.atoms.length - 1, 1]);
    }
  });
  return g;
})();

/* ================================================================ 五氧化二磷 */
/**
 * P₂O₅（实际分子为 P₄O₁₀，此处按 P₂O₅ 计量单元建模）
 * P—O—P 桥氧 + 每个 P 的 2 个端氧（=O）
 * P-O 163 pm，P=O 150 pm，P-O-P 键角约 130°
 */
M.P2O5 = (() => {
  const po = L('P', 'O', 1);          // 桥氧 P—O—P 的 P-O 键长 1.63 Å
  const pop = 130;                     // P-O-P 键角
  const half = ((pop / 2) * Math.PI) / 180;
  // 桥氧在原点，两个 P 对称分布在 ±z 方向
  // P-O 距离 = po 是斜边，z 分量 = po·cos(half)，x 分量 = po·sin(half)
  // 为了让两个 P 不共线重叠，桥氧略微偏离 z 轴：让 P-O 连线与 z 轴成 half 角
  const pz = po * Math.cos(half);      // 0.689
  const px = po * Math.sin(half);      // 1.477
  const atoms = [
    ['P', r4(px), 0, r4(-pz)],
    ['P', r4(px), 0, r4(pz)],
    ['O', 0, 0, 0],
  ];
  const bonds = [[0, 2, 1], [1, 2, 1]];
  const mol = { atoms, bonds };
  // 每个 P 的 2 个端氧（=O）：沿远离桥氧的方向，P=O 150 pm
  B.place(mol, 0, 'O', [1, 0.5, -0.6], 2);
  B.place(mol, 0, 'O', [0.6, -0.8, -0.6], 2);
  B.place(mol, 1, 'O', [1, 0.5, 0.6], 2);
  B.place(mol, 1, 'O', [0.6, -0.8, 0.6], 2);
  return mol;
})();

/* ================================================================ 扩充：20 种新元素
 * 覆盖 F / Li / B / Cr / Ti / Sn / Ni / Co / Cd / Cs / Sr / W / Mo / V / Se / As / Bi / Xe / Au / Pt
 *
 * 键长取 chemdata.js 的文献值；查不到的按共价半径和估算，audit-geom 会把它们列在
 * 「无文献值的键」里供人工判断——不编造文献值。
 *
 * 抽象说明（与 Al₂O₃ / Fe₂O₃ 同一套做法）：氧化物按「结构单元」建模，
 * 不画真实晶格；金属单质不给几何，由 geomOf 走单原子兜底。
 */

/** 碱金属氧化物 M₂O：O 居中，两个 M 夹角 109.5°（与 Na₂O 同构） */
function oxide2(metal) {
  const mo = L(metal, 'O', 1);
  const a = ((109.5 / 2) * Math.PI) / 180;
  return {
    atoms: [
      ['O', 0, 0, 0],
      [metal, r4(mo * Math.sin(a)), r4(mo * Math.cos(a)), 0],
      [metal, r4(-mo * Math.sin(a)), r4(mo * Math.cos(a)), 0],
    ],
    bonds: [[0, 1, 1], [0, 2, 1]],
  };
}

/**
 * 三氧化二物 M₂O₃：3 个 O 呈平面三角形，2 个 M 在平面上方和下方，各与 3 个 O 等距。
 * ro = O 到中心的距离，必须小于 M—O 键长，否则 h 会被夹到 0.1 Å 变成重叠。
 */
function sesquioxide(metal, ro) {
  const mo = L(metal, 'O', 1);
  const h = Math.sqrt(Math.max(0.01, mo * mo - ro * ro));
  const atoms = [], bonds = [];
  for (let i = 0; i < 3; i++) {
    const th = (i * 120 * Math.PI) / 180;
    atoms.push(['O', r4(ro * Math.cos(th)), r4(ro * Math.sin(th)), 0]);
  }
  atoms.push([metal, 0, 0, r4(h)]);
  atoms.push([metal, 0, 0, r4(-h)]);
  for (let i = 0; i < 3; i++) { bonds.push([i, 3, 1]); bonds.push([i, 4, 1]); }
  return { atoms, bonds };
}

M.NaF = B.linear({ center: 'Na', ligands: [['F', 1]] });

M.Li2O = oxide2('Li');
M.LiOH = hydroxide('Li', 1);
M.CsOH = hydroxide('Cs', 1);

M.B2O3 = sesquioxide('B', 1.05);
M.Cr2O3 = sesquioxide('Cr', 1.40);
M.As2O3 = sesquioxide('As', 1.35);
M.Bi2O3 = sesquioxide('Bi', 1.50);

/** 硼酸 H₃BO₃：B 为 sp² 平面三角形，3 个 —OH 互成 120°，B—O—H 约 113°，整体共面 */
M.H3BO3 = (() => {
  const bo = L('B', 'O', 1), oh = L('O', 'H', 1);
  const turn = Math.PI - (113 * Math.PI) / 180;   // O→H 相对 O→B 要转过的角度
  const atoms = [['B', 0, 0, 0]], bonds = [];
  for (let i = 0; i < 3; i++) {
    const th = (i * 120 * Math.PI) / 180;
    const ox = bo * Math.cos(th), oy = bo * Math.sin(th);
    atoms.push(['O', r4(ox), r4(oy), 0]);
    bonds.push([0, atoms.length - 1, 1]);
    // O→B 的单位向量 e 与切向单位向量 t，把 e 转过 turn 角得到 O→H 方向
    const ex = -Math.cos(th), ey = -Math.sin(th);
    const tx = -Math.sin(th), ty = Math.cos(th);
    const hx = ex * Math.cos(turn) + tx * Math.sin(turn);
    const hy = ey * Math.cos(turn) + ty * Math.sin(turn);
    atoms.push(['H', r4(ox + hx * oh), r4(oy + hy * oh), 0]);
    bonds.push([atoms.length - 2, atoms.length - 1, 1]);
  }
  return { atoms, bonds };
})();

M.CrCl3 = B.trigonal({ center: 'Cr', ligands: [['Cl', 1], ['Cl', 1], ['Cl', 1]] });
M.TiO2 = B.linear({ center: 'Ti', ligands: [['O', 2], ['O', 2]] });
M.SnO2 = B.linear({ center: 'Sn', ligands: [['O', 2], ['O', 2]] });
M.SnCl2 = B.linear({ center: 'Sn', ligands: [['Cl', 1], ['Cl', 1]] });
M.NiO = B.linear({ center: 'Ni', ligands: [['O', 2]] });
M.NiCl2 = B.linear({ center: 'Ni', ligands: [['Cl', 1], ['Cl', 1]] });
M.CoCl2 = B.linear({ center: 'Co', ligands: [['Cl', 1], ['Cl', 1]] });
M.CdCl2 = B.linear({ center: 'Cd', ligands: [['Cl', 1], ['Cl', 1]] });
M.CdS = B.linear({ center: 'Cd', ligands: [['S', 2]] });
M.SrO = B.linear({ center: 'Sr', ligands: [['O', 2]] });
M.SrOH2 = hydroxide('Sr', 2);
M.SrCO3 = carbonate('Sr', 1);
M.AuCl3 = B.trigonal({ center: 'Au', ligands: [['Cl', 1], ['Cl', 1], ['Cl', 1]] });
M.PtO2 = B.linear({ center: 'Pt', ligands: [['O', 2], ['O', 2]] });

/** 四氧化三钴 Co₃O₄：结构同 Fe₃O₄（1 个 Co 居中 + 4 个 O 四面体 + 2 个 Co 在外） */
M.Co3O4 = (() => {
  const co = L('Co', 'O', 1);
  const atoms = [['Co', 0, 0, 0]];
  const bonds = [];
  const dirs = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
  for (const d of dirs) {
    const n = Math.hypot(...d);
    atoms.push(['O', r4((d[0] / n) * co), r4((d[1] / n) * co), r4((d[2] / n) * co)]);
    bonds.push([0, atoms.length - 1, 1]);
  }
  const mol = { atoms, bonds };
  B.placeAway(mol, 1, 0, 'Co', [0.2, 0.2, 0.2], 1);
  B.placeAway(mol, 4, 0, 'Co', [-0.2, -0.2, 0.2], 1);
  return mol;
})();

/* 高价氧化物：按「端位 M=O」的分子式单元建模（真实 WO₃ / MoO₃ 是桥氧网络） */
M.WO3 = B.trigonal({ center: 'W', ligands: [['O', 2], ['O', 2], ['O', 2]] });
M.MoO3 = B.trigonal({ center: 'Mo', ligands: [['O', 2], ['O', 2], ['O', 2]] });

/**
 * 五氧化二钒 V₂O₅：2 个 V + 5 个 O。
 * 结构：1 个桥氧 V—O—V，每个 V 再带 1 个端位 V=O 和 1 个端位 V—O（合计 1+2+2 = 5）。
 * 桥氧键角取 140°，两个 V 放在 +x 一侧，避免与 z 轴排布的分子重叠。
 */
M.V2O5 = (() => {
  const vo = L('V', 'O', 1);
  const half = ((140 / 2) * Math.PI) / 180;
  // 角平分线沿 +x：V 在 (d·cos(half), 0, ±d·sin(half))
  // 这样 |O—V| = d、V—O—V 夹角 = 2·half = 140°、V—V 距离 = 2d·sin(half) ≈ 3.35 Å
  // （sin / cos 用反的话 V—V 只有 1.2 Å，两个 V 会重叠）
  const vx = vo * Math.cos(half), vz = vo * Math.sin(half);
  const mol = {
    atoms: [
      ['V', r4(vx), 0, r4(-vz)],
      ['V', r4(vx), 0, r4(vz)],
      ['O', 0, 0, 0],
    ],
    bonds: [[0, 2, 1], [1, 2, 1]],
  };
  B.place(mol, 0, 'O', [1, 0.5, -0.6], 2);
  B.place(mol, 0, 'O', [0.6, -0.8, -0.6], 1);
  B.place(mol, 1, 'O', [1, 0.5, 0.6], 2);
  B.place(mol, 1, 'O', [0.6, -0.8, 0.6], 1);
  return mol;
})();

M.SeO2 = B.bent({ center: 'Se', ligands: [['O', 2], ['O', 2]], angle: 119 });
M.H2Se = B.bent({ center: 'Se', ligands: [['H', 1], ['H', 1]], angle: 91 });
M.AsCl3 = B.pyramidal({ center: 'As', ligands: [['Cl', 1], ['Cl', 1], ['Cl', 1]], angle: 98 });
M.BiCl3 = B.pyramidal({ center: 'Bi', ligands: [['Cl', 1], ['Cl', 1], ['Cl', 1]], angle: 93 });

/* 氙的氟化物：1962 年巴特利特之后被证实的一类反应，超出高中范畴但值得收录 */
M.XeF2 = B.linear({ center: 'Xe', ligands: [['F', 1], ['F', 1]] });          // sp³d，直线形
M.XeF4 = B.square({ center: 'Xe', ligands: [['F', 1], ['F', 1], ['F', 1], ['F', 1]] });   // sp³d²，平面正方形
/** XeF₆：sp³d² 孤电子对占一个八面体顶点 → 变形八面体；这里按正八面体建模 */
M.XeF6 = (() => {
  const xf = L('Xe', 'F', 1);
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const atoms = [['Xe', 0, 0, 0]];
  const bonds = [];
  for (const d of dirs) {
    atoms.push(['F', r4(d[0] * xf), r4(d[1] * xf), r4(d[2] * xf)]);
    bonds.push([0, atoms.length - 1, 1]);
  }
  return { atoms, bonds };
})();

/* 高中补充几何（molecules-hs.js）：补齐 11 个原先没有几何的物质 + 课本新增物质 */
Object.assign(M, HS_MOLECULES);

export const MOLECULES = M;
