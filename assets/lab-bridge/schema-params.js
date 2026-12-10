/** Small strict subset of the capability parameter schema for iframe adapters. */

export function validateSchemaParams(definitions, rawParams, { applyDefaults = true } = {}) {
  const errors = [];
  const input = rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams) ? rawParams : {};
  if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) {
    return { ok: false, errors: [{ field: '', code: 'INVALID_TYPE', message: 'params 必须是对象' }] };
  }
  const aliases = new Map();
  for (const [name, definition] of Object.entries(definitions)) {
    for (const alias of definition.aliases || []) aliases.set(alias, name);
  }
  const unknown = Object.keys(input).filter((name) => !Object.hasOwn(definitions, name) && !aliases.has(name));
  if (unknown.length) {
    return { ok: false, errors: unknown.map((field) => ({ field, code: 'UNKNOWN_PARAMETER' })) };
  }
  for (const [alias, name] of aliases) {
    if (Object.hasOwn(input, alias) && Object.hasOwn(input, name) && input[alias] !== input[name]) {
      return { ok: false, errors: [{ field: name, code: 'CONFLICTING_PARAMETER_ALIASES' }] };
    }
  }
  const value = {};
  for (const [name, definition] of Object.entries(definitions)) {
    const aliasesForName = definition.aliases || [];
    const suppliedName = Object.hasOwn(input, name) ? name : aliasesForName.find((alias) => Object.hasOwn(input, alias));
    if (!suppliedName) {
      if (applyDefaults && Object.hasOwn(definition, 'default')) value[name] = definition.default;
      continue;
    }
    const entry = input[suppliedName];
    const type = definition.type;
    let valid = true;
    if (type === 'number') valid = typeof entry === 'number' && Number.isFinite(entry);
    else if (type === 'integer') valid = Number.isInteger(entry);
    else if (type === 'string') valid = typeof entry === 'string' && entry.length <= 500;
    else if (type === 'boolean') valid = typeof entry === 'boolean';
    else if (type === 'object') valid = entry && typeof entry === 'object' && !Array.isArray(entry);
    else if (type === 'array') valid = Array.isArray(entry);
    if (!valid) {
      errors.push({ field: name, code: 'INVALID_TYPE' });
      continue;
    }
    if (type === 'number' || type === 'integer') {
      if (definition.min !== undefined && entry < definition.min
          || definition.max !== undefined && entry > definition.max) {
        errors.push({ field: name, code: 'PARAM_OUT_OF_RANGE', min: definition.min, max: definition.max });
        continue;
      }
      if (definition.step) {
        const base = definition.stepAnchor ?? definition.default ?? definition.min ?? 0;
        const quotient = (entry - base) / definition.step;
        if (Math.abs(quotient - Math.round(quotient)) > 1e-7) {
          errors.push({ field: name, code: 'PARAM_STEP_MISMATCH' });
          continue;
        }
      }
    }
    if (definition.enum && !definition.enum.includes(entry)) {
      errors.push({ field: name, code: 'INVALID_ENUM', allowed: definition.enum });
      continue;
    }
    if (definition.fixedByDefault && entry !== definition.default) {
      errors.push({ field: name, code: definition.fixedErrorCode || 'PARAMETER_LOCKED' });
      continue;
    }
    value[name] = entry;
  }
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

export function measurement(value, unit, method, precision, options = {}) {
  const finite = typeof value === 'number' && Number.isFinite(value);
  return {
    value: finite ? value : null,
    unit,
    status: finite ? (options.status || 'computed') : 'unavailable',
    method,
    precision,
    ...(!finite && options.reason ? { reason: options.reason } : {}),
  };
}

export function snapshotParams(sim, names) {
  return Object.fromEntries(names.map((name) => [name, sim[name]]));
}
