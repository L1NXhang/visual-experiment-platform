import './styles/main.css';
import { App } from './core/app.js';
import { installHoloLabRuntime, exposeHoloBootFailure } from './agent/lab-runtime.js';

const bootNote = document.getElementById('boot-note');
try {
  const app = new App({
    canvas: document.getElementById('scene'),
    uiRoot: document.getElementById('ui'),
    labelRoot: document.getElementById('labels'),
  });
  window.__lab = app; // 保留原调试/状态入口；正式控制入口为 window.__lab.agent

  // 门户深链：phys/index.html#<实验站 id> 直接进入指定实验站，地址栏变化时同步切换
  let currentId = app.current?.id || app.registry[0].id;
  const applyHash = () => {
    const id = decodeURIComponent(location.hash.replace(/^#/, '')).trim();
    if (!id || id === currentId || !app.registry.some((e) => e.id === id)) return;
    currentId = id;
    app.load(id, { instant: true });
    // A manual in-page station switch must not leave a variant-specific bridge
    // accepting commands for the previous station.
    if (window.__vepHoloStation && window.__vepHoloStation !== id) {
      const previousStation = window.__vepHoloStation;
      window.__vepHoloLabRuntime?.destroy?.({ notify: false });
      window.__vepHoloLabRuntime = null;
      window.__vepHoloStation = null;
      window.__vepHoloBridgeError = {
        code: 'VARIANT_MISMATCH',
        message: '页面已切换实验站；请从门户按新 variant 重新打开，当前 Agent 桥接已停用。',
        expected: previousStation,
        actual: id,
      };
    }
  };
  window.addEventListener('hashchange', applyHash);
  applyHash();

  const requestedStation = currentId;
  try {
    installHoloLabRuntime(requestedStation);
    window.__vepHoloBridgeError = null;
  } catch (error) {
    // Manual simulation remains usable if the optional Agent bridge fails.
    window.__vepHoloBridgeError = {
      code: error?.code || 'BRIDGE_INIT_FAILED',
      message: error?.message || String(error),
    };
    console.warn('Holo Agent bridge unavailable', error);
  }

  try {
    if (!localStorage.getItem('holomech.welcome')) {
      app.ui.toggleHelp(true);
      localStorage.setItem('holomech.welcome', '1');
    }
  } catch {
    /* 忽略本地存储限制 */
  }
} catch (err) {
  exposeHoloBootFailure(err);
  console.error(err);
  bootNote.classList.add('err');
  bootNote.textContent = `初始化失败：${err?.message || err}\n请使用支持 WebGL2 的桌面浏览器（Chrome / Edge / Firefox 最新版）。`;
}
