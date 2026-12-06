/**
 * phase.js — 物态推导
 *
 * 反应库里 `r.state` 只记录**反应物**的物态要求，产物物态是 0 条。
 * 但产物在 SUBSTANCES 里都有标准物态（25 ℃、101 kPa），所以可以推导：
 *
 *   产物物态 = 标准物态，再按反应温度区间修正
 *
 * 修正规则只用「沸点 / 熔点」这类硬数据，不猜：
 *   1. 反应温度下限 ≥ 该物质沸点  → 气态（反应在气相进行，产物也是气体）
 *   2. 反应温度下限 ≥ 该物质熔点  → 液态或气态（不再是固体）
 *   3. 反应物要求某物质为 aq → 体系是水溶液，产物里的可溶物也按 aq 算
 *   4. 其余情况保持标准物态
 *
 * 没有熔沸点数据的物质不做修正，保留标准物态并标记 `assumed`，
 * 界面上会说明「按标准物态」，不会假装是精确结论。
 */

/** 常见物质的沸点（℃，标准大气压）。只收录反应库里出现的物质 */
const BOILING_POINT = {
  H2O: 100, NH3: -33.3, HCl: -85, HBr: -66.8, HI: -35.4, H2S: -60.3,
  SO2: -10, SO3: 44.8, CO2: -78.5, CO: -191.5, NO: -151.8, NO2: 21.2,
  H2O2: 150.2, HNO3: 83, H2SO4: 337, CH3COOH: 118, C2H5OH: 78.4,
  Br2: 58.8, I2: 184.3, Hg: 356.7, Na: 883, K: 759, S8: 444.6,
  P4: 280.5, FeCl3: 316, AlCl3: 180, SnCl4: 114, TiCl4: 136.4,
  N2H4: 113.5, HCOOH: 100.8, CS2: 46.3, CCl4: 76.7, SiCl4: 57.6,
};

/** 常见物质的熔点（℃，标准大气压） */
const MELTING_POINT = {
  H2O: 0, NH3: -77.7, HCl: -114.2, HBr: -86.9, HI: -50.8, H2S: -85.5,
  SO2: -72, SO3: 16.8, CO2: -56.6, CO: -205, NO: -163.6, NO2: -11.2,
  H2O2: -0.43, HNO3: -42, H2SO4: 10.3, CH3COOH: 16.6, C2H5OH: -114.1,
  Br2: -7.2, I2: 113.7, Hg: -38.8, Na: 97.8, K: 63.5, S8: 115.2,
  P4: 44.1, FeCl3: 306, AlCl3: 192.6, SnCl4: -33, TiCl4: -24,
  N2H4: 1.4, HCOOH: 8.4, CS2: -111.6, CCl4: -22.9, SiCl4: -68.7,
  NaCl: 801, KCl: 770, CaCl2: 772, MgCl2: 714, NaOH: 323, KOH: 360,
  CaCO3: 1339, Na2CO3: 851, Fe: 1538, Cu: 1084.6, Zn: 419.5, Mg: 650,
  Al: 660.3, SiO2: 1710, CaO: 2572, MgO: 2852, Fe2O3: 1565,
};

/** 常温下可溶于水、且反应在水溶液里进行时按 aq 处理的常见物 */
const SOLUBLE_IN_WATER = new Set([
  'NaCl', 'KCl', 'CaCl2', 'MgCl2', 'NaOH', 'KOH', 'Na2CO3', 'NaHCO3',
  'Na2SO4', 'K2SO4', 'NaNO3', 'KNO3', 'AgNO3', 'CuSO4', 'FeSO4', 'FeCl3',
  'FeCl2', 'AlCl3', 'ZnSO4', 'MgSO4', 'BaCl2', 'Ca(OH)2', 'NH4Cl',
  'HCl', 'H2SO4', 'HNO3', 'CH3COOH', 'NH3', 'H2O2', 'Na2S', 'NaBr', 'NaI',
  'KI', 'KBr', 'Na2SO3', 'Na2SiO3', 'NaAlO2', 'CuCl2', 'ZnCl2', 'MnSO4',
]);

export const STATE_ZH = { gas: '气态', liquid: '液态', solid: '固态', aq: '溶液' };

/**
 * 推导某物质在给定反应条件下的物态。
 *
 * @param {string} id     物质 id
 * @param {object} rx     反应（读 cond.temp / state / cond.medium）
 * @param {object} sub    SUBSTANCES[id]（读标准物态）
 * @returns {{state:string, assumed:boolean, why:string}}
 */
export function phaseOf(id, rx, sub) {
  const std = (sub && sub.state) || 'solid';
  if (!rx) return { state: std, assumed: true, why: '按标准物态' };

  const [lo, hi] = rx.cond.temp || [-20, 1200];
  const bp = BOILING_POINT[id];
  const mp = MELTING_POINT[id];
  const medium = rx.cond.medium || '';

  // 水溶液体系：反应物里有 aq，或介质写明是溶液
  const aqSystem = medium.includes('溶液') || medium.includes('水')
    || Object.values(rx.state || {}).some((s) => s === 'aq');

  // 1. 沸点以上 → 气态
  if (bp != null && lo >= bp) {
    return { state: 'gas', assumed: false, why: `反应温度 ${lo} ℃ ≥ 沸点 ${bp} ℃` };
  }

  // 2. 水溶液体系里的可溶物 → aq
  if (aqSystem && SOLUBLE_IN_WATER.has(id)) {
    return { state: 'aq', assumed: false, why: '水溶液体系中可溶' };
  }

  // 3. 熔点以上 → 液态（若同时低于沸点）
  if (mp != null && lo >= mp) {
    if (bp == null || lo < bp) {
      return { state: 'liquid', assumed: false, why: `反应温度 ${lo} ℃ ≥ 熔点 ${mp} ℃` };
    }
  }

  // 4. 反应物要求该物质是 aq（产物和反应物同体系）
  if ((rx.state || {})[id] === 'aq') {
    return { state: 'aq', assumed: false, why: '反应要求为溶液' };
  }

  return { state: std, assumed: true, why: `按标准物态（${STATE_ZH[std] || std}）` };
}

/** 某反应全部产物的物态 */
export function productPhases(rx, SUBSTANCES) {
  const out = {};
  for (const id of rx.prod) out[id] = phaseOf(id, rx, SUBSTANCES[id]);
  return out;
}

/** 是否有该物质的熔沸点数据（界面上用来决定要不要标「估算」） */
export function hasPhaseData(id) {
  return BOILING_POINT[id] != null || MELTING_POINT[id] != null;
}

export { BOILING_POINT, MELTING_POINT };
