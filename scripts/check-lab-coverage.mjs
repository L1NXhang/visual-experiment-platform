#!/usr/bin/env node
/**
 * 全实验 Agent 控制覆盖门禁。
 *
 * 默认校验矩阵结构、90 个门户 ID、variant/station 清单和证据一致性。
 * --require-all 仅用于最终验收：要求 90/90 门户及其全部子目标 verified。
 * --write 从门户注册表和权威子目录补齐缺失条目，不覆盖人工填写的验证信息。
 */
import { readFile, writeFile, access } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inventoryPath = path.join(root, "scripts/lab-control-inventory.json");
const requireAll = process.argv.includes("--require-all");
const write = process.argv.includes("--write");
const errors = [];
const fail = (message) => errors.push(message);

async function exists(file) {
  try { await access(file, constants.F_OK); return true; } catch { return false; }
}

async function loadBrowserGlobal(file, name) {
  const code = await readFile(path.join(root, file), "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: file });
  if (!sandbox.window[name]) throw new Error(`${file} 未定义 window.${name}`);
  return sandbox.window[name];
}

function emptyTarget(id, status = "unverified") {
  return {
    id,
    status,
    schemaComplete: false,
    adapter: null,
    parameters: { declared: 0, verified: 0 },
    actions: { required: 0, verified: 0 },
    measurements: { required: 0, verified: 0 },
    evidence: [],
    notes: "",
  };
}

function sameCount(target, group) {
  const value = target[group];
  return value && Number.isInteger(value.declared ?? value.required)
    && Number.isInteger(value.verified)
    && value.verified >= 0
    && value.verified <= (value.declared ?? value.required);
}

const fullCapabilityCache = new Map();
async function capabilityFor(experiment, targetId) {
  const capabilities = experiment.capabilities?.length
    ? experiment.capabilities
    : [experiment.capability].filter(Boolean);
  const reference = capabilities.find((item) => (item.variantId || "default") === targetId
    || (!item.variantId && targetId === "default")) || null;
  if (!reference) return null;
  if (reference.parameters && reference.measurements) return reference;
  if (!reference.capabilityPath) return null;
  if (!fullCapabilityCache.has(reference.capabilityPath)) {
    fullCapabilityCache.set(reference.capabilityPath, readFile(
      path.resolve(root, reference.capabilityPath), "utf8",
    ).then((text) => JSON.parse(text)));
  }
  return fullCapabilityCache.get(reference.capabilityPath);
}

function declaredCounts(capability) {
  if (!capability) return null;
  return {
    parameters: Object.keys(capability.parameters || {}).length,
    actions: Object.keys(capability.semanticActions || {}).length,
    measurements: Object.keys(capability.measurements || {}).length,
  };
}

const registry = await loadBrowserGlobal("assets/experiments.js", "__EXPERIMENTS__");
const holo = await loadBrowserGlobal("assets/holo-catalog.js", "__HOLO_CATALOG__");
const solarIds = [];
for (let index = 1; index <= 9; index += 1) {
  const file = `sources/astro-lab/src/models/m${index}.js`;
  if (!(await exists(path.join(root, file)))) fail(`缺少太阳系模型源码：${file}`);
  solarIds.push(`M${index}`);
}
if (holo.experiments.length !== 42) fail(`全息目录应为 42 站，实际 ${holo.experiments.length}`);
const holoIds = holo.experiments.map((item) => item.id);

let inventory;
try {
  inventory = JSON.parse(await readFile(inventoryPath, "utf8"));
} catch (error) {
  throw new Error(`无法读取 lab-control-inventory.json：${error.message}`);
}
if (inventory.schemaVersion !== 1) fail("inventory.schemaVersion 必须为 1");
if (!inventory.entries || typeof inventory.entries !== "object" || Array.isArray(inventory.entries)) {
  throw new Error("inventory.entries 必须是对象");
}

const expectedIds = registry.map((item) => item.id);
if (expectedIds.length !== 90) fail(`门户注册表应为 90 项，实际 ${expectedIds.length}`);
if (new Set(expectedIds).size !== expectedIds.length) fail("门户注册表存在重复 ID");

if (write) {
  for (const experiment of registry) {
    const existing = inventory.entries[experiment.id];
    const expectedTargetIds = experiment.id === "physics.solar-system"
      ? solarIds
      : experiment.id === "physics.holo-phys-lab" ? holoIds : ["default"];
    if (!existing) {
      const partial = Boolean(experiment.capability);
      inventory.entries[experiment.id] = {
        title: experiment.title,
        entry: experiment.entry,
        notes: partial ? "已有 P3 试点；需按全参数/动作/测量标准复扫后才能 verified。" : "",
        targets: Object.fromEntries(expectedTargetIds.map((id) => [
          id, emptyTarget(id, partial && (id === "M6" || id === "default") ? "partial" : "unverified"),
        ])),
      };
    } else {
      existing.title = experiment.title;
      existing.entry = experiment.entry;
      existing.targets ||= {};
      for (const id of expectedTargetIds) {
        if (!existing.targets[id]) existing.targets[id] = emptyTarget(id);
        const candidate = id === "default" ? experiment.capability
          : experiment.capabilities?.find((item) => (item.variantId || "default") === id);
        const actualCapability = candidate || (id === "default" && experiment.capabilities?.length === 1
          && !experiment.capabilities[0].variantId ? experiment.capabilities[0] : null);
        if (actualCapability) {
          const fullCapability = await capabilityFor(experiment, id);
          const counts = declaredCounts(fullCapability);
          const target = existing.targets[id];
          target.schemaComplete = true;
          target.parameters.declared = counts.parameters;
          // Shrinking a schema removes obsolete declarations.  Evidence for
          // a removed name must not keep an impossible verified count.
          target.parameters.verified = Math.min(target.parameters.verified, counts.parameters);
          target.actions.required = counts.actions;
          target.measurements.required = counts.measurements;
          target.adapter ||= actualCapability.adapter || null;
        }
      }
    }
  }
  await writeFile(inventoryPath, `${JSON.stringify(inventory, null, 2)}\n`, "utf8");
}

const entries = inventory.entries;
for (const id of Object.keys(entries)) {
  if (!expectedIds.includes(id)) fail(`矩阵含未知门户 ID：${id}`);
}

let verifiedPortals = 0;
let verifiedTargets = 0;
let totalTargets = 0;
let partialPortals = 0;
const unverified = [];
for (const experiment of registry) {
  const entry = entries[experiment.id];
  if (!entry) { fail(`缺少门户条目：${experiment.id}`); continue; }
  const expectedTargetIds = experiment.id === "physics.solar-system"
    ? solarIds
    : experiment.id === "physics.holo-phys-lab" ? holoIds : ["default"];
  const actualTargets = entry.targets || {};
  for (const targetId of Object.keys(actualTargets)) {
    if (!expectedTargetIds.includes(targetId)) fail(`${experiment.id} 含未声明 target：${targetId}`);
  }
  let portalVerified = expectedTargetIds.length > 0;
  let portalPartial = false;
  for (const targetId of expectedTargetIds) {
    const errorCountBeforeTarget = errors.length;
    const target = actualTargets[targetId];
    totalTargets += 1;
    if (!target) {
      fail(`${experiment.id}/${targetId} 缺少 target`);
      portalVerified = false;
      continue;
    }
    if (!["unverified", "partial", "verified"].includes(target.status)) {
      fail(`${experiment.id}/${targetId}: 非法状态 ${target.status}`);
    }
    for (const group of ["parameters", "actions", "measurements"]) {
      if (!sameCount(target, group)) fail(`${experiment.id}/${targetId}: ${group} 计数非法`);
    }
    const capability = await capabilityFor(experiment, targetId);
    if (capability) {
      const expected = declaredCounts(capability);
      if (target.parameters.declared !== expected.parameters
          || target.actions.required !== expected.actions
          || target.measurements.required !== expected.measurements) {
        fail(`${experiment.id}/${targetId}: 矩阵声明计数与能力清单不一致；请用 --write 同步`);
      }
      if (target.schemaComplete !== true && target.status === "verified") {
        fail(`${experiment.id}/${targetId}: verified 必须声明 schemaComplete=true`);
      }
    } else if (target.status !== "unverified" || target.parameters.declared || target.actions.required
               || target.measurements.required) {
      fail(`${experiment.id}/${targetId}: 无能力清单却声明了参数/动作或非 unverified 状态`);
    }
    if (target.status === "verified") {
      const complete = target.schemaComplete === true
        && target.parameters.verified === target.parameters.declared
        && target.actions.verified === target.actions.required
        && target.measurements.verified === target.measurements.required
        && Array.isArray(target.evidence) && target.evidence.length > 0;
      if (!complete) {
        fail(`${experiment.id}/${targetId}: 标记 verified 但 schema/计数/证据不完整`);
      } else {
        for (const evidence of target.evidence) {
          if (typeof evidence !== "string") { fail(`${experiment.id}/${targetId}: evidence 必须是报告相对路径`); continue; }
          const reportPath = path.resolve(root, evidence);
          if (!reportPath.startsWith(`${path.join(root, "scripts/lab-results")}${path.sep}`)) {
            fail(`${experiment.id}/${targetId}: 证据必须位于 scripts/lab-results/`);
          } else if (!(await exists(reportPath))) {
            fail(`${experiment.id}/${targetId}: 证据文件不存在 ${evidence}`);
          } else {
            const report = JSON.parse(await readFile(reportPath, "utf8"));
            const resultEntries = Array.isArray(report.results)
              ? report.results.map((item) => [null, item])
              : report.results && typeof report.results === "object"
                ? Object.entries(report.results).map(([key, item]) => [key, item])
                : [];
            const matchesIdentity = (key, item) => (
              key === experiment.id
              || item.portalId === experiment.id
              || item.experimentId === experiment.id
              || item.id === experiment.id
              || ((experiment.id === "physics.solar-system" || experiment.id === "physics.holo-phys-lab")
                  && (item.targetId === targetId || item.variantId === targetId))
              || (experiment.id.startsWith("chemistry.macro.")
                  && /^chem\d{2}$/.test(item.name || "")
                  && experiment.id.startsWith(`chemistry.macro.${item.name.slice(4)}-`))
            );
            const targetMatches = (key, item) => key === targetId
              || item.targetId === targetId || item.variantId === targetId
              || (targetId === "default" && item.targetId === undefined && item.variantId === undefined);
            const matchingEntry = resultEntries.find(([key, item]) => item && typeof item === "object"
              && matchesIdentity(key, item)
              && targetMatches(key, item)
              && item.status !== "running");
            const matchingResult = matchingEntry?.[1] || null;
            const matchedIdentity = matchingEntry
              && matchesIdentity(matchingEntry[0], matchingResult);
            // Batch-level failure may belong to another experiment.  Judge
            // this target by its own result; final coverage still fails any
            // target whose own status/evidence is incomplete.
            if (!matchingResult || !matchedIdentity) {
              fail(`${experiment.id}/${targetId}: 证据报告不匹配或尚未完成`);
            } else {
              // Only the matching portal/target result is runtime evidence.
              // sourceModuleVerification is useful diagnostic data, but module
              // API calls are not a substitute for the per-page LabHost proof.
              const evidenceChecks = [...(matchingResult.checks || [])];
              const checkNames = new Set(evidenceChecks.map((check) => typeof check === "string" ? check : check.check));
              const declaredParameters = Object.keys(capability?.parameters || {});
              const declaredActions = Object.keys(capability?.semanticActions || {});
              const declaredMeasurements = Object.keys(capability?.measurements || {});
              const parameterContainers = [
                matchingResult.parameterReadback,
                matchingResult.parameterEvidence,
                matchingResult.readback,
              ].filter(Boolean).flatMap((value) => Array.isArray(value) ? value : [value])
                .filter((value) => value && typeof value === "object");
              const parameterRows = [
                ...parameterContainers,
                ...(Array.isArray(matchingResult.parameters) ? matchingResult.parameters : []),
              ].filter((row) => row && typeof row === "object" && (row.name || row.parameter));
              const parameterNames = new Set();
              for (const name of declaredParameters) {
                const rows = [
                  ...parameterContainers.map((container) => container[name]),
                  ...parameterRows.filter((row) => (row.name || row.parameter) === name),
                ].filter(Boolean);
                const valid = rows.some((row) => {
                  if (row.wireReadback !== undefined && row.sourceReadback !== undefined) {
                    const unwrap = (value) => value && typeof value === "object" && !Array.isArray(value)
                      && Object.keys(value).length === 1 && Object.hasOwn(value, "value")
                      ? value.value : value;
                    const definition = capability?.parameters?.[name] || {};
                    const sourceValue = definition.optionValues && row.input !== undefined
                      ? definition.optionValues[unwrap(row.input)] ?? row.sourceReadback
                      : unwrap(row.input);
                    return row.status === "pass"
                      && JSON.stringify(unwrap(row.input)) === JSON.stringify(unwrap(row.wireReadback))
                      && JSON.stringify(sourceValue) === JSON.stringify(unwrap(row.sourceReadback));
                  }
                  return row && (
                    row.ok === true || row.status === "pass" || row.status === "computed"
                    || (row.expected !== undefined && row.actual !== undefined
                      && JSON.stringify(row.expected) === JSON.stringify(row.actual))
                  );
                });
                if (valid) parameterNames.add(name);
              }
              const parameterEvidence = parameterNames.size;
              // AC-2 is stronger than name-level roundtrip evidence.  Prefer
              // explicit contract rows emitted by verify-parameter-contract;
              // legacy reports remain useful for actions/measurements but
              // cannot substitute for non-default state and negative proof.
              let contractResult = null;
              const contractFiles = [
                target.parameterContract,
                ...target.evidence,
              ].filter((file, index, all) => typeof file === "string" && all.indexOf(file) === index);
              for (const evidenceFile of contractFiles) {
                const contractPath = path.resolve(root, evidenceFile);
                if (!(await exists(contractPath))) continue;
                let contractReport;
                try { contractReport = JSON.parse(await readFile(contractPath, "utf8")); } catch { continue; }
                const rows = Array.isArray(contractReport.results) ? contractReport.results : [];
                const found = rows.find((row) => row && row.experimentId === experiment.id
                  && (row.targetId || "default") === targetId && row.status === "pass");
                if (found) { contractResult = found; break; }
              }
              if (contractResult) {
                const missingNonDefault = [];
                for (const name of declaredParameters) {
                  const row = contractResult.parameters?.[name];
                  const definition = capability.parameters[name] || {};
                  const fixedCondition = definition.fixedCondition === true
                    || (definition.fixedByDefault === true && definition.enum?.length === 1);
                  const nonDefault = fixedCondition || row?.nonDefault === true
                    || (row?.expected !== undefined
                      && JSON.stringify(row.expected) !== JSON.stringify(definition.default));
                  const evidenceCandidate = row?.candidates?.[row.evidenceCandidate]
                    || row?.candidates?.find((candidate) => candidate?.pass === true
                      && candidate?.run === "pass" && candidate?.runId && candidate?.revision !== undefined);
                  const valid = row?.status === "pass" && nonDefault
                    && row.expected !== undefined && row.actual !== undefined
                    && JSON.stringify(row.expected) === JSON.stringify(row.actual)
                    && (row.readback !== "mappedSourceState" || row.sourceActual !== undefined)
                    && evidenceCandidate?.pass === true && evidenceCandidate.run === "pass"
                    && typeof evidenceCandidate.runId === "string" && evidenceCandidate.runId.length > 0
                    && Number.isInteger(evidenceCandidate.revision)
                    && evidenceCandidate.revision === evidenceCandidate.configuredRevision
                    && JSON.stringify(evidenceCandidate.expected) === JSON.stringify(row.expected)
                    && JSON.stringify(evidenceCandidate.actual ?? null) === JSON.stringify(row.actual)
                    && JSON.stringify(evidenceCandidate.sourceActual ?? null) === JSON.stringify(row.sourceActual ?? null);
                  if (!valid) missingNonDefault.push(name);
                }
                const missingNegative = declaredParameters.filter((name) => {
                  const row = contractResult.negative?.[name];
                  return !row || row.status !== "pass" || row.accepted === true
                    || row.beforeRevision !== row.afterRevision || !row.error?.code;
                });
                if (declaredParameters.length === 0) {
                  const row = contractResult.negative?.__unknownParameter__;
                  if (!row || row.status !== "pass" || row.beforeRevision !== row.afterRevision) {
                    missingNegative.push("__unknownParameter__");
                  }
                }
                if (missingNonDefault.length || missingNegative.length || contractResult.negativeComplete !== true) {
                  fail(`${experiment.id}/${targetId}: AC-2 契约不完整（非默认状态 ${declaredParameters.length - missingNonDefault.length}/${declaredParameters.length}；`
                    + `负向缺失 ${missingNegative.join(",") || "negativeComplete=false"}）`);
                }
              } else {
                fail(`${experiment.id}/${targetId}: 缺少 AC-2 非默认参数与负向契约报告`);
              }
              const actionRows = Array.isArray(matchingResult.actions)
                ? matchingResult.actions
                : Object.entries(matchingResult.actionEvidence || {}).map(([name, value]) => ({ name, status: value?.status }));
              const actionEvidence = new Set([
                ...(Array.isArray(matchingResult.actionsVerified) ? matchingResult.actionsVerified : []),
                ...(Array.isArray(matchingResult.actionChecks) ? matchingResult.actionChecks.map((item) => item.name) : []),
                ...actionRows.filter((item) => item && (
                  item.status === "pass" || item.status === "ok" || item.status === "success"
                  || item.status === "computed" || item.ok === true
                )).map((item) => item.name),
              ].filter((name) => declaredActions.includes(name)));
              if (checkNames.has('pause_resume') || checkNames.has('pause_resume_step')
                  || checkNames.has('pause_resume_step_reverse_pause')) {
                for (const name of ['pause', 'resume', 'step']) if (declaredActions.includes(name)) actionEvidence.add(name);
              }
              if (checkNames.has('reset_preserves_config') || checkNames.has('reset')
                  || checkNames.has('negative_validation_revision_reset')) {
                if (declaredActions.includes('reset')) actionEvidence.add('reset');
              }
              if (checkNames.has('select_model') && declaredActions.includes('select_model')) {
                actionEvidence.add('select_model');
              }
              if (matchingResult.customActionVerified && declaredActions.includes(matchingResult.customActionVerified)) {
                actionEvidence.add(matchingResult.customActionVerified);
              }
              const measurementContainers = [
                matchingResult.measurementEvidence,
                matchingResult.measurements,
                matchingResult.finalMeasurements,
                matchingResult.measurements?.values,
                matchingResult.initialMeasurements,
                matchingResult.initialMeasurementEvidence,
                ...(Array.isArray(matchingResult.contexts)
                  ? matchingResult.contexts.map((context) => context.values) : []),
                ...evidenceChecks.map((check) => typeof check === "object" ? [
                  check.measurements, check.readings, check.values,
                  check.after?.readings, check.after?.measurements,
                ] : []).flat(),
                ...evidenceChecks.map((check) => typeof check === "object" && check.electrons !== undefined
                  ? { selectedOrbitalElectrons: { value: check.electrons, status: "computed" } } : null),
              ].filter((value) => value && typeof value === "object" && !Array.isArray(value));
              const measurementEvidence = new Set();
              const rejectedMeasurements = [];
              const applicableExceptions = capability?.measurementNotApplicable || {};
              for (const name of declaredMeasurements) {
                const observations = measurementContainers
                  .map((container) => container[name])
                  .filter((value) => value !== undefined);
                const valid = observations.some((item) => {
                  if (typeof item === "number") return Number.isFinite(item);
                  if (!item || typeof item !== "object") return false;
                  if (item.status === "not_applicable" || item.applicable === false) {
                    return Boolean(applicableExceptions[name]?.reason || applicableExceptions[name]);
                  }
                  if (!["computed", "state_snapshot"].includes(item.status)) return false;
                  const raw = Object.hasOwn(item, "value") ? item.value : item;
                  const valueType = capability?.measurements?.[name]?.valueType;
                  if (valueType === "string") return typeof raw === "string" && raw.length > 0;
                  if (valueType === "boolean") return typeof raw === "boolean"
                    || (typeof raw === "number" && Number.isInteger(raw) && [0, 1].includes(raw));
                  if (["integer", "number"].includes(valueType)) {
                    return typeof raw === "number" && Number.isFinite(raw)
                      && (valueType !== "integer" || Number.isInteger(raw));
                  }
                  if (valueType === "object") {
                    return raw && typeof raw === "object" && !Array.isArray(raw)
                      && Object.keys(raw).length > 0;
                  }
                  if (valueType === "array") return Array.isArray(raw) && raw.length > 0;
                  if (typeof raw === "number") return Number.isFinite(raw);
                  return typeof raw === "string" ? raw.length > 0 : typeof raw === "boolean";
                });
                if (valid) measurementEvidence.add(name);
                else if (observations.length) rejectedMeasurements.push(name);
              }
              const parameterComplete = parameterEvidence === declaredParameters.length;
              const actionsComplete = declaredActions.every((name) => actionEvidence.has(name))
                && actionEvidence.size <= declaredActions.length;
              const measurementsComplete = declaredMeasurements.every((name) => measurementEvidence.has(name));
              if (!parameterComplete || !actionsComplete || !measurementsComplete) {
                const invalid = rejectedMeasurements.length ? `；无效/非有限：${rejectedMeasurements.join(",")}` : "";
                fail(`${experiment.id}/${targetId}: 证据集合不完整（参数 ${parameterEvidence}/${declaredParameters.length}，`
                  + `动作 ${actionEvidence.size}/${declaredActions.length}，测量 ${measurementEvidence.size}/${declaredMeasurements.length}）${invalid}`);
              }
            }
          }
        }
      }
    }
    const targetPassed = target.status === "verified" && errors.length === errorCountBeforeTarget;
    if (targetPassed) verifiedTargets += 1;
    else portalVerified = false;
    if (target.status === "partial") portalPartial = true;
    if (target.status === "unverified") unverified.push(`${experiment.id}/${targetId}`);
  }
  if (portalVerified) verifiedPortals += 1;
  if (portalPartial) partialPortals += 1;
}

const summary = {
  portals: expectedIds.length,
  verifiedPortals,
  partialPortals,
  targets: totalTargets,
  verifiedTargets,
  unverifiedTargets: unverified.length,
};
console.log(`Lab control coverage: ${verifiedPortals}/${expectedIds.length} portals verified; `
  + `${verifiedTargets}/${totalTargets} variants/stations verified; ${partialPortals} portals partial.`);

if (requireAll && (verifiedPortals !== expectedIds.length || verifiedTargets !== totalTargets)) {
  fail(`最终验收要求 90/90 门户及全部子目标 verified；当前 ${verifiedPortals}/${expectedIds.length}`);
}
if (errors.length) {
  console.error(`\n覆盖检查失败（${errors.length}）：`);
  for (const error of errors.slice(0, 80)) console.error(`- ${error}`);
  if (errors.length > 80) console.error(`…另有 ${errors.length - 80} 项`);
  process.exitCode = 1;
} else {
  console.log("覆盖矩阵结构与证据一致性检查通过。");
}
