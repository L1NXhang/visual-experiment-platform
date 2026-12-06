/**
 * build.js — 按文献键长与 VSEPR 几何自动生成分子坐标
 *
 * 用法：
 *   build.linear({ center:'C', ligands:[['O',2],['O',2]] })        → CO₂
 *   build.bent({ center:'O', ligands:[['H',1],['H',1]], angle:104.5 }) → H₂O
 *   build.tetra({ center:'C', ligands:[...] })                     → CH₄
 *   build.trigonal({ center:'S', ligands:[...] })                  → SO₃
 *   build.pyramidal({ center:'N', ligands:[...], angle:107 })      → NH₃
 *
 * 所有长度取自 chemdata.js 的文献键长表，键角取 VSEPR 理想值或实测值。
 */
import { bondLength, COVALENT_R } from './chemdata.js';
import { BY_SYM } from './elements.js';

const r4 = (v) => Math.round(v * 10000) / 10000;

/**
 * 共价半径（pm）：优先 Slater 1964 / Clementi–Raimondi 的 COVALENT_R，
 * 查不到退到 elements.js 的原子半径（覆盖全部 118 种元素），都没有才用 150。
 */
const covPm = (a) => COVALENT_R[a] ?? BY_SYM[a]?.radius ?? 150;

/** 求两键夹角（度） */
export function angleOf(A, B, C) {
  const v1 = [A[1] - B[1], A[2] - B[2], A[3] - B[3]];
  const v2 = [C[1] - B[1], C[2] - B[2], C[3] - B[3]];
  const d = Math.hypot(...v1) * Math.hypot(...v2);
  if (d < 1e-9) return null;
  const c = (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / d;
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
}

/**
 * 键长（Å）。
 * 文献有值就用文献值；没有就按共价半径和估算。
 *
 * 注意：fallback 不传时**不要**用固定值。原来默认 1.5 Å（place/placeAway 默认 2.0 Å），
 * 对 Na–S、K–S、Ni–Cl 这类键明显偏短，而且 audit-geom 对无文献值的键是静默跳过的，
 * 所以这类错误不会被审计发现——只有靠这个兜底本身靠谱。
 */
export function lenOf(a, b, order = 1, fallback) {
  const pm = bondLength(a, b, order);
  if (pm != null) return pm / 100;
  return fallback ?? (covPm(a) + covPm(b)) / 100;
}

/**
 * 直线形：中心原子在原点，配体沿 ±z
 * 键角 180°
 */
export function linear({ center, ligands }) {
  const atoms = [[center, 0, 0, 0]];
  const bonds = [];
  ligands.forEach(([sym, order], i) => {
    const sign = i % 2 === 0 ? 1 : -1;
    const d = lenOf(center, sym, order);
    atoms.push([sym, 0, 0, r4(sign * d)]);
    bonds.push([0, i + 1, order]);
  });
  return { atoms, bonds };
}

/**
 * V 形（折线形）：中心在原点，配体在 xy 平面，键角由 angle 决定
 * 用于 H₂O（104.5°）、SO₂（119°）、H₂S（92°）、NO₂（134°）
 */
export function bent({ center, ligands, angle }) {
  const atoms = [[center, 0, 0, 0]];
  const bonds = [];
  const half = ((angle / 2) * Math.PI) / 180;
  ligands.forEach(([sym, order], i) => {
    const d = lenOf(center, sym, order);
    const sign = i % 2 === 0 ? 1 : -1;
    // 对称分布：与 y 轴夹角 half
    atoms.push([sym, r4(sign * d * Math.sin(half)), r4(d * Math.cos(half)), 0]);
    bonds.push([0, i + 1, order]);
  });
  return { atoms, bonds };
}

/**
 * 平面三角形：中心在原点，3 个配体互成 120°
 */
export function trigonal({ center, ligands }) {
  const atoms = [[center, 0, 0, 0]];
  const bonds = [];
  ligands.forEach(([sym, order], i) => {
    const d = lenOf(center, sym, order);
    const th = (i * 120 * Math.PI) / 180;
    atoms.push([sym, r4(d * Math.cos(th)), r4(d * Math.sin(th)), 0]);
    bonds.push([0, i + 1, order]);
  });
  return { atoms, bonds };
}

/**
 * 正四面体：中心在原点，4 个配体两两夹角 109.47°
 * 标准坐标：(1,1,1), (1,-1,-1), (-1,1,-1), (-1,-1,1) 归一化
 */
export function tetra({ center, ligands }) {
  const dirs = [
    [1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1],
  ];
  const atoms = [[center, 0, 0, 0]];
  const bonds = [];
  ligands.forEach(([sym, order], i) => {
    const d = lenOf(center, sym, order);
    const n = Math.hypot(...dirs[i]);
    atoms.push([sym, r4((dirs[i][0] / n) * d), r4((dirs[i][1] / n) * d), r4((dirs[i][2] / n) * d)]);
    bonds.push([0, i + 1, order]);
  });
  return { atoms, bonds };
}

/**
 * 三角锥形：中心在原点，3 个配体 + 1 对孤电子对占四面体第四个顶点
 * 孤电子对使键角压缩：NH₃ 107°
 * 实现：3 个配体按 angle 均匀分布在一个圆锥面上，圆锥半顶角由 angle 反推
 */
export function pyramidal({ center, ligands, angle = 107 }) {
  const atoms = [[center, 0, 0, 0]];
  const bonds = [];
  // 三个配体在圆锥面上，方位角互成 120°，极角相同
  // 由键角反推极角 θ：cos(angle) = cos²θ + sin²θ·cos(120°)
  const ca = Math.cos((angle * Math.PI) / 180);
  const c120 = Math.cos((120 * Math.PI) / 180);   // -0.5
  // cos²θ (1 - c120) = ca - c120
  const cos2 = (ca - c120) / (1 - c120);
  const cosT = Math.sqrt(Math.max(0, Math.min(1, cos2)));
  const sinT = Math.sqrt(1 - cosT * cosT);
  ligands.forEach(([sym, order], i) => {
    const d = lenOf(center, sym, order);
    const ph = (i * 120 * Math.PI) / 180;
    atoms.push([
      sym,
      r4(d * sinT * Math.cos(ph)),
      r4(d * cosT),
      r4(d * sinT * Math.sin(ph)),
    ]);
    bonds.push([0, i + 1, order]);
  });
  return { atoms, bonds };
}

/**
 * 平面四边形（正方形）：中心在原点，4 个配体互成 90°
 */
export function square({ center, ligands }) {
  const atoms = [[center, 0, 0, 0]];
  const bonds = [];
  ligands.forEach(([sym, order], i) => {
    const d = lenOf(center, sym, order);
    const th = (i * 90 * Math.PI) / 180;
    atoms.push([sym, r4(d * Math.cos(th)), r4(d * Math.sin(th)), 0]);
    bonds.push([0, i + 1, order]);
  });
  return { atoms, bonds };
}

/**
 * 组合：把多个片段拼成一个分子（片段之间按 offset 平移）
 * 用于 CH₃COOH、Na₂SO₄ 这类多中心分子
 */
export function assemble(parts) {
  const atoms = [], bonds = [];
  for (const p of parts) {
    const base = atoms.length;
    const { g, offset = [0, 0, 0] } = p;
    for (const a of g.atoms) atoms.push([a[0], r4(a[1] + offset[0]), r4(a[2] + offset[1]), r4(a[3] + offset[2])]);
    for (const b of g.bonds) bonds.push([b[0] + base, b[1] + base, b[2]]);
  }
  return { atoms, bonds };
}

/** 在已有分子上追加原子与键 */
export function attach(mol, atom, bonds = []) {
  const idx = mol.atoms.length;
  mol.atoms.push(atom);
  for (const b of bonds) mol.bonds.push([b[0], b[1] === -1 ? idx : b[1], b[2]]);
  return mol;
}

/**
 * 从锚点原子出发，沿指定方向放置一个新原子，距离恰好为文献键长
 * @param mol      分子（会被修改）
 * @param anchor   锚点原子索引
 * @param sym      新原子元素符号
 * @param dir      方向向量 [x,y,z]（不必归一化）
 * @param order    与锚点的键级（用于查键长）
 * @param fallback 查不到键长时的默认距离（Å）
 * @returns 新原子的索引
 */
export function place(mol, anchor, sym, dir, order = 1, fallback) {
  const A = mol.atoms[anchor];
  const n = Math.hypot(dir[0], dir[1], dir[2]);
  if (n < 1e-9) throw new Error('place: 方向向量不能为零');
  const d = lenOf(A[0], sym, order, fallback);
  const i = mol.atoms.length;
  mol.atoms.push([
    sym,
    r4(A[1] + (dir[0] / n) * d),
    r4(A[2] + (dir[1] / n) * d),
    r4(A[3] + (dir[2] / n) * d),
  ]);
  mol.bonds.push([anchor, i, order]);
  return i;
}

/**
 * 从锚点原子出发，沿「远离参考点」的方向放置新原子
 * @param mol     分子
 * @param anchor  锚点原子索引
 * @param ref     参考点原子索引（新原子放在 anchor 背离 ref 的方向）
 * @param sym     新原子元素符号
 * @param tilt    方向偏转（[dx,dy,dz]，会叠加到背离方向上，避免共线重叠）
 * @param order   键级
 * @param fallback 默认距离
 */
export function placeAway(mol, anchor, ref, sym, tilt = [0, 0, 0], order = 1, fallback) {
  const A = mol.atoms[anchor], R = mol.atoms[ref];
  const dir = [
    A[1] - R[1] + tilt[0],
    A[2] - R[2] + tilt[1],
    A[3] - R[3] + tilt[2],
  ];
  return place(mol, anchor, sym, dir, order, fallback);
}

/**
 * 在两个锚点原子的角平分线外侧放置一个新原子
 * 新原子到两个锚点的距离相等（均为文献键长）
 *
 * 几何：设两锚点 A、B 中点 M，新原子 P 在过 M 且垂直于 AB 的方向上，
 * 使 |PA| = |PB| = d。则 |PM| = sqrt(d² - (|AB|/2)²)
 *
 * @param mol      分子
 * @param a        锚点 1 索引
 * @param b        锚点 2 索引
 * @param sym      新原子元素符号
 * @param tilt     垂直方向上的偏转（决定从哪个方向伸出）
 * @param order    键级
 * @param fallback 默认距离
 * @returns 新原子索引
 */
export function placeBisect(mol, a, b, sym, tilt = [0, 0, 1], order = 1, fallback) {
  const A = mol.atoms[a], B = mol.atoms[b];
  const M = [(A[1] + B[1]) / 2, (A[2] + B[2]) / 2, (A[3] + B[3]) / 2];
  const half = Math.hypot(A[1] - B[1], A[2] - B[2], A[3] - B[3]) / 2;
  const d = lenOf(A[0], sym, order, fallback);
  // 垂直方向：把 tilt 投影到垂直于 AB 的平面
  const ab = [A[1] - B[1], A[2] - B[2], A[3] - B[3]];
  const abN = Math.hypot(...ab);
  let perp = [...tilt];
  if (abN > 1e-9) {
    const dot = (tilt[0] * ab[0] + tilt[1] * ab[1] + tilt[2] * ab[2]) / (abN * abN);
    perp = [tilt[0] - dot * ab[0], tilt[1] - dot * ab[1], tilt[2] - dot * ab[2]];
  }
  const pn = Math.hypot(...perp);
  if (pn < 1e-9) perp = [0, 0, 1];
  const pn2 = Math.hypot(...perp);
  const h = Math.sqrt(Math.max(0.01, d * d - half * half));
  const i = mol.atoms.length;
  mol.atoms.push([
    sym,
    r4(M[0] + (perp[0] / pn2) * h),
    r4(M[1] + (perp[1] / pn2) * h),
    r4(M[2] + (perp[2] / pn2) * h),
  ]);
  mol.bonds.push([a, i, order]);
  mol.bonds.push([b, i, order]);
  return i;
}

/**
 * 刚体变换：先旋转使片段的参考方向 refDir 对齐到 dir，再平移使锚点原子落在 target
 *
 * 旋转用罗德里格斯公式。refDir 与 dir 同向时不做旋转；反向时绕任意垂直轴转 180°。
 * 不修改原片段，返回新片段。
 *
 * @param g          片段 { atoms, bonds }
 * @param anchorIdx  锚点原子索引（变换后落在 target）
 * @param target     目标位置 [x, y, z]（Å）
 * @param dir        目标方向（不必归一化）
 * @param refDir     片段自身的参考方向，默认 +z
 * @returns 新片段 { atoms, bonds }
 */
export function transform(g, anchorIdx, target, dir, refDir = [0, 0, 1]) {
  const norm = (v) => {
    const n = Math.hypot(v[0], v[1], v[2]);
    return n < 1e-9 ? [0, 0, 1] : [v[0] / n, v[1] / n, v[2] / n];
  };
  const a = norm(refDir), b = norm(dir);
  const cosT = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));

  let rot;
  if (sinT < 1e-9) {
    if (cosT > 0) {
      rot = (v) => [v[0], v[1], v[2]];          // 同向：恒等变换
    } else {
      // 反向：取一个垂直于 a 的轴转 180°
      const s = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const d = s[0] * a[0] + s[1] * a[1] + s[2] * a[2];
      const k = norm([s[0] - d * a[0], s[1] - d * a[1], s[2] - d * a[2]]);
      rot = (v) => {
        const kd = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
        return [2 * kd * k[0] - v[0], 2 * kd * k[1] - v[1], 2 * kd * k[2] - v[2]];
      };
    }
  } else {
    const k = [
      (a[1] * b[2] - a[2] * b[1]) / sinT,
      (a[2] * b[0] - a[0] * b[2]) / sinT,
      (a[0] * b[1] - a[1] * b[0]) / sinT,
    ];
    const c = cosT, s = sinT;
    rot = (v) => {
      const kd = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
      const kx = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
      return [
        v[0] * c + kx[0] * s + k[0] * kd * (1 - c),
        v[1] * c + kx[1] * s + k[1] * kd * (1 - c),
        v[2] * c + kx[2] * s + k[2] * kd * (1 - c),
      ];
    };
  }

  const A = g.atoms[anchorIdx];
  const Ar = rot([A[1], A[2], A[3]]);
  const off = [target[0] - Ar[0], target[1] - Ar[1], target[2] - Ar[2]];
  return {
    atoms: g.atoms.map((at) => {
      const r = rot([at[1], at[2], at[3]]);
      return [at[0], r4(r[0] + off[0]), r4(r[1] + off[1]), r4(r[2] + off[2])];
    }),
    bonds: g.bonds.map((b) => [b[0], b[1], b[2]]),
  };
}


