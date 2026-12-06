/**
 * chemdata.js — 化学参考数据（文献值）
 *
 * 数据来源：
 *   [1] 键长、键能：Huheey, Inorganic Chemistry, 附录 A-21 ~ A-34
 *       （经 Wired Chemist 整理：wiredchemist.com/chemistry/data/bond_energies_lengths.html）
 *   [2] 平均键长：Wells, A. F. Structural Inorganic Chemistry, 5th ed.,
 *       Clarendon: Oxford, 1984, p. 289 & 1288
 *       （经威斯康星大学开放教材 Appendix G 转载）
 *   [3] 共价半径：Slater, J. C. J. Chem. Phys. 1964, 41, 3199；
 *       Clementi, E.; Raimondi, D. L.
 *   [4] CPK 配色：Corey–Pauling–Koltun 惯例，Jmol 标准色表
 *   [5] VSEPR 键角：价层电子对互斥理论标准表
 *
 * 单位：键长 pm（1 Å = 100 pm）；半径 pm；角度 度。
 */

/* ---------------------------------------------------------------- 键长 */
/**
 * 键长表（pm）。键的写法：电负性小的在前。
 * 数字为文献平均值，实际分子中会因共轭、取代基、晶格环境有 1–5 pm 偏差。
 */
export const BOND_LENGTH = {
  // 氢键
  'H-H': 74, 'C-H': 109, 'N-H': 101, 'O-H': 96, 'S-H': 134,
  'F-H': 92, 'Cl-H': 127, 'Br-H': 141, 'I-H': 161, 'Si-H': 148, 'P-H': 144,

  // 碳碳
  'C-C': 154, 'C=C': 134, 'C≡C': 120,

  // 碳与其他
  'C-N': 147, 'C=N': 129, 'C≡N': 116,
  'C-O': 143, 'C=O': 120, 'C≡O': 113,
  'C-S': 182, 'C=S': 160,
  'C-F': 135, 'C-Cl': 177, 'C-Br': 194, 'C-I': 214,
  'C-Si': 185, 'C-P': 184,

  // 氮
  'N-N': 145, 'N=N': 125, 'N≡N': 110,
  'N-O': 140, 'N=O': 121,
  'N-F': 136, 'N-Cl': 175,

  // 氧
  'O-O': 148, 'O=O': 121,

  // 硫
  'S-S': 205, 'S=S': 149, 'S-O': 157, 'S=O': 143,
  'S-F': 156, 'S-Cl': 207,

  // 磷
  'P-P': 221, 'P-O': 163, 'P=O': 150, 'P-F': 154, 'P-Cl': 203,

  // 硅
  'Si-O': 163, 'Si-Si': 233, 'Si-F': 160, 'Si-Cl': 202,

  // 卤素单质
  'F-F': 142, 'Cl-Cl': 199, 'Br-Br': 228, 'I-I': 267,

  // 金属卤化物 / 氧化物（多为离子键，值为晶格中的最近邻距离）
  'Na-Cl': 236, 'K-Cl': 267, 'Na-Br': 250, 'K-Br': 282,
  'Na-I': 271, 'K-I': 305, 'Na-F': 193, 'K-F': 217,
  'Ag-Cl': 228, 'Ag-I': 254, 'Ag-Br': 248,
  'Mg-O': 210, 'Ca-O': 240, 'Ba-O': 285,
  'Mg-Cl': 218, 'Ca-Cl': 248, 'Ba-Cl': 270,
  'Al-Cl': 206, 'Fe-Cl': 215, 'Cu-Cl': 205, 'Zn-Cl': 205,
  'Mn-Cl': 230, 'Cu-O': 185, 'Zn-O': 190, 'Fe-O': 195, 'Al-O': 185,
  'Ca-C': 230, 'Na-O': 240, 'K-O': 270,

  // 扩充：Wells《Structural Inorganic Chemistry》5th ed. 与常见晶体结构数据。
  // 只收有把握的值；没把握的键不进表，几何那边按共价半径和估算，
  // audit-geom 会把它们列在「无文献值的键」里供人工判断。
  'B-O': 136,                    // B₂O₃ / H₃BO₃ 的平面三角形 BO₃
  'Xe-F': 195,                   // XeF₂ 198、XeF₄ 195、XeF₆ 189，取 195
  'H-Se': 146,                   // H₂Se
  'Se=O': 162,                   // 气态 SeO₂
  'As-Cl': 216,                  // AsCl₃
  'Bi-Cl': 248,                  // BiCl₃
  'Ti-O': 196,                   // 金红石 TiO₂
  'Sn-O': 206,                   // SnO₂
  'Cr-O': 196,                   // Cr₂O₃
  'Ni-O': 209,                   // NiO
  'Co-O': 213,                   // CoO
  'Cd-S': 252,                   // CdS
  'Sr-O': 257,                   // SrO
  'Li-O': 200,                   // Li₂O
  'Au-Cl': 226,                  // AuCl₃
  'As-O': 178,                   // As₄O₆ 中的 As—O
  'V=O': 159, 'V-O': 178,        // V₂O₅：端位 V=O 1.58 Å，桥联 V—O 1.78 Å
  'W=O': 171,                    // WO₃ 端位
  'Mo=O': 167,                   // MoO₃ 端位

  // 高中补充（molecules-hs.js 用到）。来源同上，晶格最近邻距离。
  // 注意 Cl—O 没有登记：HClO / ClO⁻ 约 169 pm，ClO₃⁻ 约 149 pm，
  // 一个值覆盖不了两种环境，留在「无文献值」里由人工判断。
  'Ag-O': 205,                   // Ag₂O
  'Cu-S': 232,                   // Cu₂S / CuS
  'Na-S': 282,                   // Na₂S
  'Pb-O': 230,                   // PbO
  'Pb-S': 299,                   // 方铅矿 PbS
  'Pb-I': 318,                   // PbI₂
  'Hg-O': 203,                   // HgO
  'Hg-S': 258,                   // HgS
};

/** 查键长：自动尝试两种元素顺序 */
export function bondLength(a, b, order = 1) {
  const mark = order === 1 ? '-' : order === 2 ? '=' : '≡';
  const k1 = `${a}${mark}${b}`;
  const k2 = `${b}${mark}${a}`;
  if (BOND_LENGTH[k1] !== undefined) return BOND_LENGTH[k1];
  if (BOND_LENGTH[k2] !== undefined) return BOND_LENGTH[k2];
  // 退而求其次：用单键值
  if (order > 1) {
    const s1 = `${a}-${b}`, s2 = `${b}-${a}`;
    if (BOND_LENGTH[s1] !== undefined) return BOND_LENGTH[s1];
    if (BOND_LENGTH[s2] !== undefined) return BOND_LENGTH[s2];
  }
  return null;
}

/* ---------------------------------------------------------------- 半径 */
/**
 * 共价半径（pm）—— 球棍模型里原子的显示半径基准
 * 球棍模型习惯上用「共价半径 × 0.25~0.3」，这样键才露得出来。
 */
export const COVALENT_R = {
  H: 37, B: 84, C: 77, N: 74, O: 74, F: 71,
  Na: 157, Mg: 141, Al: 121, Si: 111, P: 107, S: 105, Cl: 102,
  K: 203, Ca: 176, Mn: 139, Fe: 132, Cu: 132, Zn: 122,
  Br: 120, Ag: 145, I: 139, Ba: 215,
};

/** 球棍模型：原子球半径（Å）= 共价半径 × 0.28 */
export const BALL_SCALE = 0.28;

/** 空间填充模型：原子球半径（Å）= 范德华半径 */
export const VDW_R = {
  H: 120, C: 170, N: 155, O: 152, F: 147, Cl: 175,
  Br: 185, I: 198, S: 180, P: 180, Si: 210, B: 192,
  Na: 227, K: 275, Mg: 173, Ca: 231, Al: 184, Fe: 194,
  Cu: 140, Zn: 139, Ag: 172, Ba: 268, Mn: 205,
};

/* ---------------------------------------------------------------- 配色 */
/**
 * CPK 配色（Jmol 标准色表）
 * H 白、C 深灰、N 蓝、O 红、S 黄、P 橙、卤素绿、金属按各自色
 */
export const CPK = {
  H: '#FFFFFF', B: '#FFB5B5', C: '#909090', N: '#3050F8', O: '#FF0D0D',
  F: '#90E050', Na: '#AB5CF2', Mg: '#8AFF00', Al: '#BFA6A6', Si: '#F0C8A0',
  P: '#FF8000', S: '#FFFF30', Cl: '#1FF01F', K: '#8F40D4', Ca: '#3DFF00',
  Mn: '#9C7AC7', Fe: '#E06633', Cu: '#C88033', Zn: '#7D80B0',
  Br: '#A62929', Ag: '#C0C0C0', I: '#940094', Ba: '#00C900',
  // 扩充（Jmol / CPK 标准色表）
  Li: '#CC80FF', Be: '#C2FF00', Ti: '#BFC2C7', V: '#A6A6AB', Cr: '#8A99C7',
  Co: '#F090A0', Ni: '#50D050', Ga: '#C28F8F', Ge: '#668F8F', As: '#BD80E3',
  Se: '#FFA100', Rb: '#702EB0', Sr: '#00FF00', Zr: '#94E0E0', Nb: '#73C2C9',
  Mo: '#54B5B5', Ru: '#248F8F', Rh: '#0A7D8C', Pd: '#006985', Cd: '#FFD98F',
  In: '#A67573', Sn: '#668080', Sb: '#9E63B5', Te: '#D47A00', Cs: '#57178F',
  La: '#70D4FF', Hf: '#4DC2FF', Ta: '#4DA6FF', W: '#2194D6', Re: '#267DAB',
  Os: '#266696', Ir: '#175487', Pt: '#D0D0E0', Au: '#FFD123', Hg: '#B8B8D0',
  Tl: '#A6544D', Pb: '#575961', Bi: '#9E4FB5', He: '#D9FFFF', Ne: '#B3E3F5',
  Ar: '#80D1E3', Kr: '#5CB8D1', Xe: '#429EB0', Rn: '#428296',
};

export function cpkOf(sym) {
  return CPK[sym] || '#C878D8';
}

/* ---------------------------------------------------------------- VSEPR */
/**
 * VSEPR 几何：电子域数 → 理想键角与杂化
 * 孤电子对会压缩键角：lp-lp > lp-bp > bp-bp
 */
export const VSEPR = {
  2: { shape: '直线形', angle: 180, hyb: 'sp', example: 'CO₂、BeCl₂' },
  3: { shape: '平面三角形', angle: 120, hyb: 'sp²', example: 'BF₃、SO₃' },
  4: { shape: '四面体', angle: 109.5, hyb: 'sp³', example: 'CH₄' },
  5: { shape: '三角双锥', angle: 90, hyb: 'sp³d', example: 'PCl₅' },
  6: { shape: '八面体', angle: 90, hyb: 'sp³d²', example: 'SF₆' },
};

/**
 * 常见分子的实测键角（度）
 * 孤电子对使键角小于理想值：CH₄ 109.5° → NH₃ 107° → H₂O 104.5°
 */
export const BOND_ANGLE = {
  CH4: { angle: 109.5, shape: '正四面体', note: 'sp³，无孤电子对' },
  NH3: { angle: 107, shape: '三角锥形', note: 'sp³，1 对孤电子对压缩键角' },
  H2O: { angle: 104.5, shape: 'V 形（折线形）', note: 'sp³，2 对孤电子对压缩更明显' },
  H2S: { angle: 92, shape: 'V 形', note: '中心原子半径大，键角接近 90°' },
  SO2: { angle: 119, shape: 'V 形', note: 'sp²，1 对孤电子对，键角略小于 120°' },
  NO2: { angle: 134, shape: 'V 形', note: 'sp²，1 个单电子，键角大于 120°' },
  CO2: { angle: 180, shape: '直线形', note: 'sp，每个 C=O 算 1 个电子域' },
  C2H4: { angle: 120, shape: '平面形', note: '每个 C 为 sp²' },
  C2H2: { angle: 180, shape: '直线形', note: '每个 C 为 sp' },
  BF3: { angle: 120, shape: '平面三角形', note: 'sp²，无孤电子对' },
  PCl5: { angle: 90, shape: '三角双锥', note: 'sp³d，轴向 90°、赤道 120°' },
  SF6: { angle: 90, shape: '正八面体', note: 'sp³d²' },

  // 扩充。注意：audit-geom 会把中心原子的**所有**键角对都跟这个值比，
  // 所以只登记「中心原子上所有键角都相等」的分子。
  // XeF₄（正方形，90° 与 180° 并存）、XeF₆（八面体）不能登记，否则 180° 那些对会被判错。
  H2Se: { angle: 91, shape: 'V 形', note: '中心原子半径更大，键角比 H₂S 的 92° 还小' },
  SeO2: { angle: 119, shape: 'V 形', note: 'sp²，1 对孤电子对' },
  AsCl3: { angle: 98, shape: '三角锥形', note: 'sp³，1 对孤电子对，键角压缩明显' },
  BiCl3: { angle: 93, shape: '三角锥形', note: '中心原子更大，键角接近 90°' },
  H3BO3: { angle: 120, shape: '平面三角形', note: 'B 为 sp²，3 个 —OH 互成 120°' },
  XeF2: { angle: 180, shape: '直线形', note: 'sp³d，3 对孤电子对占赤道位' },
};

/* ---------------------------------------------------------------- 键级 */
/** 键级的显示：单键 1 根柱、双键 2 根、三键 3 根 */
export const BOND_ORDER_TEXT = { 1: '单键', 2: '双键', 3: '三键' };

/**
 * 常见多重键的键能（kJ/mol）—— 解释「为什么双键不等于两个单键」
 */
export const BOND_ENERGY = {
  'C-C': 346, 'C=C': 602, 'C≡C': 835,
  'C-O': 358, 'C=O': 799, 'C≡O': 1072,
  'C-N': 305, 'C=N': 615, 'C≡N': 887,
  'N-N': 167, 'N=N': 418, 'N≡N': 942,
  'O-O': 142, 'O=O': 494,
};
