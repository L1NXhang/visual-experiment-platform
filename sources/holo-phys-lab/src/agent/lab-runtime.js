/**
 * VEP bridge v1 adapter for one exact holo station variant.
 *
 * The page can deep-link #<station>; the host then creates a variant-specific
 * LabHost. Direct callers can use window.__lab.agent without postMessage.
 */
import { LabRuntime } from '../../../../assets/lab-bridge/runtime.js';
import { ERROR_CODES, ProtocolError } from '../../../../assets/lab-bridge/protocol.js';
import { STATION_EXPERIMENT_ID, STATION_SCHEMAS } from './station-schemas.js';
import { validateStationParams } from './station-api.js';

function appReady() {
  const app = window.__lab;
  if (!app?.agent || !app.__stationControl) {
    throw new ProtocolError(ERROR_CODES.NOT_READY, '全息实验站尚未完成初始化或 WebGL 不可用');
  }
  return app;
}

function currentStation() {
  const app = appReady();
  const stationId = window.__vepHoloStation;
  if (!stationId || app.current?.id !== stationId) {
    throw new ProtocolError(ERROR_CODES.SESSION_MISMATCH, '当前页面实验站与会话 variant 不一致', {
      details: { expected: stationId, current: app.current?.id ?? null },
    });
  }
  return { app, stationId };
}

const MEASUREMENT_KEYS = ['value', 'unit', 'status', 'method', 'precision', 'reason'];

/** The wire protocol allows exactly these measurement fields; source metadata
 * remains available through the direct API's `details`, not on the wire. */
function bridgeMeasurements(values) {
  return Object.fromEntries(Object.entries(values).map(([key, item]) => [key,
    Object.fromEntries(MEASUREMENT_KEYS
      .filter((field) => Object.hasOwn(item, field))
      .map((field) => [field, item[field]]))]));
}

function controlError(error) {
  if (error instanceof ProtocolError) return error;
  const code = error?.code && /^[A-Z][A-Z0-9_]{2,63}$/.test(error.code)
    ? error.code : ERROR_CODES.INTERNAL_ERROR;
  return new ProtocolError(code, error?.message || '实验站控制失败', {
    field: error?.details?.field ?? null,
    details: error?.details ?? null,
  });
}

async function stationCall(method, ...args) {
  try {
    const { app, stationId } = currentStation();
    const generation = app.__stationControl.generation;
    const result = app.agent[method](stationId, ...args);
    if (app.__stationControl.generation !== generation && ['setParams'].includes(method)) {
      // A reset-triggering parameter apply bumps revision but not generation;
      // only an actual station load can change generation. Keep this guard for
      // future async hooks and never allow a late apply to cross stations.
      throw new ProtocolError(ERROR_CODES.SESSION_MISMATCH, '应用参数期间实验站已切换');
    }
    return result;
  } catch (error) {
    throw controlError(error);
  }
}

export function installHoloLabRuntime(stationId) {
  if (!STATION_SCHEMAS[stationId]) return null;
  if (window.__vepHoloLabRuntime) return window.__vepHoloLabRuntime;
  const app = appReady();
  window.__vepHoloStation = stationId;

  const actionNames = Object.keys(STATION_SCHEMAS[stationId].semanticActions || {});
  const actions = {};
  for (const name of actionNames) {
    actions[name] = async (args = {}) => {
      if (name === 'apply_preset') {
        if (typeof args.presetId !== 'string' || Object.keys(args).length !== 1) {
          throw new ProtocolError(ERROR_CODES.INVALID_ACTION, 'apply_preset 只接受一个字符串 presetId', {
            field: 'presetId', allowed: STATION_SCHEMAS[stationId].presets.map((preset) => preset.id),
          });
        }
        return stationCall('applyPreset', args.presetId);
      }
      if (Object.keys(args).length) {
        throw new ProtocolError(ERROR_CODES.INVALID_ACTION, `${name} 不接受参数`);
      }
      if (name === 'reset' || name === 'pause' || name === 'resume' || name === 'step') {
        return stationCall(name);
      }
      if (name.startsWith('do_')) return stationCall('runAction', name.slice(3));
      throw new ProtocolError(ERROR_CODES.ACTION_NOT_ALLOWED, `未注册动作：${name}`);
    };
  }

  const runtime = new LabRuntime({
    window,
    experimentId: STATION_EXPERIMENT_ID,
    variantId: stationId,
    validateParams(raw) {
      return validateStationParams(stationId, raw, { applyDefaults: false });
    },
    applyParams(params, context) {
      const { app: current, stationId: active } = currentStation();
      if (active !== context.variantId) {
        throw new ProtocolError(ERROR_CODES.VARIANT_MISMATCH, '跨站配置被拒绝');
      }
      const beforeGeneration = current.__stationControl.generation;
      // configure sends the complete normalized document from the host. For
      // partial direct API updates use window.__lab.agent.setParams.
      // LabRuntime has already checked its own configure revision. The direct
      // station revision also changes on reset/pause/load and is intentionally
      // separate from the bridge's configure-only revision counter.
      // validateStationParams preserves enum ID strings and {value} wrappers;
      // HoloStationControl performs the final source-value mapping and strict
      // readback, so do not unwrap/convert twice here.
      const result = current.agent.setParams(stationId, params);
      if (current.__stationControl.generation !== beforeGeneration) {
        throw new ProtocolError(ERROR_CODES.SESSION_MISMATCH, '配置期间实验站已切换');
      }
      for (const [key, definition] of Object.entries(STATION_SCHEMAS[stationId].parameters)) {
        if (params[key] === undefined) continue;
        const expected = definition.valueWrapper
          ? params[key].value
          : definition.optionValues ? definition.optionValues[params[key]] : params[key];
        const actual = result.sourceParams[key];
        if (actual !== expected && String(actual) !== String(expected)) {
          throw new ProtocolError(ERROR_CODES.INVALID_PARAMS, `参数 ${key} 回读不一致`, {
            field: key, details: { expected, actual },
          });
        }
      }
    },
    async run({ params, revision, runId }) {
      try {
      const state = await stationCall('getState');
      const measurement = await stationCall('getMeasurements');
      return {
        result: {
          stationId: state.stationId,
          stationName: state.name,
          stationNo: state.no,
          runId,
          revision,
          preset: state.preset,
          paused: state.paused,
          mode: state.mode,
          time: state.time,
          physicsTime: state.physicsTime,
          timeScale: state.timeScale,
          physicsDt: state.physicsDt,
          params: state.params,
          sourceParams: state.sourceParams,
          normalizedParams: params,
          simulationTime: measurement.simulationTime ?? null,
          clockTime: Number.isFinite(measurement.clockTime) ? measurement.clockTime : null,
        },
        measurements: bridgeMeasurements(measurement.values),
        warnings: [measurement.warning],
      };
      } catch (error) {
        window.__vepHoloLastRunError = { message: error?.message, stack: error?.stack, code: error?.code };
        throw error;
      }
    },
    async getMeasurements() {
      const result = await stationCall('getMeasurements');
      return { values: bridgeMeasurements(result.values), warnings: [result.warning, ...result.unavailable.map((item) => (
        `${item.key}: ${item.reason}`
      ))] };
    },
    actions,
  });
  runtime.attach();
  window.__vepHoloLabRuntime = runtime;
  window.__vepHoloCapability = STATION_SCHEMAS[stationId];
  return runtime;
}

/** Error shown by main.js when App construction fails before __lab exists. */
export function exposeHoloBootFailure(error) {
  window.__vepHoloBoot = {
    ok: false,
    code: error?.code || 'WEBGL_UNAVAILABLE',
    message: `全息实验站不可用：${error?.message || error}。请使用支持 WebGL2 的浏览器并启用硬件加速；手动实验页面不会被 Agent 初始化阻塞。`,
    at: new Date().toISOString(),
  };
}
