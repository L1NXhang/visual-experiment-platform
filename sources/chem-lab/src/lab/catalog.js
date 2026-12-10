/**
 * 微观实验的严格目录。
 *
 * 这里不提供“按化学式猜结构”的入口：自由探索页的推测结构只用于该页面临时
 * 教学展示，绝不进入 Agent 可加载结构集合。无机目录由两部分组成：
 *   1. molecules.js 中已有显式几何的物质 / 结构片段；
 *   2. 反应库中以单原子形式表示的单质（如 Fe、C）。
 * 离子化合物和混合物条目同样只是页面已有的结构单元，不冒充独立分子。
 */
import { MOLECULES } from '../molecules.js';
import { SUBSTANCES } from '../reactions.js';
import {
  ORG_MOLECULES,
  ORG_MOLECULE_META,
  orgGeomOf,
} from '../molecules-org.js';
import { ORG_REACTIONS } from '../reactions-org.js';

const SINGLE_ATOM_ID = /^([A-Z][a-z]?)$/;

export function singleAtomGeometry(symbol) {
  if (!SINGLE_ATOM_ID.test(String(symbol || ''))) return null;
  return { atoms: [[symbol, 0, 0, 0]], bonds: [] };
}

/** 与 reactView.geomOf 保持一致的纯数据查询，避免 Node 测试依赖 WebGL。 */
export function inorganicGeomOf(id) {
  if (MOLECULES[id]) return MOLECULES[id];
  const substance = SUBSTANCES[id];
  if (substance) {
    const mono = SINGLE_ATOM_ID.exec(substance.formula);
    if (mono) return singleAtomGeometry(mono[1]);
  }
  return singleAtomGeometry(id);
}

export const INORGANIC_STRUCTURE_IDS = Object.freeze([
  ...new Set([
    ...Object.keys(MOLECULES),
    ...Object.keys(SUBSTANCES).filter((id) => {
      const formula = SUBSTANCES[id]?.formula || '';
      return SINGLE_ATOM_ID.test(id) || SINGLE_ATOM_ID.test(formula);
    }),
  ]),
].sort());

export const ORGANIC_MOLECULE_IDS = Object.freeze(Object.keys(ORG_MOLECULES).sort());
export const ORGANIC_ROUTE_IDS = Object.freeze(ORG_REACTIONS.map((route) => route.id));
export const STRUCTURE_DISPLAY_MODES = Object.freeze(['ball', 'space']);
export const ORGANIC_DISPLAY_MODES = Object.freeze(['ball', 'space', 'skeleton']);
export const ATOM_DISPLAY_MODES = Object.freeze(['cloud', 'shell', 'ball']);
export const REACTANT_STATES = Object.freeze(['solid', 'liquid', 'gas', 'aq']);

export function organicRouteOf(id) {
  return ORG_REACTIONS.find((route) => route.id === id) || null;
}

export function organicMoleculeMeta(id) {
  return ORG_MOLECULE_META[id] || null;
}

export function organicStructureGeometry(id) {
  if (!Object.hasOwn(ORG_MOLECULES, id)) return null;
  return ORG_MOLECULES[id];
}

/** 反应路线中的无机反应物仍由主几何库提供；路线本身不能由调用方替换。 */
export function organicRouteGeometry(id) {
  return orgGeomOf(id);
}

export function supportedStructureSet(kind) {
  if (kind === 'inorganic') return INORGANIC_STRUCTURE_IDS;
  if (kind === 'organicMolecule') return ORGANIC_MOLECULE_IDS;
  if (kind === 'organicRoute') return ORGANIC_ROUTE_IDS;
  throw new TypeError(`unknown structure set: ${kind}`);
}
