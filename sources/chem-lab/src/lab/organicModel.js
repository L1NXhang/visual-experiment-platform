/** 有机路线条件与机理的纯数据快照，供 UI 适配器和 Node 测试共用。 */
import { ORG_ALL_SUBSTANCES } from '../organicMech.js';

export function routeConditionState(route, condition) {
  if (!route) return { satisfied: false, temperatureOk: false, catalystOk: false, stateOk: false, badStates: [] };
  const [lo, hi] = route.cond.temp;
  const temperatureOk = condition.temperatureC >= lo && condition.temperatureC <= hi;
  const catalystOk = !route.cond.cat || condition.catalyst === true;
  const badStates = [];
  for (const id of route.react) {
    const required = route.state?.[id];
    const actual = condition.reactantStates?.[id];
    if (required && actual && actual !== required) {
      badStates.push({ reactantId: id, required, actual });
    }
  }
  const stateOk = badStates.length === 0;
  return {
    satisfied: temperatureOk && catalystOk && stateOk,
    temperatureOk,
    catalystOk,
    stateOk,
    badStates,
    requiredTemperatureRangeC: [lo, hi],
    requiredCatalyst: route.cond.cat || null,
    requiredStates: { ...(route.state || {}) },
    need: route.cond.need || '',
  };
}

export function neutralStatesForRoute(route) {
  const states = {};
  for (const id of route?.react || []) {
    states[id] = ORG_ALL_SUBSTANCES[id]?.state || 'solid';
  }
  return states;
}

export function requiredStatesForRoute(route) {
  const states = neutralStatesForRoute(route);
  Object.assign(states, route?.state || {});
  return states;
}

/** 将机理事件转换成稳定的可序列化引用，避免把 Three/数组内部对象暴露给桥。 */
export function mechanismSnapshot(mech) {
  if (!mech) {
    return {
      ok: false, reason: 'NO_ROUTE_SELECTED', complete: false, balanced: false,
      elementBalance: [], mappedAtomPairs: 0, pinnedMappings: 0,
      brokenBonds: [], formedBonds: [], bondOrderChanges: [], kekuleOnlyChanges: [],
      counts: { broken: 0, formed: 0, changed: 0, kekuleIgnored: 0 },
    };
  }
  const ref = (flat, bond, side) => {
    const atomA = flat.atoms[bond.a];
    const atomB = flat.atoms[bond.b];
    const instanceA = flat.inst[bond.mol];
    return {
      side,
      reactantId: instanceA?.id || null,
      instanceIndex: bond.mol,
      atomIndices: [bond.a, bond.b],
      localAtomIndices: [atomA?.idx, atomB?.idx],
      elements: [atomA?.sym, atomB?.sym],
      order: bond.order,
      ...(bond.to !== undefined ? { toOrder: bond.to } : {}),
    };
  };
  return {
    ok: Boolean(mech.ok),
    reason: mech.reason || null,
    complete: Boolean(mech.map?.length && mech.inv?.length),
    balanced: Boolean(mech.balance?.ok),
    elementBalance: mech.balance?.diff || [],
    mappedAtomPairs: mech.map?.filter((value) => value >= 0).length || 0,
    pinnedMappings: mech.pinned || 0,
    brokenBonds: (mech.broken || []).map((bond) => ref(mech.R, bond, 'reactants')),
    formedBonds: (mech.formed || []).map((bond) => ref(mech.P, bond, 'products')),
    bondOrderChanges: (mech.changed || []).map((bond) => ref(mech.R, bond, 'reactants')),
    kekuleOnlyChanges: (mech.kekule || []).map((bond) => ref(mech.R, bond, 'reactants')),
    counts: {
      broken: mech.broken?.length || 0,
      formed: mech.formed?.length || 0,
      changed: mech.changed?.length || 0,
      kekuleIgnored: mech.kekule?.length || 0,
    },
  };
}

export function routeDocument(route) {
  if (!route) return null;
  return {
    schemaVersion: 1,
    routeId: route.id,
    type: route.type,
    equation: route.plain,
    reactants: [...route.react],
    products: [...route.prod],
    coefficients: JSON.parse(JSON.stringify(route.coef || { react: {}, prod: {} })),
    condition: JSON.parse(JSON.stringify(route.cond || {})),
    requiredStates: { ...(route.state || {}) },
    phenomenon: route.phen || '',
    mechanismNote: route.mechNote || '',
    mechanismSteps: [...(route.micro || [])],
    note: route.note || '',
    source: route.src || '',
  };
}
