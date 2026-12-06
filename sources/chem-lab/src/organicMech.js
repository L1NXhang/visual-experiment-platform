/**
 * organicMech.js — 有机反应的原子映射与断键/成键推导
 *
 * 反应动画要回答两个问题：
 *   1. 产物里的每个原子是从反应物的哪个原子来的？（原子映射）
 *   2. 哪些键断了、哪些键成了、哪些键的键级变了？（断键/成键事件）
 *
 * 映射来源（按优先级）：
 *   A. 反应数据里显式声明的 `mech.map`（教学上必须精确的反应，如酯化「酸脱羟基、醇脱氢」）
 *   B. 自动映射：按「元素 + 邻居环境」迭代细化签名（类似 Morgan 算法），
 *      同签名按顺序配对，配不上的按元素配对，最后做一轮「尽量少断键」的局部交换优化。
 *
 * 为什么要 A：自动映射只能保证「化学上说得通」，不能保证「机理上正确」。
 *   酯化反应里酸的两个 O 和醇的 O 在反应物里环境相同（都连着 C 和 H），
 *   产物里酯基桥氧（连两个 C）与水的氧（连两个 H）也各不相同——
 *   两种映射的断键数一样多，自动映射无法区分，只能靠显式声明。
 *   声明格式：`mech: { map: [ [[反应物id, 原子索引], [产物id, 原子索引]], ... ] }`，
 *   只声明机理关键原子，其余原子自动补全。
 *
 * 断键/成键由映射直接推导，不需要人工列举：
 *   反应物里成键、映射后在产物里不成键 → 断键
 *   产物里成键、映射回反应物里不成键 → 成键
 *   两侧都成键但键级不同 → 键级变化（例如加聚反应 C=C → C—C）
 */
import { orgGeomOf } from './molecules-org.js';
import { SUBSTANCES, REACTION_TYPES } from './reactions.js';
import { ORG_SUBSTANCES, ORG_REACTION_TYPES, ORG_REACTIONS } from './reactions-org.js';
import { ORG_MECH_PINS } from './organicMechPins.js';

/** 有机模式用的物质表：主库 + 有机库（有机库覆盖同名条目） */
export const ORG_ALL_SUBSTANCES = { ...SUBSTANCES, ...ORG_SUBSTANCES };

/** 有机模式用的反应类型表：现有 10 种 + 新增 5 种 */
export const ORG_ALL_TYPES = { ...REACTION_TYPES, ...ORG_REACTION_TYPES };

export { ORG_REACTIONS };

/* ================================================================ 展开与展平 */
/**
 * 按化学计量系数把一侧的分子展开成实例列表。
 * 2CH₃COOH + 2Na → … 场景里要有 2 个乙酸分子，否则原子配对会错位。
 */
export function expandSide(ids, coefs) {
  const out = [];
  for (const id of ids) {
    const g = orgGeomOf(id);
    if (!g) continue;
    const k = Math.max(1, Math.round((coefs && coefs[id]) || 1));
    for (let i = 0; i < k; i++) out.push({ id, g });
  }
  return out;
}

/** 把分子实例展平成「原子数组 + 键数组」，原子下标是全局下标 */
function flatten(mols) {
  const atoms = [];
  const bonds = [];
  const inst = [];
  mols.forEach((m, mi) => {
    const base = atoms.length;
    inst.push({ ...m, base, index: mi });
    m.g.atoms.forEach((a, ai) => {
      atoms.push({ sym: a[0], mol: mi, idx: ai, pos: [a[1], a[2], a[3]] });
    });
    for (const [a, b, order] of m.g.bonds) {
      bonds.push({ a: base + a, b: base + b, order, mol: mi });
    }
  });
  const adj = atoms.map(() => []);
  for (const b of bonds) {
    adj[b.a].push({ nbr: b.b, order: b.order });
    adj[b.b].push({ nbr: b.a, order: b.order });
  }
  return { atoms, bonds, adj, inst };
}

const key = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** 一侧的元素计数 */
export function elementCounts(flat) {
  const c = {};
  for (const a of flat.atoms) c[a.sym] = (c[a.sym] || 0) + 1;
  return c;
}

/** 两侧原子数是否守恒（按元素） */
export function balanceOf(flatR, flatP) {
  const A = elementCounts(flatR), B = elementCounts(flatP);
  const els = [...new Set([...Object.keys(A), ...Object.keys(B)])].sort();
  const diff = els.filter((e) => (A[e] || 0) !== (B[e] || 0)).map((e) => ({ el: e, react: A[e] || 0, prod: B[e] || 0 }));
  return { ok: diff.length === 0, diff, react: A, prod: B };
}

/* ================================================================ 签名 */
/**
 * 迭代细化每个原子的环境签名。
 * ignoreOrder=true 时不看键级——聚合物反应里单体的 C=C 与重复单元的 C—C
 * 原子环境本来就该配对，键级变化正是反应本身。
 */
function signatures(flat, { ignoreOrder = false, rounds = 8 } = {}) {
  let sig = flat.atoms.map((a) => a.sym);
  for (let r = 0; r < rounds; r++) {
    const next = flat.atoms.map((a, i) => {
      const nb = flat.adj[i]
        .map((n) => (ignoreOrder ? '' : `${n.order}:`) + sig[n.nbr])
        .sort()
        .join(',');
      return `${a.sym}|${nb}`;
    });
    if (next.every((s, i) => s === sig[i])) break;
    sig = next;
  }
  return sig;
}

/* ================================================================ 自动映射 */
/**
 * 反应物原子 → 产物原子的双射。
 * @param flatR   反应物展平结果
 * @param flatP   产物展平结果
 * @param opts    { ignoreOrder, pinned: Map<reactIdx, prodIdx> }
 * @returns { map, inv, complete }
 */
export function autoMap(flatR, flatP, { ignoreOrder = false, pinned = new Map() } = {}) {
  const sigR = signatures(flatR, { ignoreOrder });
  const sigP = signatures(flatP, { ignoreOrder });
  const nR = flatR.atoms.length, nP = flatP.atoms.length;
  const map = new Array(nR).fill(-1);
  const usedP = new Array(nP).fill(false);

  for (const [ri, pi] of pinned) {
    if (ri < 0 || ri >= nR || pi < 0 || pi >= nP) continue;
    map[ri] = pi;
    usedP[pi] = true;
  }

  // 第 1 轮：环境签名完全相同
  for (let i = 0; i < nR; i++) {
    if (map[i] >= 0) continue;
    for (let j = 0; j < nP; j++) {
      if (usedP[j] || sigP[j] !== sigR[i]) continue;
      map[i] = j; usedP[j] = true; break;
    }
  }
  // 第 2 轮：只剩元素相同
  for (let i = 0; i < nR; i++) {
    if (map[i] >= 0) continue;
    for (let j = 0; j < nP; j++) {
      if (usedP[j] || flatP.atoms[j].sym !== flatR.atoms[i].sym) continue;
      map[i] = j; usedP[j] = true; break;
    }
  }

  const complete = map.every((v) => v >= 0);
  if (!complete) return { map, inv: invert(map), complete: false };

  // 第 3 轮：局部交换，尽量少断键（少断键 ≈ 反应前后骨架保持）
  const rBonds = flatR.bonds, pBonds = flatP.bonds;
  const pSet = new Set(pBonds.map((b) => key(b.a, b.b)));
  const rSet = new Set(rBonds.map((b) => key(b.a, b.b)));
  const cost = () => {
    let c = 0;
    for (const b of rBonds) if (!pSet.has(key(map[b.a], map[b.b]))) c++;
    const inv = invert(map);
    for (const b of pBonds) if (!rSet.has(key(inv[b.a], inv[b.b]))) c++;
    return c;
  };
  let best = cost();
  const pinnedR = new Set(pinned.keys());
  for (let pass = 0; pass < 4 && best > 0; pass++) {
    let improved = false;
    for (let i = 0; i < nR; i++) {
      if (pinnedR.has(i)) continue;
      for (let j = i + 1; j < nR; j++) {
        if (pinnedR.has(j)) continue;
        if (flatR.atoms[i].sym !== flatR.atoms[j].sym) continue;
        if (map[i] === map[j]) continue;
        const ti = map[i], tj = map[j];
        map[i] = tj; map[j] = ti;
        const c = cost();
        if (c < best) { best = c; improved = true; }
        else { map[i] = ti; map[j] = tj; }
      }
    }
    if (!improved) break;
  }

  return { map, inv: invert(map), complete: true };
}

function invert(map) {
  const inv = new Array(map.length).fill(-1);
  map.forEach((p, r) => { if (p >= 0) inv[p] = r; });
  return inv;
}

/* ================================================================ 断键 / 成键 */
/**
 * 找包含键 a—b 的最小环（返回环上原子下标数组，含 a 与 b），没有环返回 null。
 * 用于识别「苯环凯库勒式画法不同」造成的假键级变化。
 */
export function cycleAtoms(flat, a, b, maxSize = 7) {
  const dist = new Map([[a, 0]]);
  const prev = new Map([[a, -1]]);
  let frontier = [a];
  for (let d = 1; d <= maxSize; d++) {
    const next = [];
    for (const u of frontier) {
      for (const { nbr } of flat.adj[u]) {
        if ((u === a && nbr === b) || (u === b && nbr === a)) continue;   // 不走这根键本身
        if (nbr === b) {
          const path = [b];
          let cur = u;
          while (cur !== -1) { path.push(cur); cur = prev.get(cur); }
          return path;
        }
        if (dist.has(nbr)) continue;
        dist.set(nbr, d);
        prev.set(nbr, u);
        next.push(nbr);
      }
    }
    frontier = next;
    if (!frontier.length) break;
  }
  return null;
}

/** 环内双键数（判断是不是凯库勒式苯环） */
function doubleBondsIn(flat, atoms) {
  const set = new Set(atoms);
  let n = 0;
  for (const b of flat.bonds) if (b.order === 2 && set.has(b.a) && set.has(b.b)) n++;
  return n;
}

export function bondChanges(flatR, flatP, map, inv) {
  const pOrder = new Map(flatP.bonds.map((b) => [key(b.a, b.b), b.order]));
  const rSet = new Set(flatR.bonds.map((b) => key(b.a, b.b)));
  const broken = [], formed = [], changed = [], kekule = [];
  for (const b of flatR.bonds) {
    const k = key(map[b.a], map[b.b]);
    if (!pOrder.has(k)) { broken.push(b); continue; }
    if (pOrder.get(k) === b.order) continue;
    const ev = { ...b, to: pOrder.get(k) };
    // 两侧都是「6 元环 + 3 根双键」→ 苯环，只是凯库勒式画法（单双键起点）不同，
    // 不是真实的键级变化（苯加氢这类真变化：产物环里没有双键，不会被误判）
    const cycR = cycleAtoms(flatR, b.a, b.b);
    const cycP = cycP_of(flatP, map[b.a], map[b.b]);
    if (cycR && cycP && cycR.length === 6 && cycP.length === 6
      && doubleBondsIn(flatR, cycR) === 3 && doubleBondsIn(flatP, cycP) === 3) {
      kekule.push(ev);
    } else {
      changed.push(ev);
    }
  }
  for (const b of flatP.bonds) {
    if (!rSet.has(key(inv[b.a], inv[b.b]))) formed.push(b);
  }
  return { broken, formed, changed, kekule };
}

const cycP_of = (flat, a, b) => cycleAtoms(flat, a, b);

/* ================================================================ 入口 */
/**
 * 把反应数据里的 mech.map（[[反应物id, 原子索引], [产物id, 原子索引]] 对）
 * 翻译成全局下标对。
 * 原子引用可以带第三个元素指定第几个实例（同一物质系数 >1 时）：
 *   [['C2H6O', 5, 0], ['H2O', 1, 0]]  → 第 0 个乙醇的 5 号原子 → 第 0 个水的 1 号原子
 * 不写实例下标时取第一个实例。
 */
function pinsOf(rx, flatR, flatP) {
  const pinned = new Map();
  const list = (rx.mech && Array.isArray(rx.mech.map) && rx.mech.map)
    || ORG_MECH_PINS[rx.id]
    || [];
  const find = (flat, ref) => {
    if (!Array.isArray(ref) || ref.length < 2) return -1;
    const [id, idx, inst] = ref;
    const m = inst === undefined
      ? flat.inst.find((x) => x.id === id)
      : flat.inst[inst];
    if (!m || m.id !== id) return -1;
    if (idx < 0 || idx >= m.g.atoms.length) return -1;
    return m.base + idx;
  };
  for (const pair of list) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const ri = find(flatR, pair[0]);
    const pi = find(flatP, pair[1]);
    if (ri >= 0 && pi >= 0) pinned.set(ri, pi);
  }
  return pinned;
}

/**
 * 反应的完整机理信息：展平的原子/键、原子映射、断键成键事件。
 * @returns { ok, reason?, R, P, map, inv, broken, formed, changed, pinned, balance }
 */
export function mechanismOf(rx) {
  const R = flatten(expandSide(rx.react, rx.coef && rx.coef.react));
  const P = flatten(expandSide(rx.prod, rx.coef && rx.coef.prod));
  const balance = balanceOf(R, P);
  if (!balance.ok) {
    return { ok: false, reason: '原子数不守恒', R, P, balance, broken: [], formed: [], changed: [], kekule: [], map: [], inv: [], pinned: 0 };
  }
  const pinned = pinsOf(rx, R, P);
  const { map, inv, complete } = autoMap(R, P, { ignoreOrder: !!rx.polymer, pinned });
  if (!complete) {
    return { ok: false, reason: '原子映射不完整', R, P, balance, broken: [], formed: [], changed: [], kekule: [], map, inv, pinned: pinned.size };
  }
  const { broken, formed, changed, kekule } = bondChanges(R, P, map, inv);
  return { ok: true, R, P, balance, map, inv, broken, formed, changed, kekule, pinned: pinned.size };
}

/** 供 UI 用的一句话摘要 */
export function mechSummary(m) {
  if (!m.ok) return m.reason || '无法推导机理';
  const parts = [];
  if (m.broken.length) parts.push(`断键 ${m.broken.length}`);
  if (m.formed.length) parts.push(`成键 ${m.formed.length}`);
  if (m.changed.length) parts.push(`键级变化 ${m.changed.length}`);
  return parts.join(' · ') || '无键变化';
}
