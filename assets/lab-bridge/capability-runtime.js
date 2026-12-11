/** Mount a page adapter using its adjacent capabilities.v1.json as schema. */
import { LabRuntime } from './runtime.js';
import { validateSchemaParams } from './schema-params.js';
import { ProtocolError, ERROR_CODES } from './protocol.js';

export async function mountCapabilityRuntime(options) {
  if (window.__vepLabRuntime && !options.replace) return window.__vepLabRuntime;
  const response = await fetch(new URL('./capabilities.v1.json', window.location.href), { cache: 'no-store' });
  if (!response.ok) throw new Error(`能力清单加载失败：${response.status}`);
  const capability = await response.json();
  if (capability.experimentId !== options.experimentId) {
    throw new Error('能力清单 experimentId 与页面适配器不一致');
  }
  const actions = {};
  for (const [name, handler] of Object.entries(options.actions || {})) {
    actions[name] = async (args, context) => {
      if (args && Object.keys(args).length) {
        throw new ProtocolError(ERROR_CODES.INVALID_ACTION, `${name} 不接受参数`);
      }
      return handler(context);
    };
  }
  const runtime = new LabRuntime({
    window,
    experimentId: options.experimentId,
    variantId: options.variantId || capability.variantId || '',
    validateParams(raw, context) {
      const base = validateSchemaParams(capability.parameters, raw);
      if (!base.ok) return base;
      return options.validateParams ? options.validateParams(base.value, capability, context) : base;
    },
    applyParams: options.applyParams,
    run: options.run,
    getMeasurements: options.getMeasurements,
    actions,
  });
  runtime.attach();
  window.__vepLabRuntime = runtime;
  window.__vepLabCapability = capability;
  return runtime;
}

export function measured(value, unit, method, precision, reason = null) {
  const invalidNumber = typeof value === 'number' && !Number.isFinite(value);
  const emptyString = typeof value === 'string' && value.trim().length === 0;
  const available = value !== null && value !== undefined && !invalidNumber && !emptyString;
  return {
    value: available ? value : null,
    unit,
    status: available ? 'computed' : 'unavailable',
    method,
    precision,
    ...(!available && reason ? { reason } : {}),
  };
}
