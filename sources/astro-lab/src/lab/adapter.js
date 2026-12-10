// Formal Agent-facing API for solar-system M1-M9.
// No eval, DOM selectors, arbitrary paths or generic command dispatch.

import { LabRuntime } from '../../../../assets/lab-bridge/runtime.js';
import { CAPABILITIES, MODEL_IDS, EXPERIMENT_ID } from './capability-specs.js';
import { validateModelParams } from './params.js';
import { calculateModel, measurementSet } from './calculate.js';

function paramMismatch(expected, actual) {
  for (const [key, value] of Object.entries(expected)) {
    if (!actual || actual[key] !== value) {
      const error = new Error(`参数 ${key} 应用后回读不一致：期望 ${value}，实际 ${actual?.[key]}`);
      error.code = 'PARAM_APPLY_FAILED';
      error.details = { field: key, expected: value, actual: actual?.[key] ?? null };
      return error;
    }
  }
  return null;
}

function requireEmptyArgs(handler) {
  return (args, context) => {
    if (args && Object.keys(args).length) {
      const error = new Error('该动作不接受参数');
      error.code = 'INVALID_ACTION';
      error.details = { allowedArgs: {} };
      throw error;
    }
    return handler(context);
  };
}

function stateResult(state, calculation = null) {
  return {
    ...state,
    ...(calculation ? {
      model: calculation.model,
      values: calculation.values,
      provenance: calculation.provenance,
      observationUsesAnimationClock: false,
    } : {}),
  };
}

export function installSolarLabAdapters() {
  const astro = window.__astro;
  if (!astro?.shell || window.__vepSolarLabRuntimes) {
    return window.__vepSolarLabRuntimes || null;
  }

  const runtimes = Object.create(null);

  for (const variantId of MODEL_IDS) {
    const capability = CAPABILITIES[variantId];
    let runtime;

    const openModel = () => {
      const opened = astro.showModels(variantId);
      if (opened === false) {
        const error = new Error(`无法加载模型 ${variantId}`);
        error.code = 'UNKNOWN_MODEL';
        throw error;
      }
      if (runtime && Object.keys(runtime.params).length) astro.shell.setParams(runtime.params);
    };

    const ensureModel = () => {
      const open = astro.shell.isOpen?.();
      const current = astro.shell.current?.()?.id ?? null;
      if (current !== variantId) {
        if (open) {
          const error = new Error(`当前为 ${current}，不能由 ${variantId} runtime 操作；请先显式执行 select_model。`);
          error.code = 'WRONG_MODEL_VARIANT';
          error.details = { current, expected: variantId };
          throw error;
        }
        // Preserve M6's original first-configure-from-solar-overview behavior.
        openModel();
      }
      const state = astro.shell.getState?.();
      if (state?.variantId !== variantId) {
        const error = new Error(`${variantId} 状态接口尚未就绪`);
        error.code = 'MODEL_NOT_READY';
        throw error;
      }
      return state;
    };

    const verifyConfiguredParams = () => {
      const state = ensureModel();
      const mismatch = paramMismatch(runtime.params, state.params);
      if (mismatch) {
        mismatch.code = 'STALE_STATE';
        mismatch.message = `页面参数已被手工修改，请基于当前 revision 重新 configure：${mismatch.message}`;
        mismatch.details = {
          ...(mismatch.details || {}),
          revision: runtime.revision,
          currentParams: state.params,
        };
        throw mismatch;
      }
      return state;
    };

    const actions = {
      select_model(args) {
        if (!args || Object.keys(args).length !== 1 || args.model !== variantId) {
          const error = new Error(`select_model 只接受 model=${variantId}`);
          error.code = 'INVALID_ACTION';
          error.details = { allowedModel: variantId };
          throw error;
        }
        openModel();
        return stateResult(astro.shell.getState());
      },
      reset: requireEmptyArgs(() => {
        ensureModel();
        astro.shell.reset();
        const state = astro.shell.setParams(runtime.params);
        const mismatch = paramMismatch(runtime.params, state.params);
        if (mismatch) throw mismatch;
        return stateResult(state);
      }),
      pause: requireEmptyArgs(() => {
        ensureModel();
        return stateResult(astro.shell.pause());
      }),
      resume: requireEmptyArgs(() => {
        ensureModel();
        return stateResult(astro.shell.resume());
      }),
    };

    if (variantId === 'M4') {
      actions.burn1 = requireEmptyArgs(() => {
        ensureModel();
        return stateResult(astro.shell.press('burn1'));
      });
      actions.burn2 = requireEmptyArgs(() => {
        ensureModel();
        return stateResult(astro.shell.press('burn2'));
      });
    }

    try {
      runtime = new LabRuntime({
        window,
        experimentId: EXPERIMENT_ID,
        variantId,
        validateParams(raw) {
          const result = validateModelParams(variantId, raw);
          if (!result.ok) return { ok: false, errors: result.errors };
          return { ok: true, value: result.value, params: result.params };
        },
        applyParams(params) {
          ensureModel();
          const state = astro.shell.setParams(params);
          const mismatch = paramMismatch(params, state.params);
          if (mismatch) throw mismatch;
        },
        async run({ params, runId, revision }) {
          const state = verifyConfiguredParams();
          const calculation = calculateModel(variantId, params, {
            liveState: astro.shell.getPhysicsState?.() ?? null,
          });
          const measurements = measurementSet(
            variantId, calculation.values, capability.measurements, calculation.stateDependentValues,
          );
          return {
            result: {
              ...calculation,
              runId,
              revision,
              state: stateResult(state),
            },
            measurements,
            warnings: ['读数来自客户端天体物理模型，不是真实望远镜或实验仪器测量。'],
          };
        },
        getMeasurements(run) {
          if (run.measurements && Object.keys(run.measurements).length) return run.measurements;
          const values = run.result?.values || {};
          return measurementSet(
            variantId, values, capability.measurements, run.result?.stateDependentValues || [],
          );
        },
        actions,
      });
      runtime.attach();
      runtimes[variantId] = runtime;
    } catch (error) {
      // Preserve manual use and other models if one runtime cannot initialize
      // (for example a non-HTTP origin). Do not claim that variant is ready.
      console.warn(`VEP ${variantId} lab adapter unavailable`, error);
    }
  }

  Object.freeze(runtimes);
  window.__vepSolarLabRuntimes = runtimes;
  // Backward-compatible handle used by the original M6 probe.
  if (runtimes.M6) window.__vepBinaryRuntime = runtimes.M6;
  return runtimes;
}
