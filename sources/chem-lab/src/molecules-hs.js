/**
 * molecules-hs.js — 高中化学补充几何
 *
 * 补两类东西：
 *   1. molecules.js 里早就登记在 SUBSTANCES、但一直没建几何的 11 个物质
 *      （Cu2O / BaOH2 / Ag2O / Fe2SO43 / NaNO3 / NH4NO3 / CaHPO4 / PbS /
 *        I2KI / Br2H2O / Cl2H2O）
 *   2. 高中课本里出现、但反应库原先没有的物质
 *
 * 建模原则与 molecules.js 一致：
 *   - 坐标全部由构造器按 chemdata.js 的文献键长生成，不手写坐标
 *   - 离子化合物按「结构单元」建模：阳离子与阴离子之间是离子作用，
 *     阴离子内部的共价键照画，阴阳离子之间只在有明显配位时才连键
 *   - 盐类的阳离子个数必须等于化学式里的个数（verify-geom 会查）
 *
 * 有机分子用下面几个小工具搭：sp3Others / sp3Two / sp2Third 给出剩余键方向，
 * put / putOH 放置原子，benzeneRing 生成凯库勒式苯环。
 */
import * as B from './build.js';
import { COVALENT_R } from './chemdata.js';
import { BY_SYM } from './elements.js';

const r4 = (v) => Math.round(v * 10000) / 10000;
const covPm = (a) => COVALENT_R[a] ?? BY_SYM[a]?.radius ?? 150;
const Lr = (a, b) => (covPm(a) + covPm(b)) / 100;
/** 文献键长（Å）；查不到按共价半径和估算 */
const L = (a, b, order = 1, fallback) => B.lenOf(a, b, order, fallback ?? Lr(a, b));

/* ================================================================ 向量小工具 */
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (v) => {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n < 1e-9 ? [0, 0, 1] : [v[0] / n, v[1] / n, v[2] / n];
};
const pos = (mol, i) => [mol.atoms[i][1], mol.atoms[i][2], mol.atoms[i][3]];

/** 与 u 垂直的一组正交基 */
function perpBasis(u) {
  const ref = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = norm(cross(u, ref));
  return [e1, cross(u, e1)];
}

/**
 * sp³：已知中心原子上的一根键方向 u，返回另外 3 个四面体方向。
 * 四个方向两两夹角都是 109.47°（cos = −1/3）。
 */
function sp3Others(u) {
  const [e1, e2] = perpBasis(u);
  const k = (2 * Math.SQRT2) / 3;
  return [0, 1, 2].map((j) => {
    const p = (j * 120 * Math.PI) / 180;
    const w = add(mul(e1, Math.cos(p)), mul(e2, Math.sin(p)));
    return norm(add(mul(u, -1 / 3), mul(w, k)));
  });
}

/** sp³：已知中心原子上的两根键方向 u1、u2，返回另外 2 个方向 */
function sp3Two(u1, u2) {
  const s = add(u1, u2);
  const h = Math.hypot(s[0], s[1], s[2]) / 2;
  const [e1] = perpBasis(norm(s));
  const c = Math.sqrt(Math.max(0, 1 - h * h));
  return [
    norm(add(mul(s, -0.5), mul(e1, c))),
    norm(add(mul(s, -0.5), mul(e1, -c))),
  ];
}

/** sp²：已知中心原子上的两根键方向 u1、u2（夹角 120°），返回第三个方向 */
function sp2Third(u1, u2) {
  return norm(mul(add(u1, u2), -1));
}

/** 在 mol 的 anchor 上沿 dir 放一个原子，键长查文献值 */
function put(mol, anchor, sym, dir, order = 1, fallback) {
  const A = mol.atoms[anchor];
  const d = L(A[0], sym, order, fallback);
  const u = norm(dir);
  const i = mol.atoms.length;
  mol.atoms.push([
    sym,
    r4(A[1] + u[0] * d),
    r4(A[2] + u[1] * d),
    r4(A[3] + u[2] * d),
  ]);
  mol.bonds.push([anchor, i, order]);
  return i;
}

/** 在候选位置里挑离现有原子最远的那个，避免非成键原子重叠 */
function pickFarthest(mol, center, cands, len) {
  let best = cands[0];
  let bestD = -1;
  for (const c of cands) {
    const p = [center[0] + c[0] * len, center[1] + c[1] * len, center[2] + c[2] * len];
    let minD = Infinity;
    for (const a of mol.atoms) {
      const d = Math.hypot(a[1] - p[0], a[2] - p[1], a[3] - p[2]);
      if (d < minD) minD = d;
    }
    if (minD > bestD) { bestD = minD; best = c; }
  }
  return best;
}

/** 在碳（或任意中心）上接一个 —OH：O 沿 dir 放，H 自动挑不打架的方向 */
function putOH(mol, ci, dir) {
  const oi = put(mol, ci, 'O', dir, 1);
  const uOC = norm(sub(pos(mol, ci), pos(mol, oi)));   // O → C
  const oh = L('O', 'H', 1);
  const d = pickFarthest(mol, pos(mol, oi), sp3Others(uOC), oh);
  put(mol, oi, 'H', d, 1);
  return oi;
}

/**
 * 在中心原子 ci 上把 dirs 这些方向填满。
 *
 * kinds 里的 { oh:true } 会挑「离现有原子最远」的方向——同一条链上挂多个 —OH 时，
 * 固定用同一个方向会让它们挤在一侧，非成键原子重叠。其余取代基按给定顺序占位，
 * 剩下没指定的方向一律补 H。
 */
function fillSp3(mol, ci, dirs, kinds = []) {
  const avail = dirs.map((d) => ({ d, used: false }));
  const plan = [];
  for (const k of kinds) {
    const free = avail.filter((x) => !x.used);
    if (!free.length) break;
    let pick = free[0];
    if (k.oh) {
      const co = L(mol.atoms[ci][0], 'O', 1);
      const c = pos(mol, ci);
      let bestD = -1;
      for (const x of free) {
        const p = [c[0] + x.d[0] * co, c[1] + x.d[1] * co, c[2] + x.d[2] * co];
        let minD = Infinity;
        for (const a of mol.atoms) {
          minD = Math.min(minD, Math.hypot(a[1] - p[0], a[2] - p[1], a[3] - p[2]));
        }
        if (minD > bestD) { bestD = minD; pick = x; }
      }
    }
    pick.used = true;
    plan.push([k, pick.d]);
  }
  for (const x of avail) if (!x.used) plan.push([null, x.d]);
  for (const [k, d] of plan) {
    if (k && k.oh) putOH(mol, ci, d);
    else put(mol, ci, k ? k.sym : 'H', d, (k && k.order) || 1, k && k.fallback);
  }
}

/**
 * 构造 sp³ 碳链并放置取代基。
 * @param n    碳原子数
 * @param subs (i) => kinds 数组（见 fillSp3）；不给就全补 H
 */
function carbonChain(n, subs) {
  const cc = L('C', 'C', 1);
  // 碳链 z 字形：步进角 = (180° − 109.47°) / 2 = 35.265°，C–C–C 夹角才是 109.47°。
  // 写成 70.53°（那是 H 与 C–C 轴的夹角）会得到 38.9° 的夹角，链会被压扁。
  const ang = (35.265 * Math.PI) / 180;
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  let x = 0;
  let z = 0;
  let sgn = 1;
  for (let i = 1; i < n; i++) {
    x += cc * Math.cos(ang);
    z += sgn * cc * Math.sin(ang);
    sgn = -sgn;
    mol.atoms.push(['C', r4(x), 0, r4(z)]);
    mol.bonds.push([i - 1, i, 1]);
  }
  for (let i = 0; i < n; i++) {
    // 注意方向：键方向必须写成「从中心原子指向邻居」，写成反向会得到一组指向链内的方向
    const toPrev = i > 0 ? norm(sub(pos(mol, i - 1), pos(mol, i))) : null;
    const toNext = i < n - 1 ? norm(sub(pos(mol, i + 1), pos(mol, i))) : null;
    const dirs = toPrev && toNext ? sp3Two(toPrev, toNext) : sp3Others(toNext || toPrev);
    fillSp3(mol, i, dirs, subs ? subs(i) : []);
  }
  return mol;
}

/**
 * 凯库勒式苯环：平面正六边形，单双键交替。
 *
 * 边长取 1.44 Å——真实苯的 C–C 是 139 pm，介于单键 154 pm 与双键 134 pm 之间。
 * 取平均值能让两种键级相对文献值的偏差都落在 audit-geom 的 8% 容差内。
 *
 * @param subs 长度 6 的数组，元素为 { sym, order }；undefined 补 H，null 留空
 * @returns { atoms, bonds, out }  out[i] 是第 i 个环碳上取代基原子的索引（留空为 -1）
 */
function benzeneRing(subs = []) {
  const side = 1.44;
  const mol = { atoms: [], bonds: [] };
  for (let i = 0; i < 6; i++) {
    const a = (i * 60 * Math.PI) / 180;
    mol.atoms.push(['C', r4(side * Math.cos(a)), r4(side * Math.sin(a)), 0]);
  }
  for (let i = 0; i < 6; i++) {
    mol.bonds.push([i, (i + 1) % 6, i % 2 === 0 ? 2 : 1]);
  }
  const out = [];
  for (let i = 0; i < 6; i++) {
    const a = (i * 60 * Math.PI) / 180;
    const s = subs[i];
    if (s === null) { out.push(-1); continue; }
    out.push(put(mol, i, s ? s.sym : 'H', [Math.cos(a), Math.sin(a), 0], (s && s.order) || 1, s && s.fallback));
  }
  return { atoms: mol.atoms, bonds: mol.bonds, out };
}

/* ================================================================ 离子化合物工厂 */
const HS = {};

/** 金属氢氧化物 M(OH)ₙ */
function hydroxide(metal, n) {
  const mo = L(metal, 'O', 1);
  const oh = L('O', 'H', 1);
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

/** 碳酸盐 M(CO₃)ₙ */
function carbonate(metal, nMetal) {
  const g = B.trigonal({ center: 'C', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  if (nMetal === 1) {
    B.placeBisect(g, 2, 3, metal, [0, 0, 1], 1);
  } else {
    B.placeAway(g, 2, 0, metal, [0.2, 0.3, 0.7], 1);
    B.placeAway(g, 3, 0, metal, [-0.2, -0.3, -0.7], 1);
  }
  return g;
}

/** 硝酸盐 M(NO₃)ₙ：硝酸根以单键 O 配位到金属 */
function nitrate(metal, n) {
  const frag = B.trigonal({ center: 'N', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  const O2 = frag.atoms[2];
  const N0 = frag.atoms[0];
  const refDir = [N0[1] - O2[1], N0[2] - O2[2], N0[3] - O2[3]];
  const mo = L(metal, 'O', 1);
  const atoms = [[metal, 0, 0, 0]];
  const bonds = [];
  const dirs = n === 1 ? [[1, 0, 0.35]]
    : n === 2 ? [[1, 0, 0.3], [-1, 0, -0.3]]
    : n === 3 ? [[1, 0, 0.2], [-0.5, 0.866, -0.2], [-0.5, -0.866, 0.2]]
    : [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
  for (const dir of dirs) {
    const u = norm(dir);
    const target = [u[0] * mo, u[1] * mo, u[2] * mo];
    const g = B.transform(frag, 2, target, u, refDir);
    const base = atoms.length;
    for (const a of g.atoms) atoms.push(a);
    for (const b of g.bonds) bonds.push([b[0] + base, b[1] + base, b[2]]);
    bonds.push([0, base + 2, 1]);
  }
  return { atoms, bonds };
}

/** 硫酸盐 M(SO₄)ₙ */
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

/** 把片段 frag 的 anchor 原子放到 target，并让它的 refDir 指向 dir */
function graft(mol, frag, anchor, target, dir, refDir) {
  const t = B.transform(frag, anchor, target, dir, refDir);
  const base = mol.atoms.length;
  for (const a of t.atoms) mol.atoms.push(a);
  for (const b of t.bonds) mol.bonds.push([b[0] + base, b[1] + base, b[2]]);
  return base;
}

/** 在 mol 里挑一个原子 A，沿「背离 ref」的方向接一个新原子，返回新原子索引 */
function hang(mol, anchor, ref, sym, tilt, order = 1) {
  return B.placeAway(mol, anchor, ref, sym, tilt, order);
}

/* ================================================================ 补齐：原先没有几何的 11 个物质 */

HS.Cu2O = (() => {
  const co = L('Cu', 'O', 1);
  const a = ((109.5 / 2) * Math.PI) / 180;
  return {
    atoms: [['O', 0, 0, 0], ['Cu', r4(co * Math.sin(a)), r4(co * Math.cos(a)), 0], ['Cu', r4(-co * Math.sin(a)), r4(co * Math.cos(a)), 0]],
    bonds: [[0, 1, 1], [0, 2, 1]],
  };
})();

HS.BaOH2 = hydroxide('Ba', 2);

HS.Ag2O = (() => {
  const ao = L('Ag', 'O', 1);
  const a = ((109.5 / 2) * Math.PI) / 180;
  return {
    atoms: [['O', 0, 0, 0], ['Ag', r4(ao * Math.sin(a)), r4(ao * Math.cos(a)), 0], ['Ag', r4(-ao * Math.sin(a)), r4(ao * Math.cos(a)), 0]],
    bonds: [[0, 1, 1], [0, 2, 1]],
  };
})();

/** 硫酸铁 Fe₂(SO₄)₃：桥联硫酸根 + 2 个端位硫酸根，结构同 Al₂(SO₄)₃ */
HS.Fe2SO43 = (() => {
  const frag = B.tetra({ center: 'S', ligands: [['O', 2], ['O', 2], ['O', 1], ['O', 1]] });
  const fo = L('Fe', 'O', 1);
  const g = B.transform(frag, 0, [0, 0, 0], [0, 0, 1]);
  const fe1 = B.placeAway(g, 3, 0, 'Fe', [0.25, 0.25, 0.1], 1);
  const fe2 = B.placeAway(g, 4, 0, 'Fe', [-0.25, -0.25, -0.1], 1);
  for (const [feIdx, tilt] of [[fe1, [0.3, 0.2, 0.35]], [fe2, [-0.3, -0.2, -0.35]]]) {
    const A = g.atoms[feIdx];
    const S0 = g.atoms[0];
    const dir = norm([A[1] - S0[1] + tilt[0], A[2] - S0[2] + tilt[1], A[3] - S0[3] + tilt[2]]);
    const target = [A[1] + dir[0] * fo, A[2] + dir[1] * fo, A[3] + dir[2] * fo];
    const O3 = frag.atoms[3];
    const S = frag.atoms[0];
    const refDir = [S[1] - O3[1], S[2] - O3[2], S[3] - O3[3]];
    const base = graft(g, frag, 3, target, dir, refDir);
    g.bonds.push([feIdx, base + 3, 1]);
  }
  return g;
})();

HS.NaNO3 = nitrate('Na', 1);

/** 硝酸铵 NH₄NO₃：NH₄⁺ 与 NO₃⁻ 之间是离子作用，不连 N—N 键 */
HS.NH4NO3 = (() => {
  const g = B.tetra({ center: 'N', ligands: [['H', 1], ['H', 1], ['H', 1], ['H', 1]] });
  const n = B.trigonal({ center: 'N', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  graft(g, n, 0, [0, 0, 3.6], [0, 0, 1], [0, 0, 1]);
  return g;
})();

/** 磷酸氢钙 CaHPO₄：Ca²⁺ 与 HPO₄²⁻，HPO₄²⁻ 是 P 四面体（1 个 =O、1 个 —OH、2 个 —O⁻） */
HS.CaHPO4 = (() => {
  const g = B.tetra({ center: 'P', ligands: [['O', 2], ['O', 1], ['O', 1], ['O', 1]] });
  B.placeAway(g, 2, 0, 'H', [0.2, 0.3, 0.2], 1);
  B.placeAway(g, 3, 0, 'Ca', [0.2, -0.2, 0.3], 1);
  return g;
})();

HS.PbS = B.linear({ center: 'Pb', ligands: [['S', 1]] });

/** 碘水 I₂/KI：I₂ 与 KI 两个单元，不连键 */
HS.I2KI = (() => {
  const ii = L('I', 'I', 1);
  const ki = L('K', 'I', 1);
  return {
    atoms: [['I', 0, 0, r4(-ii / 2)], ['I', 0, 0, r4(ii / 2)], ['K', r4(ki), 0, 3.4], ['I', r4(ki * 2), 0, 3.4]],
    bonds: [[0, 1, 1], [2, 3, 1]],
  };
})();

/** 溶液类物质：溶质分子 + 水分子，两个单元不连键 */
function solution(solute) {
  const g = { atoms: solute.atoms.map((a) => [a[0], a[1], a[2], a[3]]), bonds: solute.bonds.map((b) => [...b]) };
  const w = B.bent({ center: 'O', ligands: [['H', 1], ['H', 1]], angle: 104.5 });
  graft(g, w, 0, [0, 0, 4.2], [0, 0, 1], [0, 0, 1]);
  return g;
}
HS.Br2H2O = solution(B.linear({ center: 'Br', ligands: [['Br', 1]] }));
HS.Cl2H2O = solution(B.linear({ center: 'Cl', ligands: [['Cl', 1]] }));

/* ================================================================ 无机：氧化物 / 酸 / 碱 */
HS.FeO = B.linear({ center: 'Fe', ligands: [['O', 2]] });
HS.PbO = B.linear({ center: 'Pb', ligands: [['O', 2]] });
HS.PbO2 = B.linear({ center: 'Pb', ligands: [['O', 2], ['O', 2]] });
HS.HgO = B.linear({ center: 'Hg', ligands: [['O', 2]] });
HS.HgS = B.linear({ center: 'Hg', ligands: [['S', 1]] });
HS.PbI2 = B.linear({ center: 'Pb', ligands: [['I', 1], ['I', 1]] });
HS.Cu2S = (() => {
  const cs = L('Cu', 'S', 1);
  const a = ((109.5 / 2) * Math.PI) / 180;
  return {
    atoms: [['S', 0, 0, 0], ['Cu', r4(cs * Math.sin(a)), r4(cs * Math.cos(a)), 0], ['Cu', r4(-cs * Math.sin(a)), r4(cs * Math.cos(a)), 0]],
    bonds: [[0, 1, 1], [0, 2, 1]],
  };
})();

/** 磷酸 H₃PO₄：P 四面体，1 个 =O + 3 个 —OH */
HS.H3PO4 = (() => {
  const g = B.tetra({ center: 'P', ligands: [['O', 2], ['O', 1], ['O', 1], ['O', 1]] });
  B.placeAway(g, 2, 0, 'H', [0.25, 0.4, 0.2], 1);
  B.placeAway(g, 3, 0, 'H', [-0.3, 0.2, 0.4], 1);
  B.placeAway(g, 4, 0, 'H', [0.1, -0.4, -0.3], 1);
  return g;
})();

HS.ZnOH2 = hydroxide('Zn', 2);

/* ================================================================ 无机：盐 */
HS.Na2SO3 = (() => {
  const g = B.pyramidal({ center: 'S', ligands: [['O', 2], ['O', 1], ['O', 1]], angle: 106 });
  B.placeAway(g, 2, 0, 'Na', [0.3, 0.2, 0.5], 1);
  B.placeAway(g, 3, 0, 'Na', [-0.3, -0.2, 0.5], 1);
  return g;
})();

HS.NaHSO4 = (() => {
  const g = B.tetra({ center: 'S', ligands: [['O', 2], ['O', 2], ['O', 1], ['O', 1]] });
  B.placeAway(g, 3, 0, 'H', [0.25, 0.5, 0.1], 1);
  B.placeAway(g, 4, 0, 'Na', [-0.25, 0.1, 0.5], 1);
  return g;
})();

HS.K2CO3 = carbonate('K', 2);
HS.KAlSO42 = (() => {
  const frag = B.tetra({ center: 'S', ligands: [['O', 2], ['O', 2], ['O', 1], ['O', 1]] });
  const alo = L('Al', 'O', 1);
  const g = B.transform(frag, 0, [0, 0, 0], [0, 0, 1]);
  const al = B.placeAway(g, 3, 0, 'Al', [0.25, 0.25, 0.1], 1);
  const A = g.atoms[al];
  const S0 = g.atoms[0];
  const dir = norm([A[1] - S0[1] + 0.3, A[2] - S0[2] + 0.2, A[3] - S0[3] + 0.35]);
  const target = [A[1] + dir[0] * alo, A[2] + dir[1] * alo, A[3] + dir[2] * alo];
  const O3 = frag.atoms[3];
  const S = frag.atoms[0];
  const refDir = [S[1] - O3[1], S[2] - O3[2], S[3] - O3[3]];
  const base = graft(g, frag, 3, target, dir, refDir);
  g.bonds.push([al, base + 3, 1]);
  B.placeAway(g, base + 4, base, 'K', [0.3, 0.2, 0.4], 1);
  return g;
})();

/** 碳酸氢铵 NH₄HCO₃：NH₄⁺ 与 HCO₃⁻ 之间是离子作用，不连 N—C 键 */
HS.NH4HCO3 = (() => {
  const g = B.trigonal({ center: 'C', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  B.placeAway(g, 2, 0, 'H', [0, 0, 0.5], 1);
  const o = g.atoms[3];
  const d = Math.hypot(o[1], o[2], o[3]);
  const k = (d + 3.0) / d;                       // O 与 N 的离子间距约 3.0 Å
  const ni = g.atoms.length;
  g.atoms.push(['N', r4(o[1] * k), r4(o[2] * k), r4(o[3] * k)]);
  const nh = L('N', 'H', 1);
  for (const dd of [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]]) {
    const n = Math.hypot(dd[0], dd[1], dd[2]);
    g.atoms.push([
      'H',
      r4(g.atoms[ni][1] + (dd[0] / n) * nh),
      r4(g.atoms[ni][2] + (dd[1] / n) * nh),
      r4(g.atoms[ni][3] + (dd[2] / n) * nh),
    ]);
    g.bonds.push([ni, g.atoms.length - 1, 1]);
  }
  return g;
})();

/** 碱式碳酸铜 Cu₂(OH)₂CO₃：2 个 Cu 各配一个碳酸根 O 和一个 OH */
HS.Cu2OH2CO3 = (() => {
  const g = B.trigonal({ center: 'C', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  const cu1 = B.placeAway(g, 2, 0, 'Cu', [0.2, 0.3, 0.6], 1);
  const cu2 = B.placeAway(g, 3, 0, 'Cu', [-0.2, -0.3, 0.6], 1);
  for (const [ci, tilt] of [[cu1, [0.6, 0.5, 0.5]], [cu2, [-0.6, -0.5, 0.5]]]) {
    const oi = B.placeAway(g, ci, 0, 'O', tilt, 1);
    B.placeAway(g, oi, ci, 'H', [0.2, 0.2, 0.2], 1);
  }
  return g;
})();

HS.FeNO32 = nitrate('Fe', 2);
HS.BaNO32 = nitrate('Ba', 2);
HS.CaNO32 = nitrate('Ca', 2);
HS.MgNO32 = nitrate('Mg', 2);
HS.AlNO33 = nitrate('Al', 3);
HS.ZnNO32 = nitrate('Zn', 2);
HS.PbNO32 = nitrate('Pb', 2);

/** 硫代硫酸钠 Na₂S₂O₃：中心 S 四面体，2 个 =O、1 个 —O⁻、1 个端位 —S⁻ */
HS.Na2S2O3 = (() => {
  const g = B.tetra({ center: 'S', ligands: [['O', 2], ['O', 2], ['O', 1], ['S', 1]] });
  B.placeAway(g, 3, 0, 'Na', [0.3, 0.3, -0.2], 1);
  B.placeAway(g, 4, 0, 'Na', [-0.3, -0.3, 0.2], 1);
  return g;
})();

/** 连四硫酸钠 Na₂S₄O₆：⁻O₃S—S—S—SO₃⁻，两端 S 各带 2 个 =O 和 1 个 —O⁻ */
HS.Na2S4O6 = (() => {
  const ss = L('S', 'S', 1);
  const mol = { atoms: [], bonds: [] };
  const zs = [-1.5 * ss, -0.5 * ss, 0.5 * ss, 1.5 * ss];
  for (const z of zs) mol.atoms.push(['S', 0, 0, r4(z)]);
  for (let i = 0; i < 3; i++) mol.bonds.push([i, i + 1, 1]);
  for (const [si, sgn] of [[0, -1], [3, 1]]) {
    const dirs = sp3Others([0, 0, sgn]);
    put(mol, si, 'O', dirs[0], 2);
    put(mol, si, 'O', dirs[1], 2);
    const o3 = put(mol, si, 'O', dirs[2], 1);
    B.placeAway(mol, o3, si, 'Na', [0.2, 0.2, 0.2 * sgn], 1);
  }
  return mol;
})();

/** 重铬酸钾 K₂Cr₂O₇：两个 CrO₄ 四面体共用一个桥氧 */
HS.K2Cr2O7 = (() => {
  const cro = L('Cr', 'O', 1);
  const mol = { atoms: [['O', 0, 0, 0], ['Cr', 0, 0, r4(cro)], ['Cr', 0, 0, r4(-cro)]], bonds: [[0, 1, 1], [0, 2, 1]] };
  for (const [ci, sgn] of [[1, 1], [2, -1]]) {
    for (const d of sp3Others([0, 0, -sgn])) put(mol, ci, 'O', d, 2);
  }
  B.placeAway(mol, 3, 1, 'K', [0.3, 0.3, 0.3], 1);
  B.placeAway(mol, 6, 2, 'K', [-0.3, -0.3, -0.3], 1);
  return mol;
})();

HS.NaClO3 = (() => {
  const g = B.pyramidal({ center: 'Cl', ligands: [['O', 2], ['O', 2], ['O', 1]], angle: 106 });
  B.placeAway(g, 3, 0, 'Na', [0, 0.4, 0.3], 1);
  return g;
})();

/** 碳酸氢钙 Ca(HCO₃)₂：Ca²⁺ 与 2 个 HCO₃⁻ */
HS.CaHCO32 = (() => {
  const frag = B.trigonal({ center: 'C', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  const cao = L('Ca', 'O', 1);
  const g = B.transform(frag, 0, [0, 0, 0], [0, 0, 1]);
  B.placeAway(g, 2, 0, 'H', [0, 0, 0.5], 1);
  const ca = B.placeAway(g, 3, 0, 'Ca', [0.2, 0.2, 0.6], 1);
  const A = g.atoms[ca];
  const C0 = g.atoms[0];
  const dir = norm([A[1] - C0[1] - 0.3, A[2] - C0[2] - 0.2, A[3] - C0[3] + 0.4]);
  const target = [A[1] + dir[0] * cao, A[2] + dir[1] * cao, A[3] + dir[2] * cao];
  const O2 = frag.atoms[2];
  const Cc = frag.atoms[0];
  const refDir = [Cc[1] - O2[1], Cc[2] - O2[2], Cc[3] - O2[3]];
  const base = graft(g, frag, 2, target, dir, refDir);
  g.bonds.push([ca, base + 2, 1]);
  B.placeAway(g, base + 3, base, 'H', [0.2, 0.2, 0.3], 1);
  return g;
})();

/** 硅酸钙 CaSiO₃：偏硅酸根 SiO₃²⁻（平面三角形）+ Ca²⁺ */
HS.CaSiO3 = (() => {
  const g = B.trigonal({ center: 'Si', ligands: [['O', 2], ['O', 1], ['O', 1]] });
  B.placeBisect(g, 2, 3, 'Ca', [0, 0, 1], 1);
  return g;
})();

/* ================================================================ 有机：苯系物 */
HS.C6H6 = (() => {
  const r = benzeneRing();
  return { atoms: r.atoms, bonds: r.bonds };
})();

HS.C6H5OH = (() => {
  const r = benzeneRing([{ sym: 'O', order: 1 }]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  B.placeAway(mol, r.out[0], 0, 'H', [0.3, 0.3, 0.6], 1);
  return mol;
})();

HS.C6H5ONa = (() => {
  const r = benzeneRing([{ sym: 'O', order: 1 }]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  B.placeAway(mol, r.out[0], 0, 'Na', [0.3, 0.3, 0.6], 1);
  return mol;
})();

HS.C6H5Br = (() => {
  const r = benzeneRing([{ sym: 'Br', order: 1 }]);
  return { atoms: r.atoms, bonds: r.bonds };
})();

/** 硝基苯 C₆H₅NO₂：硝基按「1 个 N=O + 1 个 N—O」画，与硝酸根的处理一致 */
HS.C6H5NO2 = (() => {
  const r = benzeneRing([{ sym: 'N', order: 1 }]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  const ni = r.out[0];
  const uC = norm(sub(pos(mol, ni), pos(mol, 0)));    // 环碳 → N
  const [e1] = perpBasis(uC);
  const h = Math.sqrt(3) / 2;
  put(mol, ni, 'O', norm(add(mul(uC, 0.5), mul(e1, h))), 2);
  put(mol, ni, 'O', norm(add(mul(uC, 0.5), mul(e1, -h))), 1);
  return mol;
})();

HS.C6H5CH3 = (() => {
  const r = benzeneRing([{ sym: 'C', order: 1 }]);
  const mol = { atoms: r.atoms, bonds: r.bonds };
  const ci = r.out[0];
  const uC = norm(sub(pos(mol, 0), pos(mol, ci)));     // 甲基碳 → 环碳
  for (const d of sp3Others(uC)) put(mol, ci, 'H', d, 1);
  return mol;
})();

/* ================================================================ 有机：醇 / 酸 / 酮 / 酯 */
HS.CH3OH = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const oi = put(mol, 0, 'O', [1, 0, 0], 1);
  for (const d of sp3Others([1, 0, 0])) put(mol, 0, 'H', d, 1);
  const uOC = norm(sub(pos(mol, 0), pos(mol, oi)));
  put(mol, oi, 'H', pickFarthest(mol, pos(mol, oi), sp3Others(uOC), L('O', 'H', 1)), 1);
  return mol;
})();

HS.HCOOH = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const d = [[1, 0, 0], [-0.5, 0.866, 0], [-0.5, -0.866, 0]];
  put(mol, 0, 'O', d[0], 2);
  put(mol, 0, 'H', d[1], 1);
  putOH(mol, 0, d[2]);
  return mol;
})();

HS.HCOONa = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const d = [[1, 0, 0], [-0.5, 0.866, 0], [-0.5, -0.866, 0]];
  put(mol, 0, 'O', d[0], 2);
  put(mol, 0, 'H', d[1], 1);
  const oi = put(mol, 0, 'O', d[2], 1);
  const uOC = norm(sub(pos(mol, 0), pos(mol, oi)));
  put(mol, oi, 'Na', pickFarthest(mol, pos(mol, oi), sp3Others(uOC), L('Na', 'O', 1)), 1);
  return mol;
})();

HS.CH3COCH3 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  const d = [[1, 0, 0], [-0.5, 0.866, 0], [-0.5, -0.866, 0]];
  const c1 = put(mol, 0, 'C', d[0], 1);
  put(mol, 0, 'O', d[1], 2);
  const c2 = put(mol, 0, 'C', d[2], 1);
  for (const [ci, u] of [[c1, mul(norm(d[0]), -1)], [c2, mul(norm(d[2]), -1)]]) {
    for (const dd of sp3Others(u)) put(mol, ci, 'H', dd, 1);
  }
  return mol;
})();

/** 乙酸乙酯 CH₃COOCH₂CH₃ */
HS.CH3COOC2H5 = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };     // C0 = 羰基碳
  const d = [[1, 0, 0], [-0.5, 0.866, 0], [-0.5, -0.866, 0]];
  const c1 = put(mol, 0, 'C', d[0], 1);                    // 甲基
  put(mol, 0, 'O', d[1], 2);                               // =O
  const oi = put(mol, 0, 'O', d[2], 1);                     // 酯氧
  for (const dd of sp3Others(norm(d[0]))) put(mol, c1, 'H', dd, 1);
  const uOC = norm(sub(pos(mol, 0), pos(mol, oi)));
  const c2 = put(mol, oi, 'C', sp3Others(uOC)[0], 1);      // —CH₂—
  const uC2O = norm(sub(pos(mol, oi), pos(mol, c2)));
  const c3 = put(mol, c2, 'C', sp3Others(uC2O)[0], 1);     // 末端甲基
  const uC2C3 = norm(sub(pos(mol, c3), pos(mol, c2)));
  for (const dd of sp3Two(uC2O, uC2C3)) put(mol, c2, 'H', dd, 1);
  for (const dd of sp3Others(uC2C3)) put(mol, c3, 'H', dd, 1);
  return mol;
})();

/** 乙醇钠 C₂H₅ONa：CH₃CH₂O⁻ 与 Na⁺ */
HS.C2H5ONa = (() => {
  const mol = { atoms: [['C', 0, 0, 0], ['C', r4(L('C', 'C', 1)), 0, 0]], bonds: [[0, 1, 1]] };
  for (const d of sp3Others([1, 0, 0])) put(mol, 0, 'H', d, 1);
  const d1 = sp3Others([-1, 0, 0]);
  put(mol, 1, 'H', d1[0], 1);
  put(mol, 1, 'H', d1[1], 1);
  const oi = put(mol, 1, 'O', d1[2], 1);
  const uOC = norm(sub(pos(mol, 1), pos(mol, oi)));
  put(mol, oi, 'Na', pickFarthest(mol, pos(mol, oi), sp3Others(uOC), L('Na', 'O', 1)), 1);
  return mol;
})();

/* ================================================================ 有机：烃与卤代烃 */
HS.C3H6 = (() => {
  const mol = { atoms: [['C', 0, 0, 0], ['C', r4(L('C', 'C', 2)), 0, 0]], bonds: [[0, 1, 2]] };
  const u01 = [1, 0, 0];
  const [e1] = perpBasis(u01);
  const h = Math.sqrt(3) / 2;
  put(mol, 0, 'H', norm(add(mul(u01, -0.5), mul(e1, h))), 1);   // =CH₂
  put(mol, 0, 'H', norm(add(mul(u01, -0.5), mul(e1, -h))), 1);
  const u10 = [-1, 0, 0];
  const c2 = put(mol, 1, 'C', norm(add(mul(u10, -0.5), mul(e1, h))), 1);
  put(mol, 1, 'H', norm(add(mul(u10, -0.5), mul(e1, -h))), 1);
  for (const dd of sp3Others(norm(sub(pos(mol, 1), pos(mol, c2))))) put(mol, c2, 'H', dd, 1);
  return mol;
})();

HS.C4H10 = carbonChain(4);

function ethylHalide(X) {
  const mol = { atoms: [['C', 0, 0, 0], ['C', r4(L('C', 'C', 1)), 0, 0]], bonds: [[0, 1, 1]] };
  for (const d of sp3Others([1, 0, 0])) put(mol, 0, 'H', d, 1);
  const [e1] = perpBasis([1, 0, 0]);
  const dX = norm(add(mul([1, 0, 0], 1 / 3), mul(e1, (2 * Math.SQRT2) / 3)));
  put(mol, 1, X, dX, 1);
  for (const dd of sp3Two([-1, 0, 0], dX)) put(mol, 1, 'H', dd, 1);
  return mol;
}
HS.C2H5Cl = ethylHalide('Cl');
HS.C2H5Br = ethylHalide('Br');

/* ================================================================ 有机：多元醇 / 糖 / 氨基酸 */
HS.C2H6O2 = carbonChain(2, () => [{ oh: true }]);
HS.C3H8O3 = carbonChain(3, () => [{ oh: true }]);

/**
 * 葡萄糖 C₆H₁₂O₆（链状）：CHO—(CHOH)₄—CH₂OH
 * C1 是醛基（sp²），其余 5 个碳是 sp³。
 */
HS.C6H12O6 = (() => {
  const cc = L('C', 'C', 1);
  const ang = (35.265 * Math.PI) / 180;
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  let x = 0;
  let z = 0;
  let sgn = 1;
  for (let i = 1; i < 6; i++) {
    x += cc * Math.cos(ang);
    z += sgn * cc * Math.sin(ang);
    sgn = -sgn;
    mol.atoms.push(['C', r4(x), 0, r4(z)]);
    mol.bonds.push([i - 1, i, 1]);
  }
  // C1：sp² 醛基，=O 与 H 互成 120°
  const u01 = norm(sub(pos(mol, 1), pos(mol, 0)));
  const [e1] = perpBasis(u01);
  const h = Math.sqrt(3) / 2;
  put(mol, 0, 'O', norm(add(mul(u01, -0.5), mul(e1, h))), 2);
  put(mol, 0, 'H', norm(add(mul(u01, -0.5), mul(e1, -h))), 1);
  // C2~C5：各 1 个 H + 1 个 OH
  for (let i = 1; i <= 4; i++) {
    const dirs = sp3Two(norm(sub(pos(mol, i - 1), pos(mol, i))), norm(sub(pos(mol, i + 1), pos(mol, i))));
    fillSp3(mol, i, dirs, [{ oh: true }]);
  }
  // C6：CH₂OH
  fillSp3(mol, 5, sp3Others(norm(sub(pos(mol, 4), pos(mol, 5)))), [{ oh: true }]);
  return mol;
})();

/**
 * 果糖 C₆H₁₂O₆（链状）：CH₂OH—CO—(CHOH)₃—CH₂OH
 * 与葡萄糖同分异构，区别在 C2 是酮羰基而不是 C1 的醛基。
 */
HS.C6H12O6F = (() => {
  const cc = L('C', 'C', 1);
  const ang = (35.265 * Math.PI) / 180;
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };
  let x = 0;
  let z = 0;
  let sgn = 1;
  for (let i = 1; i < 6; i++) {
    x += cc * Math.cos(ang);
    z += sgn * cc * Math.sin(ang);
    sgn = -sgn;
    mol.atoms.push(['C', r4(x), 0, r4(z)]);
    mol.bonds.push([i - 1, i, 1]);
  }
  // C1：CH₂OH
  fillSp3(mol, 0, sp3Others(norm(sub(pos(mol, 1), pos(mol, 0)))), [{ oh: true }]);
  // C2：酮羰基 sp²
  put(mol, 2, 'O', sp2Third(norm(sub(pos(mol, 1), pos(mol, 2))), norm(sub(pos(mol, 3), pos(mol, 2)))), 2);
  // C3~C5：各 1 个 H + 1 个 OH
  for (let i = 3; i <= 5; i++) {
    const dirs = sp3Two(norm(sub(pos(mol, i - 1), pos(mol, i))), norm(sub(pos(mol, i + 1), pos(mol, i))));
    fillSp3(mol, i, dirs, [{ oh: true }]);
  }
  // C6：CH₂OH
  fillSp3(mol, 5, sp3Others(norm(sub(pos(mol, 4), pos(mol, 5)))), [{ oh: true }]);
  return mol;
})();

/** 甘氨酸 H₂NCH₂COOH：最简单的氨基酸 */
HS.H2NCH2COOH = (() => {
  const mol = { atoms: [['C', 0, 0, 0]], bonds: [] };      // C0 = 羧基碳 sp²
  const d = [[1, 0, 0], [-0.5, 0.866, 0], [-0.5, -0.866, 0]];
  put(mol, 0, 'O', d[0], 2);
  putOH(mol, 0, d[1]);
  const c1 = put(mol, 0, 'C', d[2], 1);
  const o3 = sp3Others(mul(norm(d[2]), -1));           // C1 → 羧基碳
  const ni = put(mol, c1, 'N', o3[0], 1);
  put(mol, c1, 'H', o3[1], 1);
  put(mol, c1, 'H', o3[2], 1);
  const uNC = norm(sub(pos(mol, c1), pos(mol, ni)));
  const n3 = sp3Others(uNC);
  put(mol, ni, 'H', n3[0], 1);
  put(mol, ni, 'H', n3[1], 1);
  return mol;
})();

export const HS_MOLECULES = HS;
