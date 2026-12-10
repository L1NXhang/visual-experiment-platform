import { ELEMENTS, BY_Z } from './elements.js';
import { AtomView } from './atomView.js';
import { renderPeriodicTable, renderLegend, renderElementInfo, renderOrbitalPicker, renderRadiusCompare } from './ui.js';
import { orbitalLabel, zeffFromConfig } from './orbital.js';
import { initDrawers } from './drawer.js';
import './panels.js';
import './explore.js';
import { installMoleculeLabApi } from './lab/moleculeAdapter.js';

const $ = (s) => document.querySelector(s);

/* ------------------------------------------------------------------ 状态 */
const state = {
  tab: 'react',
  element: BY_Z[6],          // 默认碳
  orbital: null,
  mode: 'cloud',
};

/* ------------------------------------------------------------------ 原子页 */
const atomView = new AtomView($('#atom-canvas'));

function pickElement(el) {
  state.element = el;
  state.orbital = null;
  atomView.setElement(el);
  refreshAtomUI();
}

function refreshAtomUI() {
  renderPeriodicTable($('#ptable'), {
    onPick: pickElement,
    picked: [state.element.Z],
  });
  renderElementInfo($('#einfo'), state.element);
  renderOrbitalPicker($('#opicker'), state.element, state.orbital, (sel) => {
    state.orbital = sel;
    atomView.setOrbital(sel);
    refreshAtomUI();
  });
  renderRadiusCompare($('#aradius'), state.element, pickElement);
  updateOrbitalNote();
}

function updateOrbitalNote() {
  const el = state.element;
  const L = 'spdf';
  let txt;
  if (state.mode === 'ball') {
    txt = '球棍模型里的那个球：<b>实心球</b> = 共价半径 × 0.28，'
      + '<b>外层透明壳</b> = 范德华半径。两者同一比例尺。';
  } else if (state.mode === 'shell') {
    txt = '玻尔电子层模型：每层一个圆轨道，电子均匀分布并绕转。'
      + '直观但<b>不是</b>物理真实——真实电子没有固定轨道。';
  } else if (state.orbital) {
    const [n, l] = state.orbital;
    const ze = zeffFromConfig(el.config, n, l);
    const cnt = el.config.find(([a, b]) => a === n && b === l)[2];
    txt = `显示 <b>${n}${L[l]}</b> 亚层（${cnt} 个电子），有效核电荷 Z<sub>eff</sub> = ${ze.toFixed(2)}。
      暖色 = ψ &gt; 0，冷色 = ψ &lt; 0。`;
  } else {
    const maxN = Math.max(...el.config.map(([n]) => n));
    txt = `显示最外层（第 ${maxN} 层）全部轨道。内层电子云太小，会被价层盖住。
      暖色 = ψ &gt; 0，冷色 = ψ &lt; 0。`;
  }
  $('#onote').innerHTML = txt;
}

renderLegend($('#legend'));
atomView.setElement(state.element);   // 初始化：必须先给视图元素，否则 rebuild 直接返回
refreshAtomUI();

/* ------------------------------------------------------------------ 控件 */
/** 点大小 / 浓度只对电子云有意义，其他模式下灰掉，免得用户以为滑块坏了 */
function syncAtomControls() {
  const isCloud = state.mode === 'cloud';
  for (const id of ['#psize', '#popac']) {
    const input = $(id);
    input.disabled = !isCloud;
    input.closest('.slider').classList.toggle('off', !isCloud);
  }
  // 轨道选择器只对电子云有意义
  $('#opicker').classList.toggle('off', !isCloud);
  // 「电子绕核运动」只对电子层有意义
  const orbit = $('#orbit');
  if (orbit) {
    orbit.disabled = state.mode !== 'shell';
    orbit.closest('.chk').classList.toggle('off', state.mode !== 'shell');
  }
}

$('#view-mode').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('#view-mode').querySelectorAll('button').forEach((x) => x.classList.remove('on'));
  b.classList.add('on');
  state.mode = b.dataset.mode;
  atomView.setMode(state.mode);
  updateOrbitalNote();
  syncAtomControls();
});
syncAtomControls();
$('#axes').addEventListener('change', (e) => atomView.setAxes(e.target.checked));
$('#rot').addEventListener('change', (e) => atomView.setAutoRotate(e.target.checked));
$('#orbit').addEventListener('change', (e) => atomView.setOrbit(e.target.checked));
// 拖拽会停掉自动旋转，复选框要跟着取消勾选，否则勾选状态和实际不一致
atomView.onAutoRotate = (on) => { const c = $('#rot'); if (c) c.checked = on; };
$('#psize').addEventListener('input', (e) => atomView.setPointSize(+e.target.value));
$('#popac').addEventListener('input', (e) => atomView.setOpacity(+e.target.value));

/* 浮层不参与画布布局，悬停预览；点击可固定。 */
initDrawers();
// 元素周期表 / 元素详情展开或收起会改变可用舞台宽度；
// 电子层模式重新取景，避免最外层轨道被玻璃面板盖住。
for (const id of ['atom-left', 'atom-right']) {
  document.getElementById(id)?.closest('.lab-drawer')
    ?.addEventListener('drawerchange', () => {
      if (state.tab === 'atom' && state.mode === 'shell') atomView.rebuild();
    });
}

/* ------------------------------------------------------------------ 标签页 */
/** 顶栏是 fixed 且高度随内容变化，量出来写进 --top-h，给抽屉 / HUD / 有机容器让位 */
function syncTopHeight() {
  const tb = document.getElementById('top');
  const h = tb ? Math.ceil(tb.getBoundingClientRect().height) : 62;
  document.documentElement.style.setProperty('--top-h', h + 'px');
}
window.addEventListener('resize', syncTopHeight);
// 启动时也要量一次：否则 --top-h 是空的，抽屉 / HUD 会退回写死的 62px，
// 在 681–820px（顶栏实际 79px）压进顶栏第二行
syncTopHeight();
if (document.fonts?.ready) document.fonts.ready.then(syncTopHeight);

/** 只切界面，不动地址栏（深链回放、hashchange 用） */
function switchTab(tab) {
  $('#tabs').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.tab === tab));
  document.querySelectorAll('.tab').forEach((t) => t.classList.remove('on'));
  $('#tab-' + tab).classList.add('on');
  state.tab = tab;
  syncTopHeight();
  if (tab === 'atom') window.dispatchEvent(new Event('resize'));
  if (tab === 'explore' && window.__exploreInit) window.__exploreInit();
  if (tab === 'net' && window.__netInit) window.__netInit();
  if (tab === 'react' && window.__reactInit) window.__reactInit();
}

/**
 * 用户主动切 tab：把 tab 写进地址栏，浏览器「后退」就能回到上一个 tab，
 * 而不是一下退出整个实验室。
 * 写 hash 会触发 hashchange → routeHash → switchTab，所以这里不直接切。
 */
function gotoTab(tab) {
  const h = '#tab=' + tab;
  // 已经在同一个 tab（比如在反应列表里点一条反应）：不写 #tab=，否则会把 #rx= 覆盖掉
  if (state.tab === tab || location.hash === h) { switchTab(tab); return; }
  location.hash = h;
}
window.__switchTab = switchTab;
window.__gotoTab = gotoTab;

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) gotoTab(b.dataset.tab);
});

/* ------------------------------------------------------------------ 主循环 */
let last = performance.now();
let t = 0;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  t += dt;
  if (state.tab === 'atom') atomView.render(dt, t);
  if (state.tab === 'explore' && window.__exploreRender) window.__exploreRender(dt, t);
  if (state.tab === 'net' && window.__netRender) window.__netRender(dt, t);
  if (state.tab === 'react' && window.__reactRender) window.__reactRender(dt, t);
  requestAnimationFrame(loop);
}
/* ------------------------------------------------------------------ 深链路由 */
const TAB_IDS = ['atom', 'explore', 'net', 'react'];
function routeHash(hash) {
  if (hash === '#tab=organic' || /^#(?:mol=|rx=org-)/.test(hash)) {
    location.replace('organic.html' + (hash === '#tab=organic' ? '' : hash));
    return true;
  }
  const tab = /^#tab=([a-z]+)/.exec(hash || '');
  if (tab && TAB_IDS.includes(tab[1])) {
    switchTab(tab[1]);
    if (location.hash !== hash) history.replaceState(null, '', hash);
    return true;
  }
  if (/^#rx=/.test(hash)) {
    switchTab('react');
    window.__openFromHash?.(hash);
    return true;
  }
  // 旧链接 #tab=bond（三原子成键已移除）统一回到反应演示，避免黑屏。
  if (tab?.[1] === 'bond') {
    switchTab('react');
    history.replaceState(null, '', '#tab=react');
    return true;
  }
  switchTab('react');
}
window.addEventListener('hashchange', () => routeHash(location.hash));

routeHash(window.__bootHash);
requestAnimationFrame(loop);

window.__state = state;
window.__atomView = atomView;
window.__refreshAtomUI = refreshAtomUI;
window.__refreshAtomNote = updateOrbitalNote;
window.__syncAtomControls = syncAtomControls;
// 正式桥接在所有模块与全局视图就绪后挂载；失败不得阻断手动实验。
installMoleculeLabApi().catch((error) => {
  console.error('[molecule-lab] Agent adapter unavailable:', error);
});
