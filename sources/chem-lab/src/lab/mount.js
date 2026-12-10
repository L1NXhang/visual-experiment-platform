/** 在单文件实验页中挂载共享桥 runtime（能力对象随源码打包，无需运行时 fetch）。 */
import { LabRuntime } from '../../../../assets/lab-bridge/runtime.js';
import { validateSchemaParams } from '../../../../assets/lab-bridge/schema-params.js';
import { ProtocolError } from '../../../../assets/lab-bridge/protocol.js';

function protocolError(error, fallback = 'INVALID_PARAMS') {
  if (error instanceof ProtocolError) return error;
  return new ProtocolError(error?.code || fallback, error?.message || '实验参数校验失败', {
    field: error?.field || null,
    details: error?.details || null,
  });
}

function validateActionEnvelope(capability, name, args) {
  const definition = capability.semanticActions?.[name];
  if (!definition) {
    throw new ProtocolError('ACTION_NOT_ALLOWED', `实验未声明动作 ${name}`);
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new ProtocolError('INVALID_ACTION', '动作参数必须是对象');
  }
  const schema = definition.argsSchema || {};
  const required = schema.requiredKeys || [];
  const missing = required.filter((key) => !Object.hasOwn(args, key));
  if (missing.length) {
    throw new ProtocolError('INVALID_ACTION', `动作缺少参数：${missing.join(', ')}`, {
      field: missing[0], details: { missing },
    });
  }
  if (schema.additionalProperties === false) {
    const allowed = new Set(Object.keys(schema.properties || {}));
    const extra = Object.keys(args).filter((key) => !allowed.has(key));
    if (extra.length) {
      throw new ProtocolError('INVALID_ACTION', `动作含未声明参数：${extra.join(', ')}`, {
        field: extra[0], details: { unknownFields: extra },
      });
    }
  }
}

export async function mountLabCapability(capability, hooks) {
  if (window.__vepLabRuntime && !hooks?.replace) return window.__vepLabRuntime;
  const actionHandlers = {};
  for (const name of Object.keys(capability.semanticActions || {})) {
    if (typeof hooks.actions?.[name] !== 'function') continue;
    actionHandlers[name] = async (args, context) => {
      validateActionEnvelope(capability, name, args);
      try {
        return await hooks.actions[name](args, context);
      } catch (error) {
        throw protocolError(error, 'INVALID_ACTION');
      }
    };
  }

  const runtime = new LabRuntime({
    window,
    experimentId: capability.experimentId,
    variantId: capability.variantId || '',
    validateParams(raw, context) {
      try {
        const pre = hooks.validateRaw ? hooks.validateRaw(raw) : null;
        if (pre && pre.ok === false) {
          const first = pre.errors?.[0] || {};
          return {
            ok: false,
            errors: [{
              field: first.field || '',
              code: first.code || 'INVALID_PARAMS',
              message: first.message,
              details: first.details,
            }],
          };
        }
        const base = validateSchemaParams(capability.parameters, raw);
        if (!base.ok) return base;
        if (hooks.inspectRaw) hooks.inspectRaw(raw);
        if (!hooks.validateParams) return base;
        const custom = hooks.validateParams(base.value, context);
        if (custom && custom.ok === false) return custom;
        return custom && custom.value ? custom : base;
      } catch (error) {
        const normalized = protocolError(error);
        return {
          ok: false,
          errors: [{
            field: normalized.field || '',
            code: normalized.code,
            message: normalized.message,
            details: normalized.details,
          }],
        };
      }
    },
    applyParams(params, context) {
      try {
        return hooks.applyParams?.(params, context);
      } catch (error) {
        throw protocolError(error, 'PARAM_APPLY_FAILED');
      }
    },
    run: hooks.run,
    getMeasurements: hooks.getMeasurements,
    actions: actionHandlers,
  });
  runtime.attach();
  window.__vepLabRuntime = runtime;
  window.__vepLabCapability = capability;
  window.__vepLabSupportedCatalog = capability.catalog;
  return runtime;
}

export function measured(value, unit, method, precision, reason = null) {
  const finite = typeof value === 'number' && Number.isFinite(value);
  return {
    value: finite ? value : null,
    unit,
    status: finite ? 'computed' : 'unavailable',
    method,
    precision,
    ...(!finite && reason ? { reason } : {}),
  };
}

export function measurementBundle(values, definitions, methods = {}) {
  const output = {};
  for (const [name, definition] of Object.entries(definitions)) {
    const value = values[name];
    const method = methods[name] || definition.description || 'catalog_model';
    const precision = definition.precision || (definition.valueType === 'integer' ? 1 : 0.0001);
    if (typeof value === 'number' && Number.isFinite(value)) {
      output[name] = measured(value, definition.unit, method, precision);
    } else {
      const reason = definition.nullReasonCodes?.[0] || 'MEASUREMENT_UNAVAILABLE';
      output[name] = measured(null, definition.unit, method, precision, reason);
    }
  }
  return output;
}

export function defaultsFromCapability(capability) {
  return Object.fromEntries(Object.entries(capability.parameters)
    .filter(([, definition]) => Object.hasOwn(definition, 'default'))
    .map(([name, definition]) => [name, structuredClone(definition.default)]));
}

export function invalidStructure(id, allowedIds) {
  return {
    ok: false,
    errors: [{
      field: 'structure.moleculeId',
      code: 'UNSUPPORTED_STRUCTURE',
      message: `结构 ${String(id)} 不在严格支持目录中`,
      details: { requestedId: id, allowedCount: allowedIds.length },
    }],
  };
}
