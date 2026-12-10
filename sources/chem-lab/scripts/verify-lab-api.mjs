#!/usr/bin/env node
/** Task 11 纯数据/校验测试；不需要 WebGL 或浏览器。 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INORGANIC_STRUCTURE_IDS,
  ORGANIC_MOLECULE_IDS,
  ORGANIC_ROUTE_IDS,
  inorganicGeomOf,
  organicStructureGeometry,
  organicRouteOf,
} from '../src/lab/catalog.js';
import {
  normalizeStructureDocument,
  structureMeasurements,
  structureSummary,
  bondAngleDegrees,
} from '../src/lab/structure.js';
import {
  buildMoleculeCapability,
  buildOrganicCapability,
} from '../src/lab/capability-specs.js';
import {
  routeConditionState,
  requiredStatesForRoute,
  mechanismSnapshot,
} from '../src/lab/organicModel.js';
import { mechanismOf } from '../src/organicMech.js';
import { INORGANIC_REACTIONS } from '../src/reactions.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
let checks = 0;
const pass = (name) => { checks += 1; console.log(`PASS ${name}`); };

function expectCode(fn, code, fieldPart = '', detailPart = '') {
  assert.throws(fn, (error) => {
    assert.equal(error.code, code, error.message);
    if (fieldPart) assert.match(String(error.field || ''), new RegExp(fieldPart));
    if (detailPart) assert.match(JSON.stringify(error.details || {}), new RegExp(detailPart));
    return true;
  });
}

for (const id of INORGANIC_STRUCTURE_IDS) {
  const g = inorganicGeomOf(id);
  assert.ok(g?.atoms?.length, `missing atoms ${id}`);
  for (const [a, b, order] of g.bonds) {
    assert.ok(Number.isInteger(a) && a >= 0 && a < g.atoms.length, `${id} bad atom ${a}`);
    assert.ok(Number.isInteger(b) && b >= 0 && b < g.atoms.length, `${id} bad atom ${b}`);
    assert.ok([1, 2, 3].includes(order), `${id} bad order ${order}`);
  }
}
assert.equal(INORGANIC_STRUCTURE_IDS.length, 239);
assert.ok(INORGANIC_STRUCTURE_IDS.includes('H2O'));
assert.ok(INORGANIC_STRUCTURE_IDS.includes('Fe'));
pass(`inorganic catalog geometry (${INORGANIC_STRUCTURE_IDS.length})`);

for (const id of ORGANIC_MOLECULE_IDS) {
  const g = organicStructureGeometry(id);
  assert.ok(g?.atoms?.length, `missing organic atoms ${id}`);
  for (const [a, b, order] of g.bonds) {
    assert.ok(a >= 0 && a < g.atoms.length && b >= 0 && b < g.atoms.length, `${id} bad bond`);
    assert.ok([1, 2, 3].includes(order), `${id} bad order`);
  }
}
assert.equal(ORGANIC_MOLECULE_IDS.length, 64);
assert.equal(ORGANIC_ROUTE_IDS.length, 44);
pass(`organic catalog geometry/routes (${ORGANIC_MOLECULE_IDS.length}/${ORGANIC_ROUTE_IDS.length})`);

const water = normalizeStructureDocument({
  schemaVersion: 1,
  moleculeId: 'H2O',
  atomIndices: [0, 1, 2],
  bondIndices: [0, 1],
  display: { mode: 'ball' },
}, 'inorganic', { allowedIds: INORGANIC_STRUCTURE_IDS, displayModes: ['ball', 'space'] });
const summary = structureSummary(water);
assert.equal(summary.atomCount, 3);
assert.equal(summary.bondCount, 2);
const measurement = structureMeasurements(water);
assert.equal(measurement.atomCount, 3);
assert.equal(measurement.bondCount, 2);
assert.ok(measurement.meanBondLengthPm > 90 && measurement.meanBondLengthPm < 100);
assert.equal(measurement.bondLengthsPm.length, 2);
const angle = bondAngleDegrees(water.geometry, 0, 1, 2);
assert.ok(Math.abs(angle - 104.5) < 0.2, `angle=${angle}`);
pass('structure roundtrip, measurements and H2O angle');

expectCode(() => normalizeStructureDocument({
  schemaVersion: 1, moleculeId: 'C6H6', atoms: [{ sym: 'C' }],
}, 'inorganic', { allowedIds: INORGANIC_STRUCTURE_IDS }), 'INVALID_STRUCTURE_DOCUMENT', 'document', 'unknownFields');
expectCode(() => normalizeStructureDocument({
  schemaVersion: 1, moleculeId: 'H2O', coordinates: [[0, 0, 0]],
}, 'inorganic', { allowedIds: INORGANIC_STRUCTURE_IDS }), 'INVALID_STRUCTURE_DOCUMENT');
expectCode(() => normalizeStructureDocument({
  schemaVersion: 1, moleculeId: 'NOT_A_REAL_MOLECULE',
}, 'inorganic', { allowedIds: INORGANIC_STRUCTURE_IDS }), 'UNSUPPORTED_STRUCTURE');
expectCode(() => normalizeStructureDocument({
  schemaVersion: 1, moleculeId: 'H2O', atomIndices: [99],
}, 'inorganic', { allowedIds: INORGANIC_STRUCTURE_IDS }), 'INVALID_ATOM_OR_BOND_REFERENCE');
expectCode(() => normalizeStructureDocument({
  schemaVersion: 1, moleculeId: 'H2O', bondIndices: [7],
}, 'inorganic', { allowedIds: INORGANIC_STRUCTURE_IDS }), 'INVALID_ATOM_OR_BOND_REFERENCE');
expectCode(() => normalizeStructureDocument({
  schemaVersion: 1, moleculeId: 'H2O', atomIndices: [0], bondIndices: [0],
}, 'inorganic', { allowedIds: INORGANIC_STRUCTURE_IDS }), 'INVALID_ATOM_OR_BOND_REFERENCE');
expectCode(() => normalizeStructureDocument({
  schemaVersion: 1, moleculeId: 'H2O', display: { mode: 'orbital' },
}, 'inorganic', { allowedIds: INORGANIC_STRUCTURE_IDS }), 'UNSUPPORTED_DISPLAY_MODE');
pass('unsupported/arbitrary documents and invalid references rejected');

const ethanol = normalizeStructureDocument({ schemaVersion: 1, moleculeId: 'C2H6O' },
  'organic', { allowedIds: ORGANIC_MOLECULE_IDS, displayModes: ['ball', 'space', 'skeleton'] });
assert.ok(structureMeasurements(ethanol).atomCount === 9);
expectCode(() => normalizeStructureDocument({
  schemaVersion: 1, moleculeId: 'H2O',
}, 'organic', { allowedIds: ORGANIC_MOLECULE_IDS }), 'UNSUPPORTED_STRUCTURE');
pass('organic set is separate from inorganic set');

for (const id of ORGANIC_ROUTE_IDS) {
  const route = organicRouteOf(id);
  const mech = mechanismOf(route);
  assert.equal(mech.ok, true, `${id}: ${mech.reason}`);
  const snapshot = mechanismSnapshot(mech);
  assert.equal(snapshot.balanced, true, id);
  assert.ok(snapshot.mappedAtomPairs > 0, id);
  const conditions = routeConditionState(route, {
    temperatureC: route.cond.temp[0],
    catalyst: !!route.cond.cat,
    reactantStates: requiredStatesForRoute(route),
  });
  assert.equal(conditions.satisfied, true, `${id}: ${JSON.stringify(conditions.badStates)}`);
  const cold = routeConditionState(route, {
    temperatureC: -20,
    catalyst: false,
    reactantStates: requiredStatesForRoute(route),
  });
  assert.ok(cold.temperatureOk === (route.cond.temp[0] <= -20 && route.cond.temp[1] >= -20));
}
pass('all 44 organic mechanisms balance/map and required conditions satisfy');

const ester = organicRouteOf('org-ch3cooh-c2h6o');
const esterMech = mechanismSnapshot(mechanismOf(ester));
assert.ok(esterMech.brokenBonds.length > 0 || esterMech.formedBonds.length > 0);
assert.ok(Array.isArray(ester.micro) && ester.micro.length === 3);
assert.equal(ester.react.includes('CH3COOH'), true);
pass('representative esterification route/mechanism evidence');

const moleculeCapability = buildMoleculeCapability();
const organicCapability = buildOrganicCapability();
assert.deepEqual(moleculeCapability.catalog.structureIds, INORGANIC_STRUCTURE_IDS);
assert.deepEqual(moleculeCapability.catalog.reactionIds, INORGANIC_REACTIONS.map((route) => route.id));
assert.equal(moleculeCapability.catalog.reactionIds.length, 289);
assert.deepEqual(organicCapability.catalog.moleculeIds, ORGANIC_MOLECULE_IDS);
assert.deepEqual(organicCapability.catalog.routeIds, ORGANIC_ROUTE_IDS);
for (const capability of [moleculeCapability, organicCapability]) {
  for (const [name, definition] of Object.entries(capability.measurements)) {
    assert.equal(typeof definition.unit, 'string', name);
    assert.equal(typeof definition.nullable, 'boolean', name);
    if (definition.nullable) assert.ok(definition.nullReasonCodes?.length, name);
  }
  for (const [name, action] of Object.entries(capability.semanticActions)) {
    assert.ok(action.actionType && action.label && action.argsSchema, name);
    assert.ok(capability.allowedActionTypes.includes(action.actionType), name);
  }
  assert.ok(capability.modelBoundary.notSupported.some((text) => text.includes('任意')));
}
pass('capability units/nullability/semantic action metadata');

for (const [portal, capability] of [
  ['molecule-lab', moleculeCapability],
  ['organic-chemistry', organicCapability],
]) {
  const file = path.join(root, 'experiments/chemistry/micro', portal, 'capabilities.v1.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(saved, capability, `${portal} JSON must be regenerated`);
}
pass('portal capability JSON matches source catalogs');

console.log(`\nmicro lab API verification passed: ${checks} groups`);
