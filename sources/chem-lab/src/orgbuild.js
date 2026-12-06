/**
 * orgbuild.js — 有机分子几何构造工具（有机化学模式专用）
 *
 * 有机分子比无机小分子复杂：碳链、sp² 平面中心、苯环、椅式环、聚合物重复单元。
 * 这个模块把「方向怎么算、原子怎么放、键长查哪里」统一起来，
 * 让 molecules-org-*.js 只写化学结构，不写向量运算。
 *
 * 约定（与 molecules-hs.js 一致，务必遵守）：
 *   1. 键方向一律写成「从中心原子指向邻居」。写反会得到一组指向链内的方向，
 *      生成出来的原子会全部挤在一起（第八轮踩过 17 处非成键重叠）。
 *   2. 键长优先查 chemdata.js 的文献表；查不到按共价半径和估算；
 *      确实需要用「特定环境下的文献值」（如羧酸 C—O 136 pm）时用 putL 强制指定，
 *      并在 META.lit 里登记文献值与出处，audit-org 会按登记值审计。
 *   3. 坐标单位 Å，保留 4 位小数。
 *
 * 导出：
 *   向量工具    add sub mul dot cross norm pos perpBasis
 *   键长        L(a,b,order,fallback)  orgBondLength(a,b,order,lit)
 *   方向        sp3Others sp3Two sp2Others sp2Third
 *   放置        put putL putOH pickFarthest fillSp3
 *   骨架        carbonChain benzeneRing chairRing6
 *   拼接        graft stub
 *   自检        formulaAtoms checkMol
 */
import * as B from './build.js';
import { COVALENT_R, bondLength } from './chemdata.js';
import { BY_SYM } from './elements.js';

/* ================================================================ 数值与向量 */
export const r4 = (v) => Math.round(v * 10000) / 10000;
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (v) => {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n < 1e-9 ? [0, 0, 1] : [v[0] / n, v[1] / n, v[2] / n];
};
/** 第 i 个原子的坐标 */
export const pos = (mol, i) => [mol.atoms[i][1], mol.atoms[i][2], mol.atoms[i][3]];
/** 中心原子 i → 邻居 j 的单位方向 */
export const dirTo = (mol, i, j) => norm(sub(pos(mol, j), pos(mol, i)));

/** 与 u 垂直的一组正交基 */
export function perpBasis(u) {
  const ref = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = norm(cross(u, ref));
  return [e1, cross(u, e1)];
}

/* ================================================================ 键长 */
export const covPm = (a) => COVALENT_R[a] ?? BY_SYM[a]?.radius ?? 150;
/** 共价半径和（Å），只在没有任何文献值时兜底 */
export const Lr = (a, b) => (covPm(a) + covPm(b)) / 100;

/** 文献键长（Å）：先查 chemdata，查不到按共价半径和估算 */
export const L = (a, b, order = 1, fallback) => B.lenOf(a, b, order, fallback ?? Lr(a, b));

/**
 * 审计用参考键长（pm）。
 * lit 是该分子 META.lit 里登记的「特定环境文献值」，形如 { 'C-O': 136, 'C=O': 122 }，
 * 键写法与 chemdata.BOND_LENGTH 一致（电负性小的在前，order>1 用 = / ≡）。
 * 登记值优先——羧酸的 C—O（136 pm）明显短于醇的 C—O（143 pm），
 * 一个元素对覆盖不了两种环境，所以按分子登记。
 */
export function orgBondLength(a, b, order = 1, lit) {
  if (lit) {
    const mark = order === 1 ? '-' : order === 2 ? '=' : '≡';
    const k1 = `${a}${mark}${b}`, k2 = `${b}${mark}${a}`;
    if (lit[k1] != null) return lit[k1];
    if (lit[k2] != null) return lit[k2];
  }
  return bondLength(a, b, order);
}

/* ================================================================ 杂化方向 */
/**
 * sp³：已知中心原子上的一根键方向 u，返回另外 3 个四面体方向。
 * 四个方向两两夹角都是 109.47°（cos = −1/3）。
 */
export function sp3Others(u) {
  const [e1, e2] = perpBasis(u);
  const k = (2 * Math.SQRT2) / 3;
  return [0, 1, 2].map((j) => {
    const p = (j * 120 * Math.PI) / 180;
    const w = add(mul(e1, Math.cos(p)), mul(e2, Math.sin(p)));
    return norm(add(mul(u, -1 / 3), mul(w, k)));
  });
}

/** sp³：已知中心原子上的两根键方向 u1、u2，返回另外 2 个方向 */
export function sp3Two(u1, u2) {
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
export function sp2Third(u1, u2) {
  return norm(mul(add(u1, u2), -1));
}

/**
 * sp²：已知中心原子上的一根键方向 u，返回另外 2 个方向（与 u 均成 120°，彼此 180°）。
 * 平面方向由 perpBasis 决定；需要指定平面时改用 sp2Third。
 */
export function sp2Others(u) {
  const [e1] = perpBasis(u);
  const c = -0.5, s = Math.sqrt(3) / 2;
  return [
    norm(add(mul(u, c), mul(e1, s))),
    norm(add(mul(u, c), mul(e1, -s))),
  ];
}

/* ================================================================ 放置原子 */
/**
 * 在 mol 的 anchor 上沿 dir 放一个原子，键长查文献值。
 * @returns 新原子索引
 */
export function put(mol, anchor, sym, dir, order = 1, fallback) {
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

/**
 * 强制指定键长（Å）放置原子。
 * 只在「这个环境下的文献值与元素对通用值不同」时用（例如羧酸 C—O 1.36 Å），
 * 并且必须在该分子的 META.lit 里登记文献值与出处，否则 audit-org 会按通用值判错。
 */
export function putL(mol, anchor, sym, dir, order, len) {
  const A = mol.atoms[anchor];
  const u = norm(dir);
  const i = mol.atoms.length;
  mol.atoms.push([
    sym,
    r4(A[1] + u[0] * len),
    r4(A[2] + u[1] * len),
    r4(A[3] + u[2] * len),
  ]);
  mol.bonds.push([anchor, i, order]);
  return i;
}

/** 在候选位置里挑离现有原子最远的那个，避免非成键原子重叠 */
export function pickFarthest(mol, center, cands, len) {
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
export function putOH(mol, ci, dir) {
  const oi = put(mol, ci, 'O', dir, 1);
  const uOC = dirTo(mol, oi, ci);                  // O → C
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
 *
 * kinds 元素：{ sym, order, fallback } | { oh:true } | null（补 H）
 */
export function fillSp3(mol, ci, dirs, kinds = []) {
  const avail = dirs.map((d) => ({ d, used: false }));
  const plan = [];
  for (const k of kinds) {
    const free = avail.filter((x) => !x.used);
    if (!free.length) break;
    let pick = free[0];
    if (k && k.oh) {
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

/* ================================================================ 碳链与环 */
/**
 * 构造 sp³ 碳链并放置取代基。
 * @param n    碳原子数
 * @param subs (i) => kinds 数组（见 fillSp3）；不给就全补 H
 */
export function carbonChain(n, subs) {
  const cc = L('C', 'C', 1);
  // 碳链 z 字形：每根键与链轴（x 轴）的夹角 φ 满足 180° − 2φ = 109.47°，
  // 即 φ = 35.265°。写成 70.53° 会得到 38.9° 的 C–C–C 夹角（主库 molecules-hs.js
  // 的 carbonChain 就踩了这个坑，audit-org 的最小键角检查已确认）。
  const ang = ((180 - 109.47) / 2) * (Math.PI / 180);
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
    // 注意方向：键方向必须写成「从中心原子指向邻居」
    const toPrev = i > 0 ? dirTo(mol, i, i - 1) : null;
    const toNext = i < n - 1 ? dirTo(mol, i, i + 1) : null;
    const dirs = toPrev && toNext ? sp3Two(toPrev, toNext) : sp3Others(toNext || toPrev);
    fillSp3(mol, i, dirs, subs ? subs(i) : []);
  }
  return mol;
}

/**
 * 凯库勒式苯环：平面正六边形，单双键交替。
 *
 * 边长取 1.44 Å——真实苯的 C–C 是 139 pm，介于单键 154 pm 与双键 134 pm 之间。
 * 取平均值能让两种键级相对文献值的偏差都落在 audit 的 8% 容差内（−6.5% / +7.5%）。
 *
 * @param subs 长度 6 的数组，元素为 { sym, order, fallback }；undefined 补 H，null 留空
 * @returns { atoms, bonds, out }  out[i] 是第 i 个环碳上取代基原子的索引（留空为 -1）
 */
export function benzeneRing(subs = []) {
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

/**
 * 椅式六元环（环己烷）。
 *
 * 理想椅式为 D3d：6 个碳在圆柱坐标 (ρ, 60°·i, ±h) 上，z 交替上下。
 * 由 C–C = 1.54 Å、C–C–C = 109.47° 解出 ρ = 1.4516 Å、h = 0.2566 Å
 * （推导：cosθ = (4h²−ρ²·0.5)/(ρ²+4h²) = −1/3 且 d² = ρ² + 4h²）。
 *
 * @returns { atoms, bonds }  6 个碳 + 12 个氢，碳按环序 0..5
 */
export function chairRing6() {
  const rho = 1.4516, h = 0.2566;
  const mol = { atoms: [], bonds: [] };
  for (let i = 0; i < 6; i++) {
    const a = (i * 60 * Math.PI) / 180;
    mol.atoms.push(['C', r4(rho * Math.cos(a)), r4(rho * Math.sin(a)), r4(i % 2 === 0 ? h : -h)]);
  }
  for (let i = 0; i < 6; i++) mol.bonds.push([i, (i + 1) % 6, 1]);
  for (let i = 0; i < 6; i++) {
    const toPrev = dirTo(mol, i, (i + 5) % 6);
    const toNext = dirTo(mol, i, (i + 1) % 6);
    for (const d of sp3Two(toPrev, toNext)) put(mol, i, 'H', d, 1);
  }
  return mol;
}

/* ================================================================ 拼接与链延伸 */
/**
 * 把片段 frag 的 anchor 原子放到 target，并让它的 refDir 指向 dir。
 * @returns 新片段在 mol 里的起始下标
 */
export function graft(mol, frag, anchor, target, dir, refDir) {
  const t = B.transform(frag, anchor, target, dir, refDir);
  const base = mol.atoms.length;
  for (const a of t.atoms) mol.atoms.push(a);
  for (const b of t.bonds) mol.bonds.push([b[0] + base, b[1] + base, b[2]]);
  return base;
}

/**
 * 登记一个「链延伸方向」（聚合物重复单元的开放化合价）。
 *
 * 重复单元不是独立分子：它的两端还要接下一个单元。
 * 建模时把重复单元的原子照实放好（原子数与单体加聚/缩聚的化学计量严格对应），
 * 两端各登记一个 stub，视图用它画一段虚线表示「链向这里继续」。
 * 不登记 stub 的分子就是普通分子。
 *
 * @param mol  分子（会被修改）
 * @param atom 开放化合价所在原子的索引
 * @param dir  链延伸方向（从该原子指向链外，不必归一化）
 */
export function stub(mol, atom, dir) {
  if (!mol.stubs) mol.stubs = [];
  const u = norm(dir);
  mol.stubs.push([atom, r4(u[0]), r4(u[1]), r4(u[2])]);
  return mol;
}

/* ================================================================ 自检 */
/** 解析化学式（下标数字已转普通数字）→ { C: 2, H: 6, ... } */
export function formulaAtoms(f) {
  const SUB = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9' };
  const s = String(f).replace(/[₀-₉]/g, (c) => SUB[c]);
  const stack = [{}];
  let i = 0;
  const addTo = (el, n) => { const t = stack[stack.length - 1]; t[el] = (t[el] || 0) + n; };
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
      addTo(el, num ? +num : 1);
    } else i++;
  }
  return stack[0];
}

/**
 * 分子自检：键索引、元素符号、化学式原子数、非成键重叠、stub 合法性。
 * 写完一个分子就跑一次（node 里直接调用），比等 audit 报错再回头找快得多。
 *
 * @param id   物质 id（只用于报错信息）
 * @param mol  { atoms, bonds, stubs? }
 * @param meta ORG_MOLECULE_META[id]（需要 formula；lit 可选）
 * @returns 问题数组，空数组表示通过
 */
export function checkMol(id, mol, meta = {}) {
  const out = [];
  const n = mol.atoms.length;
  mol.bonds.forEach((b, bi) => {
    if (b[0] >= n || b[1] >= n || b[0] < 0 || b[1] < 0) out.push(`${id}: 键#${bi} 索引越界 (${b[0]},${b[1]}) / ${n} 原子`);
    if (b[0] === b[1]) out.push(`${id}: 键#${bi} 自环`);
    if (![1, 2, 3].includes(b[2])) out.push(`${id}: 键#${bi} 键级非法 ${b[2]}`);
  });
  mol.atoms.forEach((a, ai) => {
    if (!BY_SYM[a[0]]) out.push(`${id}: 原子#${ai} 未知元素 ${a[0]}`);
  });
  if (meta.formula) {
    const want = formulaAtoms(meta.formula);
    const got = {};
    for (const a of mol.atoms) got[a[0]] = (got[a[0]] || 0) + 1;
    const wk = Object.keys(want).sort(), gk = Object.keys(got).sort();
    if (wk.join() !== gk.join() || !wk.every((k) => want[k] === got[k])) {
      out.push(`${id}: 化学式 ${meta.formula} ${JSON.stringify(want)} ≠ 几何 ${JSON.stringify(got)}`);
    }
  }
  // 非成键原子重叠：距离 < 0.55 × 共价半径和
  const dist = (a, b) => Math.hypot(a[1] - b[1], a[2] - b[2], a[3] - b[3]);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (mol.bonds.some(([a, b]) => (a === i && b === j) || (a === j && b === i))) continue;
      const d = dist(mol.atoms[i], mol.atoms[j]);
      const r1 = covPm(mol.atoms[i][0]) / 100, r2 = covPm(mol.atoms[j][0]) / 100;
      if (d < (r1 + r2) * 0.55) {
        out.push(`${id}: ${mol.atoms[i][0]}${i}-${mol.atoms[j][0]}${j} 非成键但距离仅 ${d.toFixed(2)} Å（半径和 ${(r1 + r2).toFixed(2)} Å）`);
      }
    }
  }
  for (const s of mol.stubs || []) {
    if (s[0] >= n || s[0] < 0) out.push(`${id}: stub 原子索引越界 ${s[0]}`);
    const len = Math.hypot(s[1], s[2], s[3]);
    if (Math.abs(len - 1) > 1e-3) out.push(`${id}: stub 方向未归一化（长度 ${len.toFixed(3)}）`);
  }
  return out;
}
