// Deterministic summaries of the existing astrophysics models. These functions
// never read the DOM, Canvas, requestAnimationFrame or the animation clock.

import { AU, DAY, GM_SUN } from '../models/kit.js';
import { G, C, GM_EARTH, R_EARTH, EARTH } from '../models/kit.js';
import { periodFromA, visViva } from '../physics/kepler.js';
import { computeBinaryOrbit, BINARY_PHYSICAL_CONSTANTS } from '../physics/binaryOrbit.js';
import {
  initialState, totalEnergy, centerOfMass,
} from '../physics/threeBody.js';
import { gmOf } from '../models/m2.js';
import { launch as launchM3, kind as kindM3, V1, V2, V3 } from '../models/m3.js';
import { orbit as orbitM4 } from '../models/m4.js';
import { T_ROT, R_SYNC, R_LEO, T_OF, V_OF } from '../models/m5.js';
import { calc as calcM7 } from '../models/m7.js';
import { fate as fateM8 } from '../models/m8.js';
import { geometry as geometryM9 } from '../models/m9.js';

const YEAR = 365.25 * DAY;
const MSUN = GM_SUN / G;
const MEASUREMENT_METHODS = Object.freeze({
  M6: Object.freeze({
    radius1: 'center_of_mass',
    radius2: 'center_of_mass',
    period: 'kepler_third_law',
    angularVelocity: 'common_angular_velocity',
    radiusRatio: 'mass_ratio',
  }),
});
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const nullable = (value) => finite(value) ? value : null;

function result(variantId, model, params, values, extra = {}) {
  return {
    variantId,
    model,
    params: { ...params },
    provenance: 'client_simulation',
    observationUsesAnimationClock: false,
    values,
    ...extra,
  };
}

function markStateDependent(output, names) {
  for (const name of names) {
    if (output.values && Object.hasOwn(output.values, name)) {
      output.stateDependentValues.push(name);
    }
  }
  return output;
}

function calculateM1(p) {
  const { a, e, dt } = p;
  const b = a * Math.sqrt(1 - e * e);
  const period = periodFromA(a * AU, GM_SUN);
  const rp = a * (1 - e) * AU;
  const ra = a * (1 + e) * AU;
  const vp = visViva(GM_SUN, rp, a * AU);
  const va = visViva(GM_SUN, ra, a * AU);
  const area = Math.PI * a * b;
  const arealVelocityAu2PerSecond = area / period;
  const values = {
    periodSeconds: period,
    periodDays: period / DAY,
    semiMinorAxisAu: b,
    perihelionDistanceAu: rp / AU,
    aphelionDistanceAu: ra / AU,
    perihelionSpeedKmS: vp / 1000,
    aphelionSpeedKmS: va / 1000,
    keplerThirdRatio: (period / YEAR) ** 2 / a ** 3,
    sweptAreaAu2: arealVelocityAu2PerSecond * dt * DAY,
    arealVelocityAu2PerSecond,
  };
  return result('M1', 'kepler_ellipse_and_equal_areas', p, values, {
    orbitType: 'ellipse', assumptions: { centralGM: GM_SUN, equalAreaIntervalDays: dt },
  });
}

function calculateM2(p) {
  const { r, T, R } = p;
  const gm = gmOf(r, T);
  const massKg = gm / G;
  const radiusM = R * 1000;
  const density = (3 * massKg) / (4 * Math.PI * radiusM ** 3);
  const gravity = gm / radiusM ** 2;
  const values = {
    centralMassKg: massKg,
    gm,
    meanDensityKgM3: density,
    surfaceGravityMS2: gravity,
    goldenGm: gravity * radiusM ** 2,
    periodHours: T,
  };
  return result('M2', 'central_mass_density_from_orbit', p, values, {
    assumptions: { circularOrbit: true, satelliteMassNeglected: true },
  });
}

function calculateM3(p) {
  const state = { v: p.v };
  launchM3(state);
  const speedMs = p.v * 1000;
  const r0 = R_EARTH * 1.02;
  const energy = speedMs ** 2 / 2 - GM_EARTH / r0;
  const semiMajorAxisM = energy < 0 ? -GM_EARTH / (2 * energy) : null;
  const values = {
    launchSpeedKmS: p.v,
    specificOrbitalEnergyMJKg: energy / 1e6,
    semiMajorAxisKm: nullable(semiMajorAxisM === null ? null : semiMajorAxisM / 1000),
    maxRadiusKm: state._maxR / 1000,
    maxAltitudeKm: (state._maxR - R_EARTH) / 1000,
    firstCosmicSpeedKmS: V1,
    secondCosmicSpeedKmS: V2,
    thirdCosmicSpeedKmS: V3,
  };
  return result('M3', 'earth_launch_symplectic_euler_snapshot', p, values, {
    orbitType: kindM3(state),
    trajectory: {
      pointCount: state._pts.length,
      landed: state._landed,
      escaped: state._escaped,
      integrationStepSeconds: 4,
    },
  });
}

function calculateM4(p, liveState = null) {
  const o = orbitM4(p);
  const phase = liveState?._phase ?? 'c1';
  let currentSpeed = o.v1;
  if (phase === 'c2') currentSpeed = o.v2;
  else if (phase === 'tr') currentSpeed = finite(liveState?._v) ? liveState._v : o.vp;
  const values = {
    lowCircularSpeedMs: o.v1,
    highCircularSpeedMs: o.v2,
    transferPeriapsisSpeedMs: o.vp,
    transferApoapsisSpeedMs: o.va,
    deltaV1Ms: o.vp - o.v1,
    deltaV2Ms: o.v2 - o.va,
    transferSemiMajorAxisKm: o.at / 1000,
    transferEccentricity: o.et,
    transferTimeSeconds: o.Tt / 2,
    currentSpeedMs: currentSpeed,
  };
  const output = result('M4', 'hohmann_transfer_vis_viva', p, values, {
    phase,
    atApoapsis: Boolean(liveState?._atApo),
    canBurn1: phase === 'c1',
    canBurn2: phase === 'tr' && Boolean(liveState?._atApo),
    periodsSeconds: { low: o.T1, high: o.T2, transfer: o.Tt },
    stateDependentValues: [],
  });
  return markStateDependent(output, ['currentSpeedMs']);
}

function calculateM5(p) {
  const T = T_OF(p.r);
  const values = {
    periodHours: T,
    heightKm: p.r - R_EARTH / 1000,
    orbitalSpeedKmS: V_OF(p.r),
    periodToRotationRatio: T / T_ROT,
    syncRadiusKm: R_SYNC,
    leoPeriodHours: T_OF(R_LEO),
    leoSpeedKmS: V_OF(R_LEO),
    rotationPeriodHours: T_ROT,
  };
  return result('M5', 'geostationary_circular_orbit', p, values, {
    synchronous: Math.abs(T - T_ROT) / T_ROT < 0.002,
    leoVisible: p.showLeo,
  });
}

function calculateM6(p) {
  const orbit = computeBinaryOrbit(p);
  const values = {
    radius1: orbit.radius1,
    radius2: orbit.radius2,
    period: orbit.period,
    angularVelocity: orbit.angularVelocity,
    radiusRatio: orbit.radiusRatio,
  };
  return result('M6', 'circular_two_body', p, values, {
    ...orbit,
    constants: {
      G: BINARY_PHYSICAL_CONSTANTS.G,
      AU: BINARY_PHYSICAL_CONSTANTS.AU,
      solarMassKg: BINARY_PHYSICAL_CONSTANTS.SOLAR_MASS_KG,
    },
  });
}

function calculateM7(p) {
  const c = calcM7(p);
  const values = {
    gravity0MS2: c.g0,
    centrifugalAccelerationMS2: c.ac,
    effectiveGravityMS2: c.geff,
    polarGravityMS2: c.g0,
    centrifugalFraction: (c.ac / c.g0) * 100,
    angularVelocityRadS: c.w,
    escapeSpeedMs: c.vesc,
  };
  return result('M7', 'surface_effective_gravity', p, values, {
    earthMassKg: EARTH.mass,
    effectiveGravityNegative: c.geff < 0,
  });
}

function calculateM8(p) {
  const gamma = 1 / Math.sqrt(1 - p.b * p.b);
  const rs = (2 * G * p.M * MSUN) / C ** 2;
  const evolution = fateM8(p.M);
  const endingCode = { 白矮星: 0, 中子星: 1, 黑洞: 2 }[evolution.end] ?? null;
  const values = {
    lorentzFactor: gamma,
    timeDilationFactor: gamma,
    lengthContractionRatio: 1 / gamma,
    movingClockElapsedPerLabSecond: 1 / gamma,
    schwarzschildRadiusM: rs,
    schwarzschildRadiusKm: rs / 1000,
    stellarEndingCode: endingCode,
    evolutionStageCount: evolution.seq.length,
  };
  return result('M8', 'special_relativity_and_stellar_thresholds', p, values, {
    evolutionEnding: evolution.end,
    evolutionPath: evolution.seq,
    evolutionNote: evolution.note,
  });
}

function chaosSnapshot(p, liveState) {
  const m = [p.m1, p.m2, p.m3];
  if (liveState?._ch?.y) {
    const ch = liveState._ch;
    const E = totalEnergy(ch.y, m);
    const cm = centerOfMass(ch.y, m);
    const rmax = Math.max(...[0, 1, 2].map((i) => Math.hypot(
      ch.y[i * 2] - cm.x, ch.y[i * 2 + 1] - cm.y,
    )));
    return {
      y: ch.y, t: ch.t, E0: ch.E0, E, cm, rmax,
      energyDrift: Math.abs((E - ch.E0) / (ch.E0 || 1)),
    };
  }
  const y = initialState(m, p.d, p.seed, 0.08);
  const E0 = totalEnergy(y, m);
  const cm = centerOfMass(y, m);
  const rmax = Math.max(...[0, 1, 2].map((i) => Math.hypot(
    y[i * 2] - cm.x, y[i * 2 + 1] - cm.y,
  )));
  return { y, t: 0, E0, E: E0, cm, rmax, energyDrift: 0 };
}

function calculateM9(p, liveState = null) {
  const common = {
    totalMassSolar: p.m1 + p.m2 + p.m3,
    maxStarDistanceAu: null,
    centerOfMassSpeedAuPerYear: 0,
    angularVelocityRadS: null,
    periodSeconds: null,
    star1RadiusAu: null,
    star2RadiusAu: null,
    star3RadiusAu: null,
    simulationTimeYears: null,
    totalEnergy: null,
    energyRelativeDrift: null,
  };

  if (p.config !== 'chaos') {
    const geo = geometryM9(p);
    Object.assign(common, {
      maxStarDistanceAu: geo.maxR / AU,
      centerOfMassSpeedAuPerYear: 0,
      angularVelocityRadS: geo.w,
      periodSeconds: geo.T,
      star1RadiusAu: geo.stars[0].R / AU,
      star2RadiusAu: geo.stars[1].R / AU,
      star3RadiusAu: geo.stars[2].R / AU,
    });
    return result('M9', 'three_body_analytic_or_rk4_snapshot', p, common, {
      configuration: geo.cfg,
      centerOfMassM: { x: geo.cx, y: geo.cy },
      forcesN: geo.stars.map((star) => star.F),
      stateDependentValues: [],
    });
  }

  const snap = chaosSnapshot(p, liveState);
  Object.assign(common, {
    maxStarDistanceAu: snap.rmax,
    centerOfMassSpeedAuPerYear: snap.cm.v,
    simulationTimeYears: snap.t,
    totalEnergy: snap.E,
    energyRelativeDrift: snap.energyDrift,
  });
  const output = result('M9', 'three_body_analytic_or_rk4_snapshot', p, common, {
    configuration: 'chaos',
    seed: p.seed,
    positionsAu: [0, 1, 2].map((i) => ({ x: snap.y[i * 2], y: snap.y[i * 2 + 1] })),
    velocitiesAuPerYear: [0, 1, 2].map((i) => ({
      x: snap.y[6 + i * 2], y: snap.y[7 + i * 2 + 0],
    })),
    centerOfMass: { x: snap.cm.x, y: snap.cm.y, vx: snap.cm.vx, vy: snap.cm.vy },
    softeningLengthAu: 0.08,
    stateDependentValues: [],
  });
  return markStateDependent(output, [
    'maxStarDistanceAu', 'centerOfMassSpeedAuPerYear', 'simulationTimeYears',
    'totalEnergy', 'energyRelativeDrift',
  ]);
}

const CALCULATORS = {
  M1: calculateM1, M2: calculateM2, M3: calculateM3, M4: calculateM4,
  M5: calculateM5, M6: calculateM6, M7: calculateM7, M8: calculateM8,
  M9: calculateM9,
};

export function calculateModel(variantId, params, options = {}) {
  const calculator = CALCULATORS[variantId];
  if (!calculator) throw new Error(`Unknown solar model: ${variantId}`);
  return calculator(params, options.liveState ?? null);
}

export function measurementSet(variantId, values, definitions, stateDependentValues = []) {
  const output = {};
  for (const [name, definition] of Object.entries(definitions)) {
    const value = values?.[name];
    const ok = finite(value);
    const stateDependent = stateDependentValues.includes(name);
    const reason = !ok && definition.nullable
      ? (definition.nullReasonCodes?.[0] ?? 'NOT_APPLICABLE')
      : ok ? null : 'NUMERIC_VALUE_UNAVAILABLE';
    output[name] = {
      value: ok ? value : null,
      unit: definition.unit,
      status: ok ? (stateDependent ? 'state_snapshot' : 'computed') : 'unavailable',
      method: MEASUREMENT_METHODS[variantId]?.[name]
        ?? definition.method ?? `${variantId.toLowerCase()}_${name}`,
      precision: definition.precision ?? 1e-6,
      ...(stateDependent ? { details: { source: 'current_numerical_state' } } : {}),
      ...(reason ? { reason } : {}),
    };
  }
  return output;
}
