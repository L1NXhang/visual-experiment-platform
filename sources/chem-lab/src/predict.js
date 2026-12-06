/**
 * predict.js — 任意两种元素能否反应的通用判定
 *
 * 判定分三层，由精确到近似：
 *   1. 库里已有 → 直接返回该反应（确定）
 *   2. 库里没有，但能由元素性质给出明确结论 → 返回「不能反应」+ 原因
 *   3. 库里没有，规则也无法断定 → 返回「未知」，说明需要什么信息
 *
 * 规则依据（高中化学范畴）：
 *   - 稀有气体价层已满，不参与反应
 *   - 金属 + 金属：不发生化学反应（合金是物理混合）
 *   - 金属 + 非金属：电负性差大 → 化合（离子键）
 *   - 非金属 + 非金属：电负性差小 → 化合（共价键）
 *   - 同种元素：单质之间不反应（同素异形体转化除外）
 */
import { BY_SYM, SIMPLE_SUBSTANCE } from './elements.js';
import { INORGANIC_REACTIONS as REACTIONS, SUBSTANCES, elementsOf } from './reactions.js';

const NOBLE = new Set(['He', 'Ne', 'Ar', 'Kr', 'Xe', 'Rn']);
const METAL_CATS = new Set(['alkali', 'alkaline', 'transition', 'post', 'lanthanide', 'actinide']);
const NONMETAL_CATS = new Set(['nonmetal', 'halogen']);

/** 元素符号 → 库里对应的单质 id（没有则 null） */
function simpleOf(sym) {
  // 库里单质 id 与元素符号同名（H2/O2/N2/Cl2 等直接是 id）
  if (SUBSTANCES[sym]) return sym;
  // 尝试常见双原子/多原子写法
  for (const [id, s] of Object.entries(SUBSTANCES)) {
    const els = elementsOf(id);
    if (els.length === 1 && els[0] === sym && /^[A-Z][a-z]?\d*$/.test(id)) return id;
  }
  return null;
}

/** 库里以该元素单质为反应物的反应 */
function libraryReactions(symA, symB) {
  const a = simpleOf(symA);
  const b = simpleOf(symB);
  if (!a || !b) return [];
  return REACTIONS.filter((r) => {
    const set = r.react;
    return set.length === 2 && set.includes(a) && set.includes(b);
  });
}

/**
 * 库里「同时含这两种元素」的反应（跨元素查找）
 *
 * 例：C + Cu → 命中 C + 2CuO → 2Cu + CO2（碳还原氧化铜）
 *     Zn + Cu → 命中 Zn + CuSO4 → ZnSO4 + Cu（锌置换铜）
 * 这类反应不是单质对单质，但确实由这两种元素构成反应体系。
 */
function crossReactions(symA, symB, requireSimple = false) {
  return REACTIONS.filter((r) => {
    const ra = r.react.some((id) => elementsOf(id).includes(symA));
    const rb = r.react.some((id) => elementsOf(id).includes(symB));
    if (!ra || !rb) return false;
    if (requireSimple) {
      // 金属 + 金属：单质之间不反应，这条结论不能被「两边都是化合物」的反应推翻。
      // 只有反应物里确实有其中一种单质（置换 / 铝热）才算证据，
      // 否则 I2/KI + Na2S2O3 这种 K、Na 都在化合物里的反应会被误当成「钠与钾能反应」。
      return r.react.some((id) => {
        const els = new Set(elementsOf(id));
        return els.size === 1 && (els.has(symA) || els.has(symB));
      });
    }
    return true;
  });
}

/** 该元素单质参与的所有反应（用于「探索」提示） */
export function reactionsOfElement(sym) {
  const a = simpleOf(sym);
  if (!a) return [];
  return REACTIONS.filter((r) => r.react.includes(a));
}

const STATE_ZH = { gas: '气态', liquid: '液态', solid: '固态', aq: '溶液' };

/**
 * 判定两种元素能否反应
 * @returns {{
 *   verdict: 'yes' | 'no' | 'unknown',
 *   title: string,
 *   reason: string,
 *   reactions: object[],        // verdict=yes 时的库内反应
 *   simpleA: string|null, simpleB: string|null,
 *   bond: string|null,         // 预期成键类型
 *   hint: string,
 * }}
 */
export function predictPair(symA, symB) {
  const A = BY_SYM[symA];
  const B = BY_SYM[symB];
  if (!A || !B) {
    return { verdict: 'unknown', title: '未知元素', reason: '元素符号无法识别。', reactions: [], cross: [], simpleA: null, simpleB: null, bond: null, hint: '' };
  }

  const simpleA = simpleOf(symA);
  const simpleB = simpleOf(symB);

  /* ---------- 成键类型预判（所有分支共用） ---------- */
  const aMetal = METAL_CATS.has(A.cat);
  const bMetal = METAL_CATS.has(B.cat);
  const aNon = NONMETAL_CATS.has(A.cat);
  const bNon = NONMETAL_CATS.has(B.cat);
  const dE = Math.abs((A.eneg ?? 0) - (B.eneg ?? 0));
  const metalNon = (aMetal && bNon) || (aNon && bMetal);
  let bond = null;
  let bondTxt = '';
  if (metalNon) {
    // 金属 + 非金属：只要金属电负性 < 2.0 就按离子键处理
    // （鲍林 1.7 规则只对非金属之间可靠，MgS 的 Δχ=1.27 但仍是离子化合物）
    const metal = aMetal ? A : B;
    const non = aMetal ? B : A;
    bond = (metal.eneg ?? 9) < 2.0 ? 'ionic' : 'polar';
    bondTxt = bond === 'ionic'
      ? `${metal.zh}是金属（χ = ${metal.eneg}）、${non.zh}是非金属（χ = ${non.eneg}），Δχ = ${dE.toFixed(2)}，电子由金属转移给非金属，倾向形成离子键`
      : `${metal.zh}（χ = ${metal.eneg}）与${non.zh}（χ = ${non.eneg}）的 Δχ = ${dE.toFixed(2)}，共价性较强，倾向形成极性共价键`;
  } else if (aNon && bNon) {
    bond = dE >= 1.7 ? 'polar' : 'covalent';
    bondTxt = dE >= 1.7
      ? `两者都是非金属，Δχ = ${dE.toFixed(2)} ≥ 1.7，倾向形成极性共价键`
      : `两者都是非金属，Δχ = ${dE.toFixed(2)} < 1.7，倾向形成非极性共价键`;
  } else if (!aMetal && !bMetal) {
    bond = 'polar';
    bondTxt = '类金属与非金属之间倾向形成共价键';
  }

  /* ---------- 0. 同种元素 ---------- */
  if (symA === symB) {
    const allo = { C: '石墨与金刚石', P: '白磷与红磷', S: '斜方硫与单斜硫', O: '氧气与臭氧' }[symA];
    return {
      verdict: 'no',
      title: `${A.zh}与${B.zh}不能反应`,
      reason: '同种元素的单质之间不发生化学反应。',
      reactions: [], cross: [], simpleA, simpleB, bond: null,
      hint: allo
        ? `${allo}是同素异形体，它们之间的相互转化属于物理变化（只改变结构，不改变化学性质），不算化学反应。`
        : '',
    };
  }

  /* ---------- 1. 库里已有 ---------- */
  const hits = libraryReactions(symA, symB);
  if (hits.length) {
    return {
      verdict: 'yes',
      title: `${A.zh}与${B.zh}可以反应`,
      reason: `反应库中收录了 ${hits.length} 个以${A.zh}单质和${B.zh}单质为反应物的反应。`,
      reactions: hits,
      cross: [],
      simpleA, simpleB,
      bond,
      hint: '点击下方反应即可观看微观过程。',
    };
  }

  /* ---------- 1b. 库里没有单质对单质，但有含这两种元素的反应 ---------- */
  const bothMetal = METAL_CATS.has(A.cat) && METAL_CATS.has(B.cat);
  // 金属 + 金属时要求反应物里有单质，否则「不能反应」的结论会被化合物间的反应推翻
  const cross = crossReactions(symA, symB, bothMetal);
  if (cross.length) {
    return {
      verdict: 'yes',
      title: `${A.zh}与${B.zh}可以反应`,
      reason: `两种单质直接化合的反应库中没有收录，但收录了 ${cross.length} 个同时含${A.zh}和${B.zh}的反应体系（如${A.sym}的化合物与${B.sym}的化合物反应）。`,
      reactions: [],
      cross,
      simpleA, simpleB,
      bond,
      hint: bothMetal
        ? '金属单质之间不反应，但一种金属可以置换另一种金属的盐溶液。'
        : '点击下方反应即可观看微观过程。',
    };
  }

  /* ---------- 2. 明确不能反应 ---------- */

  if (NOBLE.has(symA) || NOBLE.has(symB)) {
    const n = NOBLE.has(symA) ? A : B;
    const other = NOBLE.has(symA) ? B : A;
    // He/Ne/Ar 真正惰性；Kr/Xe/Rn 价层电子可被强氧化剂（氟）拉走
    const heavy = ['Kr', 'Xe', 'Rn'].includes(n.sym);
    if (heavy && other.sym === 'F') {
      return {
        verdict: 'unknown',
        title: `${A.zh}与${B.zh}：可以反应，但库中未收录`,
        reason: `${n.zh}（${n.sym}）是重稀有气体，原子半径大、价层电子束缚较弱，在氟这样的强氧化剂作用下可以失去电子形成氟化物（如 XeF₂、XeF₄、XeF₆）。这已超出高中化学范畴，反应库中没有收录。`,
        reactions: [], cross: [], simpleA, simpleB, bond: 'polar',
        hint: '这是 1962 年巴特利特发现「惰性气体也能反应」后被证实的一类反应。',
      };
    }
    return {
      verdict: 'no',
      title: `${A.zh}与${B.zh}不能反应`,
      reason: `${n.zh}（${n.sym}）是稀有气体，最外层电子已达稳定结构（${n.configShort}），化学性质极不活泼，常温下不与${other.zh}反应。`,
      reactions: [], cross: [], simpleA, simpleB, bond: null,
      hint: heavy
        ? '重稀有气体（Kr/Xe/Rn）在特定条件下可与氟反应，但不属于高中范畴。'
        : '稀有气体曾被称为「惰性气体」，它们的单质都是单原子分子。',
    };
  }

  if (aMetal && bMetal) {
    return {
      verdict: 'no',
      title: `${A.zh}与${B.zh}不能反应`,
      reason: `${A.zh}和${B.zh}都是金属。金属之间形成合金属于物理混合，不发生化学反应。`,
      reactions: [], cross: [], simpleA, simpleB, bond: null,
      hint: '金属键没有方向性和饱和性，金属原子只是简单地堆叠在一起。',
    };
  }

  /* ---------- 3. 规则无法断定 ---------- */
  const noLib = !simpleA || !simpleB
    ? `反应库中还没有收录${A.zh}或${B.zh}的单质。`
    : `反应库中还没有收录这个组合。`;

  const guess = guessFormula(symA, symB);
  const guessTxt = guess
    ? `按常见化合价（${guess.posSym} +${guess.vP}，${guess.negSym} ${guess.vN}）推测，产物可能是 <b>${guess.formula}</b>。`
    : '';

  return {
    verdict: 'unknown',
    title: `${A.zh}与${B.zh}：理论上可能反应，但库中未收录`,
    reason: `${noLib}${bondTxt}。${guessTxt}按元素性质判断它们有可能化合，但具体产物和条件需要实验确定。`,
    reactions: [], cross: [], simpleA, simpleB, bond,
    guess,
    hint: `常见化合价：${A.sym} ${A.valences.join('/')}，${B.sym} ${B.valences.join('/')}。你可以据此推测化学式，再到「反应网络」中查找已收录的相近反应。`,
  };
}

/** 求最大公约数 */
function gcd(a, b) { return b === 0 ? a : gcd(b, a % b); }

/**
 * 按常见化合价推测二元化合物的化学式（交叉法）
 *
 * 取价规则：
 *   - 金属 / 类金属作为正价方：取 valences 中第一个正价（数据里第一个即主化合价）
 *   - 非金属作为负价方：取绝对值最大的负价（最典型的低价态，如 O −2、S −2、N −3、Cl −1）
 *   - 两个非金属：电负性小的作正价方，电负性大的作负价方
 *   - 金属 + 金属：不推测（不发生化学反应）
 */
export function guessFormula(symA, symB) {
  const A = BY_SYM[symA], B = BY_SYM[symB];
  if (!A || !B || symA === symB) return null;

  const isMetal = (e) => METAL_CATS.has(e.cat);
  if (isMetal(A) && isMetal(B)) return null;

  const posOf = (e) => {
    const v = (e.valences || []).find((x) => x > 0);
    return v || null;
  };
  const negOf = (e) => {
    const vs = (e.valences || []).filter((x) => x < 0);
    if (!vs.length) return null;
    return vs.reduce((a, b) => (Math.abs(a) >= Math.abs(b) ? a : b));
  };

  let P, N;   // P = 正价方，N = 负价方
  const aM = isMetal(A), bM = isMetal(B);
  if (aM && !bM) { P = A; N = B; }
  else if (bM && !aM) { P = B; N = A; }
  else {
    // 两个非金属 / 类金属：电负性小的作正价
    const ea = A.eneg ?? 0, eb = B.eneg ?? 0;
    if (ea === eb) return null;
    P = ea < eb ? A : B;
    N = ea < eb ? B : A;
  }

  const vp = posOf(P);
  const vn = negOf(N);
  if (!vp || !vn) return null;

  const g = gcd(vp, Math.abs(vn));
  const nP = Math.abs(vn) / g;   // 正价方下标
  const nN = vp / g;             // 负价方下标
  const sub = (n) => (n === 1 ? '' : String(n));
  return {
    formula: `${P.sym}${sub(nP)}${N.sym}${sub(nN)}`,
    nP, nN, vP: vp, vN: vn,
    posSym: P.sym, negSym: N.sym,
  };
}

/** 元素周期表上「该元素能参与多少反应」的统计，用于高亮 */
export function elementCoverage() {
  const map = {};
  for (const [id, s] of Object.entries(SUBSTANCES)) {
    const els = elementsOf(id);
    for (const e of els) {
      if (!map[e]) map[e] = { asReact: 0, asProd: 0, simple: null };
    }
  }
  for (const r of REACTIONS) {
    for (const id of r.react) {
      for (const e of elementsOf(id)) map[e] && (map[e].asReact++, map[e].simple = map[e].simple || simpleOf(e));
    }
    for (const id of r.prod) {
      for (const e of elementsOf(id)) map[e] && (map[e].asProd++);
    }
  }
  return map;
}

export { simpleOf, STATE_ZH };
