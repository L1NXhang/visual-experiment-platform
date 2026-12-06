/**
 * molecules-org.js — 有机化学模式的分子几何聚合层
 *
 * 几何数据分两个文件写（单文件会超过 1500 行，不利于维护与并行编辑）：
 *   molecules-org-hydro.js  烃 / 卤代烃 / 芳香族
 *   molecules-org-oxy.js    醇 醚 醛 酮 羧酸 酯 含氮 糖 + 聚合物重复单元
 *
 * 本文件只做聚合 + 提供「有机模式查几何」的入口，不含任何坐标。
 *
 * 聚合物重复单元不是独立分子：几何里带 stubs（链延伸方向），
 * 视图据此画虚线表示「链向两端继续」。原子数与单体加聚/缩聚的化学计量严格对应，
 * 所以反应库的原子守恒检查能通过。
 */
import { ORG_MOLECULES_HYDRO, ORG_META_HYDRO } from './molecules-org-hydro.js';
import { ORG_MOLECULES_OXY, ORG_META_OXY } from './molecules-org-oxy.js';
import { MOLECULES } from './molecules.js';

/** 有机分子几何：id → { atoms, bonds, stubs? } */
export const ORG_MOLECULES = { ...ORG_MOLECULES_HYDRO, ...ORG_MOLECULES_OXY };

/** 有机分子元数据：id → { name, formula, cls, groups, mw, state, color, polarity, hyb, lit?, src, note?, polymer? } */
export const ORG_MOLECULE_META = { ...ORG_META_HYDRO, ...ORG_META_OXY };

/** 分类展示顺序（分子库左侧筛选用） */
export const ORG_CLASSES = [
  '烷烃', '环烷烃', '烯烃', '二烯烃', '炔烃', '芳香烃', '卤代烃',
  '醇', '酚', '醚', '醛', '酮', '羧酸', '羧酸盐', '醇盐', '酚盐', '酯',
  '胺', '氨基酸', '糖', '聚合物',
];

/**
 * 有机模式查几何：先查有机库，再退到主库（无机反应物如 H₂O / Br₂ / NaOH 走主库），
 * 最后按单原子兜底（金属单质等）。
 */
export function orgGeomOf(id) {
  if (ORG_MOLECULES[id]) return ORG_MOLECULES[id];
  if (MOLECULES[id]) return MOLECULES[id];
  const m = String(id).match(/^([A-Z][a-z]?)$/);
  if (m) return { atoms: [[m[1], 0, 0, 0]], bonds: [] };
  return null;
}

/** 该 id 是否是聚合物重复单元（几何里带 stubs） */
export function isRepeatUnit(id) {
  const g = ORG_MOLECULES[id];
  return !!(g && g.stubs && g.stubs.length);
}

/** 分子库列表：按分类顺序排好，附几何原子数 */
export function orgMoleculeList() {
  const order = new Map(ORG_CLASSES.map((c, i) => [c, i]));
  return Object.keys(ORG_MOLECULES)
    .map((id) => ({ id, ...ORG_MOLECULE_META[id], atoms: ORG_MOLECULES[id].atoms.length }))
    .sort((a, b) => {
      const ca = order.has(a.cls) ? order.get(a.cls) : 99;
      const cb = order.has(b.cls) ? order.get(b.cls) : 99;
      return ca - cb || String(a.name).localeCompare(String(b.name), 'zh-CN');
    });
}
