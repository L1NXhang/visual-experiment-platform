import './styles/main.css';
import { App } from './core/app.js';

const bootNote = document.getElementById('boot-note');
try {
  const app = new App({
    canvas: document.getElementById('scene'),
    uiRoot: document.getElementById('ui'),
    labelRoot: document.getElementById('labels'),
  });
  window.__lab = app; // 便于调试与自动化测试

  // 门户深链：phys/index.html#<实验站 id> 直接进入指定实验站，地址栏变化时同步切换
  let currentId = app.registry[0].id;
  const applyHash = () => {
    const id = decodeURIComponent(location.hash.replace(/^#/, '')).trim();
    if (!id || id === currentId || !app.registry.some((e) => e.id === id)) return;
    currentId = id;
    app.load(id, { instant: true });
  };
  window.addEventListener('hashchange', applyHash);
  applyHash();

  try {
    if (!localStorage.getItem('holomech.welcome')) {
      app.ui.toggleHelp(true);
      localStorage.setItem('holomech.welcome', '1');
    }
  } catch {
    /* 忽略本地存储限制 */
  }
} catch (err) {
  console.error(err);
  bootNote.classList.add('err');
  bootNote.textContent = `初始化失败：${err?.message || err}\n请使用支持 WebGL2 的桌面浏览器（Chrome / Edge / Firefox 最新版）。`;
}
