/**
 * 结构文档与测量的纯函数层。
 *
 * 支持的文档是“目录内结构的受控视图”，不是任意分子编辑器：
 * {
 *   schemaVersion: 1,
 *   moleculeId: "H2O",
 *   atomIndices?: [0, 1, 2],       // 0-based，必须是目录几何中存在的原子
 *   bondIndices?: [0, 1],          // 0-based，必须是目录几何中存在的键
 *   display?: { mode?: "ball" | "space", highlightAtoms?: [...] }
 * }
 * 不接受 atoms/bonds/elements/coordinates 等替换字段；因此不存在把任意代码、
 * 元素或坐标交给渲染器的通道。省略 atomIndices/bondIndices 表示完整结构。
 */
import {
  inorganicGeomOf,
  organicStructureGeometry,
} from './catalog.js';

export class StructureError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'StructureError';
    this.code = code;
    this.field = details.field || 'document';
    this.details = details;
  }
}

export function cloneGeometry(geometry) {
  if (!geometry) return null;
  return {
    atoms: geometry.atoms.map((atom) => [...atom]),
    bonds: geometry.bonds.map((bond) => [...bond]),
    ...(geometry.stubs ? { stubs: geometry.stubs.map((stub) => [...stub]) } : {}),
  };
}

function invalid(message, details) {
  return new StructureError('INVALID_STRUCTURE_DOCUMENT', message, details);
}

function unsupported(id, allowed) {
  return new StructureError(
    'UNSUPPORTED_STRUCTURE',
    `结构 ${JSON.stringify(id)} 不在本实验已支持的结构目录中；不生成任意结构。`,
    { field: 'document.moleculeId', requestedId: id, allowedCount: allowed.length },
  );
}

function validateIndexList(value, name, length) {
  if (value === undefined) return null;
  if (!Array.isArray(value)) throw invalid(`${name} 必须是数组`, { field: `document.${name}` });
  if (value.length > length) {
    throw invalid(`${name} 数量超过目录条目数`, {
      field: `document.${name}`, maxItems: length,
    });
  }
  const seen = new Set();
  for (const index of value) {
    if (!Number.isInteger(index) || index < 0 || index >= length) {
      throw new StructureError('INVALID_ATOM_OR_BOND_REFERENCE',
        `${name} 含越界或非整数下标 ${String(index)}；有效范围 0..${length - 1}。`, {
          field: `document.${name}`, index, min: 0, max: length - 1,
        });
    }
    if (seen.has(index)) {
      throw invalid(`${name} 不得重复`, { field: `document.${name}`, index });
    }
    seen.add(index);
  }
  return [...value].sort((a, b) => a - b);
}

/**
 * 校验并规范化结构文档。
 * @param {unknown} raw
 * @param {'inorganic'|'organic'} kind
 * @param {{displayModes?: readonly string[], allowedIds?: readonly string[]}} options
 */
export function normalizeStructureDocument(raw, kind, options = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw invalid('document 必须是普通对象', { field: 'document' });
  }
  const allowedKeys = new Set([
    'schemaVersion', 'moleculeId', 'atomIndices', 'bondIndices', 'display',
  ]);
  const extra = Object.keys(raw).filter((key) => !allowedKeys.has(key));
  if (extra.length) {
    throw invalid('结构文档含未开放字段；本接口只接受目录 ID 和已有原子/键引用', {
      field: 'document', unknownFields: extra,
    });
  }
  if (raw.schemaVersion !== 1) {
    throw invalid('结构文档 schemaVersion 必须为 1', { field: 'document.schemaVersion' });
  }
  if (typeof raw.moleculeId !== 'string' || !raw.moleculeId) {
    throw invalid('moleculeId 必须是非空字符串', { field: 'document.moleculeId' });
  }
  const geometry = kind === 'organic'
    ? organicStructureGeometry(raw.moleculeId)
    : inorganicGeomOf(raw.moleculeId);
  const allowedIds = options.allowedIds;
  if (!geometry || (allowedIds && !allowedIds.includes(raw.moleculeId))) {
    throw unsupported(raw.moleculeId, allowedIds || []);
  }

  const atomIndices = validateIndexList(raw.atomIndices, 'atomIndices', geometry.atoms.length);
  const bondIndices = validateIndexList(raw.bondIndices, 'bondIndices', geometry.bonds.length);

  let display = {};
  if (raw.display !== undefined) {
    if (!raw.display || typeof raw.display !== 'object' || Array.isArray(raw.display)) {
      throw invalid('display 必须是对象', { field: 'document.display' });
    }
    const displayExtra = Object.keys(raw.display).filter((key) => key !== 'mode');
    if (displayExtra.length) {
      throw invalid('display 仅允许 mode', {
        field: 'document.display', unknownFields: displayExtra,
      });
    }
    const modes = options.displayModes || ['ball', 'space'];
    if (raw.display.mode !== undefined && !modes.includes(raw.display.mode)) {
      throw new StructureError('UNSUPPORTED_DISPLAY_MODE',
        `显示模式 ${String(raw.display.mode)} 不受支持`, {
          field: 'document.display.mode', allowed: [...modes],
        });
    }
    // 当前三维查看器没有原子选择高亮通道；保留该字段只会造成“已高亮”的
    // 错误预期，因此目录文档只开放真实生效的 display.mode。
    if (raw.display.highlightAtoms !== undefined) {
      throw invalid('当前版本不支持 display.highlightAtoms；原子选择请使用顶层 atomIndices', {
        field: 'document.display.highlightAtoms',
      });
    }
    display = {
      ...(raw.display.mode !== undefined ? { mode: raw.display.mode } : {}),
    };
  }

  // 选中的键必须引用仍在 atomIndices 中的原子，避免返回孤立的键引用。
  if (atomIndices && bondIndices) {
    const atoms = new Set(atomIndices);
    for (const bi of bondIndices) {
      const [a, b] = geometry.bonds[bi];
      if (!atoms.has(a) || !atoms.has(b)) {
        throw new StructureError('INVALID_ATOM_OR_BOND_REFERENCE',
          `bondIndices[${bi}] 引用了未包含在 atomIndices 中的原子 ${a}/${b}。`, {
            field: 'document.bondIndices', bondIndex: bi, atomIndices: [a, b],
          });
      }
    }
  }

  return {
    schemaVersion: 1,
    moleculeId: raw.moleculeId,
    atomIndices,
    bondIndices,
    display,
    // 仅供适配器内部使用；不会作为参数/结果接受任意用户几何。
    geometry,
  };
}

export function structureSummary(document) {
  const geometry = document.geometry;
  const atomSet = document.atomIndices ? new Set(document.atomIndices) : null;
  const bondSet = document.bondIndices ? new Set(document.bondIndices) : null;
  const atoms = geometry.atoms.filter((_, index) => !atomSet || atomSet.has(index));
  const bonds = geometry.bonds.filter((_, index) => {
    if (bondSet) return bondSet.has(index);
    if (!atomSet) return true;
    const [a, b] = geometry.bonds[index];
    return atomSet.has(a) && atomSet.has(b);
  });
  const elements = {};
  for (const atom of atoms) elements[atom[0]] = (elements[atom[0]] || 0) + 1;
  return {
    schemaVersion: 1,
    moleculeId: document.moleculeId,
    atomCount: atoms.length,
    bondCount: bonds.length,
    totalAtomCount: geometry.atoms.length,
    totalBondCount: geometry.bonds.length,
    elements,
    atomIndices: document.atomIndices,
    bondIndices: document.bondIndices,
    display: document.display,
    repeatUnit: Array.isArray(geometry.stubs) && geometry.stubs.length > 0,
  };
}

const distance = (a, b) => Math.hypot(a[1] - b[1], a[2] - b[2], a[3] - b[3]);

/** 对目录几何本身计算测量；不根据任意坐标重建结构。 */
export function structureMeasurements(document, { precision = 4 } = {}) {
  const geometry = document.geometry;
  const selectedAtoms = document.atomIndices
    || geometry.atoms.map((_, index) => index);
  const selectedBonds = document.bondIndices
    || geometry.bonds
      .map((_, index) => index)
      .filter((index) => {
        if (!document.atomIndices) return true;
        const [a, b] = geometry.bonds[index];
        return selectedAtoms.includes(a) && selectedAtoms.includes(b);
      });

  const bondLengthsPm = selectedBonds.map((index) => {
    const [a, b, order] = geometry.bonds[index];
    return {
      bondIndex: index,
      atomIndices: [a, b],
      elements: [geometry.atoms[a][0], geometry.atoms[b][0]],
      order,
      lengthPm: Math.round(distance(geometry.atoms[a], geometry.atoms[b]) * 1000) / 10,
    };
  });
  const lengths = bondLengthsPm.map((bond) => bond.lengthPm);
  const atomPositions = selectedAtoms.map((index) => geometry.atoms[index]);
  const centroid = [0, 0, 0];
  for (const atom of atomPositions) {
    centroid[0] += atom[1] / atomPositions.length;
    centroid[1] += atom[2] / atomPositions.length;
    centroid[2] += atom[3] / atomPositions.length;
  }
  const maxRadiusAngstrom = Math.max(0, ...atomPositions.map((atom) => Math.hypot(
    atom[1] - centroid[0], atom[2] - centroid[1], atom[3] - centroid[2],
  )));
  const atomCount = selectedAtoms.length;
  const bondCount = selectedBonds.length;
  return {
    atomCount,
    bondCount,
    bondLengthsPm,
    meanBondLengthPm: lengths.length
      ? Math.round(lengths.reduce((sum, value) => sum + value, 0) / lengths.length * 10) / 10
      : null,
    minBondLengthPm: lengths.length ? Math.min(...lengths) : null,
    maxBondLengthPm: lengths.length ? Math.max(...lengths) : null,
    maxRadiusAngstrom: Math.round(maxRadiusAngstrom * 10000) / 10000,
    precision,
    coordinateUnit: 'angstrom',
  };
}

/** 从一个原子出发寻找两邻原子，计算目录中的实际键角（度）。 */
export function bondAngleDegrees(geometry, center, a, b) {
  for (const index of [center, a, b]) {
    if (!Number.isInteger(index) || index < 0 || index >= geometry.atoms.length) {
      throw new StructureError('INVALID_ATOM_OR_BOND_REFERENCE',
        `键角原子下标 ${index} 越界`, { field: 'angle', index });
    }
  }
  const connected = (x, y) => geometry.bonds.some(([u, v]) => (
    (u === x && v === y) || (u === y && v === x)
  ));
  if (!connected(center, a) || !connected(center, b) || a === b) {
    throw new StructureError('INVALID_ATOM_OR_BOND_REFERENCE',
      '键角要求 center—a 与 center—b 都是当前目录结构中的键，且 a≠b。', {
        field: 'angle', center, a, b,
      });
  }
  const O = geometry.atoms[center];
  const v1 = [a, b].map(() => null);
  const A = geometry.atoms[a];
  const B = geometry.atoms[b];
  const u = [A[1] - O[1], A[2] - O[2], A[3] - O[3]];
  const v = [B[1] - O[1], B[2] - O[2], B[3] - O[3]];
  const denominator = Math.hypot(...u) * Math.hypot(...v);
  if (denominator < 1e-9) return null;
  const cosine = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / denominator;
  return Math.round(Math.acos(Math.max(-1, Math.min(1, cosine))) * 1800 / Math.PI) / 10;
}
