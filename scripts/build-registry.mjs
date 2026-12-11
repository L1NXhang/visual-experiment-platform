#!/usr/bin/env node
import { readdir, readFile, writeFile, access } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const experimentsRoot = path.join(root, "experiments");
const outputFile = path.join(root, "assets", "experiments.js");
const checkOnly = process.argv.includes("--check");
const errors = [];

const ACTIONS = new Set(["configure", "run", "getMeasurements"]);
const PARAM_TYPES = new Set(["number", "integer", "string", "boolean", "object", "array"]);
const ACTION_TYPES = new Set([
  "configure_experiment", "run_experiment", "configure_and_run", "reset", "pause",
  "resume", "step", "select", "apply_document", "experiment_action",
  "previous", "next",
]);
const MEASUREMENT_TYPES = new Set(["number", "integer", "string", "boolean", "array", "object"]);
const RUN_KINDS = new Set(["calculation", "deterministic_simulation", "current_model_snapshot"]);
const STEP_EPSILON = 1e-9;

const isDirectory = async (entry) => entry.isDirectory();
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;
const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isInteger = (value) => Number.isInteger(value);
const uniqueStrings = (values) => new Set(values).size === values.length;

const exists = async (file) => {
  try {
    await access(file, constants.F_OK);
    return true;
  } catch {
    return false;
  }
};

async function findManifests(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const manifests = [];
  for (const entry of entries) {
    if (entry.name.startsWith("_") || entry.name.startsWith(".")) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const manifestPath = path.join(fullPath, "experiment.json");
      if (await exists(manifestPath)) {
        manifests.push({ directory: fullPath, manifestPath });
      } else {
        manifests.push(...await findManifests(fullPath));
      }
    }
  }
  return manifests;
}

function fail(filePath, message) {
  errors.push(`${path.relative(root, filePath).split(path.sep).join("/")}: ${message}`);
}

/**
 * JSON.parse 会静默吞掉重复键；能力参数必须拒绝这种歧义。
 * 在 JSON.parse 成功后，用一个只做结构扫描的递归下降器收集重复键路径。
 */
function findDuplicateObjectKeys(text) {
  const duplicates = [];
  let index = 0;

  const skipWhitespace = () => {
    while (index < text.length && /\s/.test(text[index])) index++;
  };

  const scanString = () => {
    const start = index;
    index++; // opening quote
    while (index < text.length) {
      if (text[index] === "\\") {
        index += 2;
      } else if (text[index] === '"') {
        index++;
        break;
      } else {
        index++;
      }
    }
    return text.slice(start, index);
  };

  const pointer = (parts) => parts
    .map((part) => `/${String(part).replaceAll("~", "~0").replaceAll("/", "~1")}`)
    .join("");

  const scanValue = (parts) => {
    skipWhitespace();
    if (text[index] === "{") {
      index++;
      skipWhitespace();
      const seen = new Set();
      if (text[index] === "}") {
        index++;
        return;
      }
      while (index < text.length) {
        skipWhitespace();
        const rawKey = scanString();
        let key;
        try {
          key = JSON.parse(rawKey);
        } catch {
          return; // 整体 JSON.parse 会给出语法错误。
        }
        if (seen.has(key)) duplicates.push(pointer([...parts, key]));
        seen.add(key);
        skipWhitespace();
        if (text[index] !== ":") return;
        index++;
        scanValue([...parts, key]);
        skipWhitespace();
        if (text[index] === ",") {
          index++;
          continue;
        }
        if (text[index] === "}") {
          index++;
          return;
        }
        return;
      }
    } else if (text[index] === "[") {
      index++;
      skipWhitespace();
      let arrayIndex = 0;
      if (text[index] === "]") {
        index++;
        return;
      }
      while (index < text.length) {
        scanValue([...parts, arrayIndex]);
        arrayIndex++;
        skipWhitespace();
        if (text[index] === ",") {
          index++;
          continue;
        }
        if (text[index] === "]") {
          index++;
          return;
        }
        return;
      }
    } else if (text[index] === '"') {
      scanString();
    } else {
      // 已通过 JSON.parse，数字与 true/false/null 只需跳到当前容器分隔符。
      while (index < text.length && !/[,\]}]/.test(text[index])) index++;
    }
  };

  scanValue([]);
  return duplicates;
}

function isOnStep(value, min, step) {
  const quotient = (value - min) / step;
  return Number.isFinite(quotient) && Math.abs(quotient - Math.round(quotient)) <= STEP_EPSILON;
}

function validateStringList(value, { nonEmpty = true, unique = true } = {}) {
  return Array.isArray(value)
    && (!nonEmpty || value.length > 0)
    && value.every(isNonEmptyString)
    && (!unique || uniqueStrings(value));
}

function validateParameter(name, definition, context) {
  const { capabilityPath, aliases, stageValues } = context;
  const failParameter = (message) => fail(capabilityPath, `parameters.${name}: ${message}`);

  if (!isObject(definition)) {
    failParameter("必须是 JSON 对象");
    return;
  }
  if (!PARAM_TYPES.has(definition.type)) {
    failParameter(`type 必须是 ${[...PARAM_TYPES].join(" / ")}`);
    return;
  }
  if (!isNonEmptyString(definition.unit)) {
    failParameter("unit 必须是非空字符串；无量纲参数使用 dimensionless");
  }
  if (definition.required !== undefined && typeof definition.required !== "boolean") {
    failParameter("required 必须是布尔值");
  }
  for (const key of ["label", "description"]) {
    if (definition[key] !== undefined && typeof definition[key] !== "string") {
      failParameter(`${key} 必须是字符串`);
    }
  }

  if (definition.aliases !== undefined) {
    if (!validateStringList(definition.aliases)) {
      failParameter("aliases 必须是非空、无重复的字符串数组");
    } else {
      for (const alias of definition.aliases) {
        if (alias === name || aliases.has(alias)) {
          failParameter(`别名重复或与规范字段冲突：${alias}`);
        }
        aliases.set(alias, name);
      }
    }
  }

  if (definition.requiredWhen !== undefined) {
    if (!Array.isArray(definition.requiredWhen)) {
      failParameter("requiredWhen 必须是对象数组");
    } else {
      definition.requiredWhen.forEach((rule, index) => {
        if (!isObject(rule) || !isNonEmptyString(rule.stage)) {
          failParameter(`requiredWhen[${index}] 必须含非空 stage`);
        } else if (stageValues && !stageValues.has(rule.stage)) {
          failParameter(`requiredWhen[${index}].stage=${rule.stage} 不在 stage 枚举中`);
        }
        if (rule.reason !== undefined && !isNonEmptyString(rule.reason)) {
          failParameter(`requiredWhen[${index}].reason 必须是非空字符串`);
        }
      });
    }
  }

  if (definition.aliasConflict !== undefined
      && !["reject_when_conflicting", "reject_when_multiple"].includes(definition.aliasConflict)) {
    failParameter("aliasConflict 只能是 reject_when_conflicting 或 reject_when_multiple");
  }
  if (definition.fixedErrorCode !== undefined && !isNonEmptyString(definition.fixedErrorCode)) {
    failParameter("fixedErrorCode 必须是非空字符串");
  }
  if (definition.errorCodes !== undefined) {
    const allowedErrorKeys = new Set([
      "invalidType", "nonFinite", "outOfRange", "stepMismatch", "invalidEnum", "invalidInteger",
    ]);
    if (!isObject(definition.errorCodes)) {
      failParameter("errorCodes 必须是对象");
    } else {
      for (const [key, code] of Object.entries(definition.errorCodes)) {
        if (!allowedErrorKeys.has(key)) failParameter(`errorCodes.${key} 不是已知错误类别`);
        if (!isNonEmptyString(code)) failParameter(`errorCodes.${key} 必须是非空字符串`);
      }
    }
  }

  if (definition.enum !== undefined) {
    if (!Array.isArray(definition.enum) || definition.enum.length === 0) {
      failParameter("enum 必须是非空数组");
    } else if (!uniqueStrings(definition.enum)) {
      failParameter("enum 不得含重复值");
    }
  }

  if (definition.type === "number" || definition.type === "integer") {
    const numericKeys = definition.enum ? ["default"] : ["min", "max", "step", "default"];
    for (const key of numericKeys) {
      const value = definition[key];
      if (value === undefined && key !== "default") continue;
      if (!isFiniteNumber(value)) {
        failParameter(`${key} 必须是有限数值`);
      } else if (definition.type === "integer" && !Number.isInteger(value)) {
        failParameter(`${key} 对 integer 参数必须是整数`);
      }
    }

    const { min, max, step, default: defaultValue } = definition;
    if (isFiniteNumber(min) && isFiniteNumber(max) && min > max) {
      failParameter(`min=${min} 不能大于 max=${max}`);
    }
    if (isFiniteNumber(step) && step <= 0) {
      failParameter("step 必须大于 0");
    }
    if (isFiniteNumber(min) && isFiniteNumber(max) && isFiniteNumber(step) && step > 0) {
      if (!isOnStep(max, min, step)) {
        failParameter("max 必须落在 min + k*step 的网格上");
      }
    }
    if (isFiniteNumber(defaultValue)) {
      if (isFiniteNumber(min) && defaultValue < min) {
        failParameter(`default=${defaultValue} 小于 min=${min}`);
      }
      if (isFiniteNumber(max) && defaultValue > max) {
        failParameter(`default=${defaultValue} 大于 max=${max}`);
      }
      if (isFiniteNumber(min) && isFiniteNumber(step) && step > 0
          && !isOnStep(defaultValue, min, step)) {
        failParameter(`default=${defaultValue} 未与 min + k*step 对齐`);
      }
    }
    if (Array.isArray(definition.enum)) {
      for (const value of definition.enum) {
        const correctType = definition.type === "integer" ? isInteger(value) : isFiniteNumber(value);
        if (!correctType) {
          failParameter(`enum 值 ${JSON.stringify(value)} 不符合 ${definition.type}`);
          continue;
        }
        if (isFiniteNumber(min) && value < min || isFiniteNumber(max) && value > max) {
          failParameter(`enum 值 ${value} 超出 [${min}, ${max}]`);
        }
        if (isFiniteNumber(min) && isFiniteNumber(step) && step > 0
            && !isOnStep(value, min, step)) {
          failParameter(`enum 值 ${value} 不符合步长 ${step}`);
        }
      }
      if (isFiniteNumber(defaultValue) && !definition.enum.includes(defaultValue)) {
        failParameter(`default=${defaultValue} 必须在 enum 中`);
      }
    }
    if (definition.fixedByDefault !== undefined && typeof definition.fixedByDefault !== "boolean") {
      failParameter("fixedByDefault 必须是布尔值");
    }
  } else if (definition.type === "string") {
    if (!Array.isArray(definition.enum) || definition.enum.some((value) => typeof value !== "string")) {
      failParameter("受控字符串参数必须提供字符串 enum");
    } else if (typeof definition.default !== "string") {
      failParameter("default 必须是字符串");
    } else if (!definition.enum.includes(definition.default)) {
      failParameter(`default=${definition.default} 必须在 enum 中`);
    }
  } else if (definition.type === "boolean") {
    if (typeof definition.default !== "boolean") {
      failParameter("boolean 参数的 default 必须是布尔值");
    }
  } else if (definition.type === "object" || definition.type === "array") {
    if (definition.maxItems !== undefined && (!Number.isInteger(definition.maxItems) || definition.maxItems <= 0)) {
      failParameter("maxItems 必须是正整数");
    }
    if (definition.minItems !== undefined && (!Number.isInteger(definition.minItems) || definition.minItems < 0)) {
      failParameter("minItems 必须是非负整数");
    }
    if (definition.maxProperties !== undefined
        && (!Number.isInteger(definition.maxProperties) || definition.maxProperties <= 0)) {
      failParameter("maxProperties 必须是正整数");
    }
    if (definition.requiredKeys !== undefined && !validateStringList(definition.requiredKeys)) {
      failParameter("requiredKeys 必须是非空、无重复的字符串数组");
    }
    if (definition.additionalProperties !== undefined && typeof definition.additionalProperties !== "boolean") {
      failParameter("additionalProperties 必须是布尔值");
    }
    if (definition.properties !== undefined && !isObject(definition.properties)) {
      failParameter("properties 必须是对象");
    }
  }

  if (definition.distanceSemantics !== undefined) {
    const semantics = definition.distanceSemantics;
    if (!isObject(semantics)) {
      failParameter("distanceSemantics 必须是对象");
    } else {
      for (const key of ["roleFields", "radiusFields", "allowedRoles"]) {
        if (!validateStringList(semantics[key])) {
          failParameter(`distanceSemantics.${key} 必须是非空、无重复的字符串数组`);
        }
      }
    }
  }
}

function validateStageRules(capability, capabilityPath, parameterNames, stageValues) {
  const rules = capability.stageRules;
  if (rules === undefined) return;
  if (!isObject(rules)) {
    fail(capabilityPath, "stageRules 必须是对象");
    return;
  }
  if (rules.studyVariables !== undefined) {
    if (!isObject(rules.studyVariables)) {
      fail(capabilityPath, "stageRules.studyVariables 必须是对象");
    } else {
      for (const [stage, parameter] of Object.entries(rules.studyVariables)) {
        if (stageValues && !stageValues.has(stage)) {
          fail(capabilityPath, `stageRules.studyVariables.${stage} 不在 stage 枚举中`);
        }
        if (parameter !== null && (typeof parameter !== "string" || !parameterNames.has(parameter))) {
          fail(capabilityPath, `stageRules.studyVariables.${stage} 指向未知参数 ${parameter}`);
        }
      }
    }
  }

  if (rules.controlledFields !== undefined) {
    if (!isObject(rules.controlledFields)) {
      fail(capabilityPath, "stageRules.controlledFields 必须是按阶段索引的字符串数组对象");
    } else {
      for (const [stage, fields] of Object.entries(rules.controlledFields)) {
        if (stageValues && !stageValues.has(stage)) {
          fail(capabilityPath, `stageRules.controlledFields.${stage} 不在 stage 枚举中`);
        }
        if (!validateStringList(fields)) {
          fail(capabilityPath, `stageRules.controlledFields.${stage} 必须是非空、无重复的字符串数组`);
        } else {
          for (const field of fields) {
            if (!parameterNames.has(field)) {
              fail(capabilityPath, `stageRules.controlledFields.${stage} 指向未知参数 ${field}`);
            }
          }
        }
      }
    }
  }

  for (const [stage, overrides] of Object.entries(rules)) {
    if (stage === "studyVariables" || stage === "controlledFields") continue;
    if (stageValues && !stageValues.has(stage)) {
      fail(capabilityPath, `stageRules.${stage} 不在 stage 枚举中`);
    }
    if (!isObject(overrides)) {
      fail(capabilityPath, `stageRules.${stage} 必须是按参数名索引的对象`);
      continue;
    }
    for (const [parameter, rule] of Object.entries(overrides)) {
      if (!parameterNames.has(parameter)) {
        fail(capabilityPath, `stageRules.${stage}.${parameter} 指向未知参数`);
      }
      if (!isObject(rule)) {
        fail(capabilityPath, `stageRules.${stage}.${parameter} 必须是对象`);
        continue;
      }
      if (rule.allowedValues !== undefined
          && (!Array.isArray(rule.allowedValues) || rule.allowedValues.length === 0)) {
        fail(capabilityPath, `stageRules.${stage}.${parameter}.allowedValues 必须是非空数组`);
      }
      if (rule.rejectOtherValues !== undefined && typeof rule.rejectOtherValues !== "boolean") {
        fail(capabilityPath, `stageRules.${stage}.${parameter}.rejectOtherValues 必须是布尔值`);
      }
      if (rule.code !== undefined && !isNonEmptyString(rule.code)) {
        fail(capabilityPath, `stageRules.${stage}.${parameter}.code 必须是非空字符串`);
      }
    }
  }
}

function validateUnitPolicy(capability, capabilityPath, parameterNames) {
  const policy = capability.unitPolicy;
  if (policy === undefined) return;
  if (!isObject(policy)) {
    fail(capabilityPath, "unitPolicy 必须是对象");
    return;
  }
  for (const key of ["objectForm", "unitsObject", "singleUnitObjectAmbiguous", "implicitConversion"]) {
    if (policy[key] !== undefined && typeof policy[key] !== "boolean") {
      fail(capabilityPath, `unitPolicy.${key} 必须是布尔值`);
    }
  }
  if (policy.fieldSuffix !== undefined && policy.fieldSuffix !== null
      && !isNonEmptyString(policy.fieldSuffix)) {
    fail(capabilityPath, "unitPolicy.fieldSuffix 必须是非空字符串或 null");
  }
  for (const key of ["massFields", "lengthFields"]) {
    if (policy[key] !== undefined) {
      if (!validateStringList(policy[key])) {
        fail(capabilityPath, `unitPolicy.${key} 必须是非空、无重复的字符串数组`);
      } else {
        for (const name of policy[key]) {
          if (!parameterNames.has(name)) fail(capabilityPath, `unitPolicy.${key} 指向未知参数 ${name}`);
        }
      }
    }
  }
  if (policy.rejectedFields !== undefined) {
    if (!isObject(policy.rejectedFields)) {
      fail(capabilityPath, "unitPolicy.rejectedFields 必须是对象");
    } else {
      for (const [field, rule] of Object.entries(policy.rejectedFields)) {
        if (!isObject(rule) || !parameterNames.has(rule.target) || !isNonEmptyString(rule.code)) {
          fail(capabilityPath, `unitPolicy.rejectedFields.${field} 需含已知 target 与非空 code`);
        }
      }
    }
  }
  if (policy.rejectedUnits !== undefined && !isObject(policy.rejectedUnits)) {
    fail(capabilityPath, "unitPolicy.rejectedUnits 必须是对象");
  }
}

function validateCapability(capability, { data, capabilityPath }) {
  const before = errors.length;
  const failCapability = (message) => fail(capabilityPath, message);

  if (!isObject(capability)) {
    failCapability("顶层必须是 JSON 对象");
    return null;
  }
  for (const key of [
    "experimentId", "contractVersion", "protocolVersion", "actions", "parameters",
    "measurements", "run", "provenance", "modelBoundary",
  ]) {
    if (!Object.hasOwn(capability, key)) failCapability(`缺少 ${key}`);
  }
  if (capability.experimentId !== data.id) {
    failCapability(`experimentId=${capability.experimentId} 必须与清单 id=${data.id} 一致`);
  }
  if (capability.variantId !== undefined
      && (!isNonEmptyString(capability.variantId) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(capability.variantId))) {
    failCapability("variantId 应为非空、无空格的稳定模型 ID");
  }
  for (const key of ["contractVersion", "protocolVersion"]) {
    if (capability[key] !== 1) failCapability(`${key} 只允许 1`);
  }
  if (!validateStringList(capability.actions)) {
    failCapability("actions 必须是非空、无重复的字符串数组");
  } else {
    for (const action of capability.actions) {
      if (!ACTIONS.has(action)) failCapability(`未知 action：${action}；允许 ${[...ACTIONS].join(" / ")}`);
    }
  }

  if (!isObject(capability.parameters) || Object.keys(capability.parameters).length === 0) {
    failCapability("parameters 必须是非空对象");
  }
  const parameterNames = new Set(Object.keys(isObject(capability.parameters) ? capability.parameters : {}));
  const aliases = new Map();
  let stageValues = null;
  if (isObject(capability.parameters)) {
    if (Object.hasOwn(capability.parameters, "stage")) {
      const stage = capability.parameters.stage;
      if (isObject(stage) && Array.isArray(stage.enum)) stageValues = new Set(stage.enum);
    }
    for (const [name, definition] of Object.entries(capability.parameters)) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)) {
        failCapability(`参数名不合法：${name}`);
        continue;
      }
      validateParameter(name, definition, { capabilityPath, aliases, stageValues });
    }
  }
  for (const [alias, target] of aliases) {
    if (parameterNames.has(alias)) {
      failCapability(`参数别名 ${alias} 与规范参数 ${target} 冲突`);
    }
  }

  if (!isObject(capability.measurements) || Object.keys(capability.measurements).length === 0) {
    failCapability("measurements 必须是非空对象");
  } else {
    for (const [name, measurement] of Object.entries(capability.measurements)) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)) {
        failCapability(`measurement 名不合法：${name}`);
      }
      if (!isObject(measurement)) {
        failCapability(`measurements.${name} 必须是对象`);
        continue;
      }
      if (!isNonEmptyString(measurement.unit)) {
        failCapability(`measurements.${name}.unit 必须是非空字符串`);
      }
      if (typeof measurement.nullable !== "boolean") {
        failCapability(`measurements.${name}.nullable 必须是布尔值`);
      }
      if (measurement.valueType !== undefined && !MEASUREMENT_TYPES.has(measurement.valueType)) {
        failCapability(`measurements.${name}.valueType 不合法`);
      }
      if (measurement.nullable === true) {
        if (!validateStringList(measurement.nullReasonCodes)) {
          failCapability(`可空测量 ${name} 必须声明非空 nullReasonCodes`);
        }
      } else if (measurement.nullReasonCodes !== undefined
                 && !validateStringList(measurement.nullReasonCodes, { nonEmpty: false })) {
        failCapability(`measurements.${name}.nullReasonCodes 必须是字符串数组`);
      }
      if (measurement.description !== undefined && typeof measurement.description !== "string") {
        failCapability(`measurements.${name}.description 必须是字符串`);
      }
    }
  }

  if (!isObject(capability.run)) {
    failCapability("run 必须是对象");
  } else {
    if (!RUN_KINDS.has(capability.run.kind)) {
      failCapability(`run.kind 只允许 ${[...RUN_KINDS].join(" / ")}`);
    }
    if (!isNonEmptyString(capability.run.model)) failCapability("run.model 必须是非空字符串");
    if (capability.run.immediate !== undefined && typeof capability.run.immediate !== "boolean") {
      failCapability("run.immediate 必须是布尔值");
    }
  }
  if (!isObject(capability.provenance)) {
    failCapability("provenance 必须是对象");
  } else {
    if (!isNonEmptyString(capability.provenance.kind)) failCapability("provenance.kind 必须是非空字符串");
    if (capability.provenance.observationUsesAnimationClock !== undefined
        && typeof capability.provenance.observationUsesAnimationClock !== "boolean") {
      failCapability("provenance.observationUsesAnimationClock 必须是布尔值");
    }
  }
  if (!isObject(capability.modelBoundary)) {
    failCapability("modelBoundary 必须是对象");
  } else {
    if (!isNonEmptyString(capability.modelBoundary.summary)) {
      failCapability("modelBoundary.summary 必须是非空字符串");
    }
    for (const key of ["assumptions", "notSupported"]) {
      if (!validateStringList(capability.modelBoundary[key])) {
        failCapability(`modelBoundary.${key} 必须是非空字符串数组`);
      }
    }
  }

  if (capability.title !== undefined && !isNonEmptyString(capability.title)) {
    failCapability("title 必须是非空字符串");
  }
  for (const key of ["basicParameterFields", "preferredMeasurements"]) {
    if (capability[key] !== undefined) {
      if (!validateStringList(capability[key])) failCapability(`${key} 必须是非空、无重复的字符串数组`);
      else if (key === "basicParameterFields") {
        for (const name of capability[key]) {
          if (!parameterNames.has(name)) failCapability(`${key} 指向未知参数 ${name}`);
        }
      }
    }
  }

  if (capability.allowedActionTypes !== undefined) {
    if (!validateStringList(capability.allowedActionTypes)) {
      failCapability("allowedActionTypes 必须是非空、无重复的字符串数组");
    } else {
      for (const actionType of capability.allowedActionTypes) {
        if (!ACTION_TYPES.has(actionType)) failCapability(`未知 allowedActionType：${actionType}`);
      }
    }
  }
  if (capability.semanticActions !== undefined) {
    if (!isObject(capability.semanticActions)) {
      failCapability("semanticActions 必须是对象");
    } else {
      for (const [name, action] of Object.entries(capability.semanticActions)) {
        if (!/^[a-z][A-Za-z0-9_.-]{0,63}$/.test(name)) failCapability(`语义动作名不合法：${name}`);
        if (isObject(action) && action.actionType === undefined && ACTION_TYPES.has(name)) {
          action.actionType = name;
        }
        if (!isObject(action) || !ACTION_TYPES.has(action.actionType)
            || !isNonEmptyString(action.label) || !isObject(action.argsSchema)) {
          failCapability(`semanticActions.${name} 需含合法 actionType、label 和 argsSchema 对象`);
        } else if (Array.isArray(capability.allowedActionTypes)
                   && !capability.allowedActionTypes.includes(action.actionType)) {
          failCapability(`semanticActions.${name}.actionType 未在 allowedActionTypes 中开放`);
        }
      }
    }
  }

  validateStageRules(capability, capabilityPath, parameterNames, stageValues);
  validateUnitPolicy(capability, capabilityPath, parameterNames);

  return errors.length === before ? capability : null;
}

function resolveCapabilityPath(directory, reference, manifestPath) {
  if (!isNonEmptyString(reference) || reference.includes("\0")) {
    fail(manifestPath, "capabilities 必须是非空的相对路径字符串");
    return null;
  }
  const segments = reference.split(/[\\/]/);
  if (path.isAbsolute(reference) || reference.startsWith("/") || segments.includes("..")) {
    fail(manifestPath, "capabilities 路径必须位于实验目录内，不得越界或使用 ..");
    return null;
  }
  const capabilityPath = path.resolve(directory, reference);
  const relative = path.relative(directory, capabilityPath);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    fail(manifestPath, "capabilities 路径不能超出实验目录");
    return null;
  }
  return capabilityPath;
}

const manifests = await findManifests(experimentsRoot);
const experiments = [];
const ids = new Set();
const variantKeys = new Set();

for (const { directory, manifestPath } of manifests) {
  let data;
  let manifestText;
  try {
    manifestText = await readFile(manifestPath, "utf8");
    data = JSON.parse(manifestText);
  } catch (error) {
    fail(manifestPath, `JSON 解析/读取失败：${error.message}`);
    continue;
  }
  const manifestDuplicates = findDuplicateObjectKeys(manifestText);
  if (manifestDuplicates.length) {
    fail(manifestPath, `存在重复 JSON 键：${manifestDuplicates.join(", ")}`);
    continue;
  }

  const relativeDirectory = path.relative(root, directory).split(path.sep).join("/");
  const expectedSubject = relativeDirectory.startsWith("experiments/physics/")
    ? "physics"
    : relativeDirectory.startsWith("experiments/chemistry/")
      ? "chemistry"
      : null;
  const expectedGroup = relativeDirectory.startsWith("experiments/chemistry/macro/")
    ? "macro"
    : relativeDirectory.startsWith("experiments/chemistry/micro/")
      ? "micro"
      : null;

  if (data.schemaVersion !== 1) fail(manifestPath, "schemaVersion 必须为 1");
  if (typeof data.id !== "string" || !/^[a-z0-9]+(?:\.[a-z0-9-]+)+$/.test(data.id)) {
    fail(manifestPath, "id 应为点分小写格式，例如 physics.reflection 或 chemistry.macro.chlorine-properties");
  }
  if (data.subject === "physics" && !data.id.startsWith("physics.")) {
    fail(manifestPath, "物理实验 id 必须以 physics. 开头");
  }
  if (data.subject === "chemistry" && !data.id.startsWith(`chemistry.${expectedGroup}.`)) {
    fail(manifestPath, `化学实验 id 必须以 chemistry.${expectedGroup}. 开头`);
  }
  if (ids.has(data.id)) fail(manifestPath, `id 重复：${data.id}`);
  ids.add(data.id);
  if (typeof data.title !== "string" || !data.title.trim()) fail(manifestPath, "title 不能为空");
  if (!["physics", "chemistry"].includes(data.subject)) {
    fail(manifestPath, "subject 只能是 physics 或 chemistry");
  }
  if (data.subject !== expectedSubject) {
    fail(manifestPath, `subject 与目录不一致，应为 ${expectedSubject}`);
  }
  if (data.subject === "chemistry" && !["macro", "micro"].includes(data.group)) {
    fail(manifestPath, "化学实验的 group 只能是 macro 或 micro");
  }
  if (data.subject === "chemistry" && data.group !== expectedGroup) {
    fail(manifestPath, `group 与目录不一致，应为 ${expectedGroup}`);
  }
  if (data.subject === "physics") {
    if (!["holo", "astro", "general"].includes(data.group)) {
      fail(manifestPath, "物理实验的 group 只能是 holo、astro 或 general");
    }
  }
  if (!Array.isArray(data.tags) || data.tags.some((tag) => typeof tag !== "string")) {
    fail(manifestPath, "tags 必须是字符串数组");
  }
  if (typeof data.description !== "string" || !data.description.trim()) {
    fail(manifestPath, "description 不能为空");
  }
  if (!["ready", "pending"].includes(data.status)) {
    fail(manifestPath, "status 只能是 ready 或 pending");
  }
  if (data.order !== undefined && (typeof data.order !== "number" || !Number.isFinite(data.order))) {
    fail(manifestPath, "order 必须是数字");
  }

  let declaredVariants = null;
  if (data.variants !== undefined) {
    if (!validateStringList(data.variants)
        || data.variants.some((variant) => !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(variant))) {
      fail(manifestPath, "variants 必须是无重复的稳定子模型 ID 数组");
    } else {
      declaredVariants = [...data.variants];
    }
  }

  const entry = data.entry ?? "index.html";
  if (typeof entry !== "string" || entry.startsWith("/") || entry.includes("..")) {
    fail(manifestPath, "entry 必须是实验目录内的相对路径");
  }
  const entryPath = path.resolve(directory, entry);
  if (!entryPath.startsWith(`${directory}${path.sep}`)) {
    fail(manifestPath, "entry 不能超出实验目录");
  }
  const entryExists = await exists(entryPath);
  if (data.status === "ready" && !entryExists) {
    fail(manifestPath, `status 为 ready，但入口文件不存在：${entry}`);
  }

  let art = null;
  if (data.art !== undefined) {
    if (typeof data.art !== "string" || data.art.startsWith("/") || data.art.includes("..")) {
      fail(manifestPath, "art 必须是仓库内的相对路径，例如 assets/art/solar-system.png");
    } else if (!(await exists(path.resolve(root, data.art)))) {
      fail(manifestPath, `art 指向的文件不存在：${data.art}`);
    } else {
      art = data.art;
    }
  }

  let capability = null;
  const capabilities = [];
  if (data.capabilities !== undefined) {
    const references = Array.isArray(data.capabilities) ? data.capabilities : [data.capabilities];
    if (!references.length) fail(manifestPath, "capabilities 数组不能为空");
    for (const reference of references) {
      const capabilityPath = resolveCapabilityPath(directory, reference, manifestPath);
      if (!capabilityPath) continue;
      let capabilityText;
      let parsedCapability;
      try {
        capabilityText = await readFile(capabilityPath, "utf8");
        parsedCapability = JSON.parse(capabilityText);
      } catch (error) {
        fail(capabilityPath, `能力文件读取/JSON 解析失败：${error.message}`);
      }
      if (capabilityText === undefined) continue;
      const duplicates = findDuplicateObjectKeys(capabilityText);
      if (duplicates.length) {
        fail(capabilityPath, `存在重复 JSON 键：${duplicates.join(", ")}`);
      }
      if (parsedCapability === undefined) continue;
      const validated = validateCapability(parsedCapability, { data, capabilityPath });
      if (!validated) continue;
      const variantId = validated.variantId ?? "";
      const key = `${data.id}\0${variantId}`;
      if (variantKeys.has(key)) {
        fail(capabilityPath, `experimentId/variantId 重复：${data.id} / ${variantId || "(default)"}`);
        continue;
      }
      variantKeys.add(key);
      if (variantId) {
        if (!declaredVariants?.includes(variantId)) {
          fail(capabilityPath, `variantId=${variantId} 未在 experiment.json 的 variants 中声明，父子关系无效`);
        }
      } else if (declaredVariants?.length) {
        fail(capabilityPath, "清单声明了 variants 时，默认 capability 不能使用空 variantId");
      }
      // Keep the portal registry small. Full parameter/measurement schemas are
      // fetched on demand by the lab panel and remain directly available to
      // CI/coverage tooling from their authoritative per-experiment files.
      capabilities.push({
        experimentId: validated.experimentId,
        ...(variantId ? { variantId } : {}),
        capabilityPath: path.relative(root, capabilityPath).split(path.sep).join("/"),
      });
    }
    if (capabilities.length === 1 && !(capabilities[0].variantId)) capability = capabilities[0];
  }

  experiments.push({
    id: data.id,
    title: data.title,
    subtitle: typeof data.subtitle === "string" ? data.subtitle : "",
    subject: data.subject,
    group: data.group ?? null,
    tags: [...new Set(data.tags ?? [])],
    description: data.description,
    status: data.status,
    art,
    order: data.order ?? 999,
    directory: relativeDirectory,
    entry: data.status === "ready" ? `${relativeDirectory}/${entry}` : null,
    ...(declaredVariants ? { variants: [...declaredVariants] } : {}),
    capability,
    ...(capabilities.length ? { capabilities } : {}),
  });
}

experiments.sort((a, b) =>
  a.subject.localeCompare(b.subject) ||
  String(a.group).localeCompare(String(b.group)) ||
  a.order - b.order ||
  // Deterministic across Windows/Linux ICU builds; do not use localeCompare
  // for the generated registry because Chinese collation differs by Node ICU.
  a.title < b.title ? -1 : a.title > b.title ? 1 : 0
);

if (errors.length) {
  console.error(`\n实验清单校验失败（${errors.length} 项）：`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

const json = JSON.stringify(experiments, null, 2)
  .replaceAll("<", "\\u003c")
  .replaceAll(">", "\\u003e")
  .replaceAll("&", "\\u0026")
  .replaceAll("\u2028", "\\u2028")
  .replaceAll("\u2029", "\\u2029");
const output = `// 此文件由 scripts/build-registry.mjs 自动生成，请勿手动编辑。\nwindow.__EXPERIMENTS__ = ${json};\n`;

if (checkOnly) {
  let current = "";
  try {
    current = await readFile(outputFile, "utf8");
  } catch {
    // The generated file does not exist yet.
  }
  if (current !== output) {
    console.error("assets/experiments.js 不是最新版本，请运行 npm run build:registry 后提交。");
    process.exit(1);
  }
  const capabilityCount = experiments.reduce((count, item) => count + (item.capabilities?.length || 0), 0);
  console.log(`清单检查通过：${experiments.length} 个实验，${capabilityCount} 个受控能力，注册表已是最新。`);
} else {
  await writeFile(outputFile, output, "utf8");
  const capabilityCount = experiments.reduce((count, item) => count + (item.capabilities?.length || 0), 0);
  console.log(`已生成 ${path.relative(root, outputFile)}：${experiments.length} 个实验，${capabilityCount} 个受控能力。`);
}
