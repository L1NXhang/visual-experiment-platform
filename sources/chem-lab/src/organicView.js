/**
 * organicView.js — 「有机分子实验室」完整视图
 *
 * 自带 DOM 与样式，可挂载到任意容器；外壳后续接一个 tab 即可。
 * 本模块只读数据层，不修改任何几何坐标 / 键长。
 *
 * 导出接口（名字与签名固定）：
 *   mountOrganic(root, opts)        在 root 内构建全部 DOM，返回 { destroy(), view }
 *   window.__organicInit()          幂等初始化：找 #organic-root，找不到 console.warn 并退出
 *   window.__organicRender(dt)      每帧渲染（外壳主循环调用；未挂载时空操作）
 *   window.__organicOpenFromHash(s) 支持 #mol=<分子id> 与 #rx=<反应id>，返回是否命中
 *   window.__organicView            调试句柄（探针用）
 *
 * 三维约定（与 reactView.js 一致）：
 *   - 正交相机，避免近大远小影响结构判断
 *   - 球棍球半径 = 共价半径 × BALL_SCALE；空间填充 = 范德华半径；CPK 配色
 *   - 背景 makeStageTexture()，renderer alpha:false / preserveDrawingBuffer:true
 *   - 环境光 + 主光 + 补光三点布光
 */
import * as THREE from 'three';
import { COVALENT_R, BALL_SCALE, VDW_R, cpkOf, BOND_ORDER_TEXT } from './chemdata.js';
import {
  makeStudioTexture, syncStudioBackground, installColorPipeline,
  installStudioLights, makeAtomMaterial, makeBondMaterial,
} from './studio.js';
import { orgBondLength } from './orgbuild.js';
import { MoleculeDragController } from './moleculeDrag.js';
import { BY_SYM } from './elements.js';
import {
  ORG_MOLECULE_META, ORG_CLASSES, orgGeomOf, isRepeatUnit, orgMoleculeList,
} from './molecules-org.js';
import {
  ORG_ALL_SUBSTANCES, ORG_ALL_TYPES, ORG_REACTIONS, mechanismOf, mechSummary,
} from './organicMech.js';

/* ================================================================ 常量 */
const STATE_ZH = { gas: '气态', liquid: '液态', solid: '固态', aq: '溶液' };

const STAGE_TXT = {
  idle: '准备就绪',
  approach: '反应物分子靠近',
  break: '旧键断裂',
  form: '新键形成',
  product: '产物稳定',
};
const STAGE_ORDER = ['approach', 'break', 'form', 'product'];

/** 断键暖色 / 成键冷绿 / 键级变化第三种蓝 */
const COLOR_BOND = 0x8f99a3;
const COLOR_BROKEN = 0xe24b4a;
const COLOR_FORMED = 0x2c7a5b;
const COLOR_CHANGED = 0x6fa8ff;

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (x) => { const t = clamp01(x); return t * t * (3 - 2 * t); };
const ORDER_MARK = { 1: '—', 2: '=', 3: '≡' };

const REDUCED = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ================================================================ 样式（一次性注入，幂等） */
const CSS = `
.org {
  --org-panel-w: 306px;
  --org-panel-gap: 18px;
  --org-text: var(--text-1, #e9f0f5);
  --org-text-2: var(--text-2, #97a7b4);
  --org-text-3: var(--text-3, #6d7e8c);
  --org-surface: rgba(18, 25, 32, .72);
  --org-bg: transparent;
  --org-line: rgba(216, 234, 246, .12);
  --org-primary: #7fe3c8;
  --org-ok: #4cc39a;
  --org-danger: #ef7a72;
  --org-stage: transparent;
  --org-r2: 10px;
  --org-r3: 14px;
  --org-font: "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei", system-ui, sans-serif;
  --org-mono: "SF Mono", "JetBrains Mono", Consolas, monospace;

  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
  font-family: var(--org-font);
  color: var(--org-text);
  background: transparent;
  font-size: 13px;
  line-height: 1.5;
}
.org * { box-sizing: border-box; }

/* ------------------------------------------------------------ 左右悬浮检查器 */
.org-left, .org-right {
  position: absolute; z-index: 5;
  top: 18px; bottom: 20px;
  width: 306px;
  min-height: 0;
  overflow-y: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  border: 1px solid rgba(216, 234, 246, .16);
  border-radius: 16px;
  background: linear-gradient(180deg, rgba(22, 30, 38, .84), rgba(13, 19, 25, .90));
  box-shadow: 0 24px 60px -28px rgba(0, 0, 0, .75), inset 0 1px 0 rgba(255, 255, 255, .06);
  -webkit-backdrop-filter: blur(26px) saturate(135%);
  backdrop-filter: blur(26px) saturate(135%);
  scrollbar-width: thin;
}
.org-left { left: var(--org-panel-gap); }
.org-right { right: var(--org-panel-gap); }

/* 面板收放：圆形小把手固定在面板外缘；收起后只留把手，舞台获得完整宽度。
   动画只作用于 transform / opacity，不做宽度重排，避免画布和文字抖动。 */
.org-left, .org-right {
  transition: transform .28s cubic-bezier(.22, 1, .36, 1), opacity .18s ease, visibility 0s;
}
.org-panel-toggle {
  position: absolute; z-index: 8; top: 20px;
  width: 28px; height: 28px; padding: 0;
  display: grid; place-items: center;
  border: 1px solid rgba(216, 234, 246, .20);
  border-radius: 50%;
  background: rgba(13, 20, 26, .86);
  color: #b9cad7;
  font: 15px/1 var(--org-font);
  cursor: pointer;
  box-shadow: 0 8px 22px -12px rgba(0, 0, 0, .9), inset 0 1px 0 rgba(255,255,255,.07);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  transition: left .28s cubic-bezier(.22, 1, .36, 1), right .28s cubic-bezier(.22, 1, .36, 1), color .16s, border-color .16s, background .16s;
}
.org-panel-toggle:hover { color: #e6fff8; border-color: rgba(127, 227, 200, .48); background: rgba(20, 32, 38, .94); }
.org-panel-toggle.left { left: calc(var(--org-panel-gap) + var(--org-panel-w) - 14px); }
.org-panel-toggle.right { right: calc(var(--org-panel-gap) + var(--org-panel-w) - 14px); }
.org.panels-left-collapsed .org-left {
  transform: translateX(calc(-100% - 44px)); opacity: 0; pointer-events: none; visibility: hidden;
  transition: transform .28s cubic-bezier(.22, 1, .36, 1), opacity .18s ease, visibility 0s linear .28s;
}
.org.panels-right-collapsed .org-right {
  transform: translateX(calc(100% + 44px)); opacity: 0; pointer-events: none; visibility: hidden;
  transition: transform .28s cubic-bezier(.22, 1, .36, 1), opacity .18s ease, visibility 0s linear .28s;
}
.org.panels-left-collapsed .org-panel-toggle.left { left: var(--org-panel-gap); }
.org.panels-right-collapsed .org-panel-toggle.right { right: var(--org-panel-gap); }
.org.panels-both-collapsed .org-hud,
.org.panels-both-collapsed .org-stage-msg { max-width: calc(100% - 120px); }

/* 左栏第一段：分子库 / 反应，做成完整宽度的分段控件 */
.org-left > .org-seg { display: flex; width: 100%; padding: 4px; }
.org-left > .org-seg button { flex: 1; padding: 7px 10px; }
.org-seg button.on {
  background: rgba(127, 227, 200, .16);
  color: #dcfff5;
  box-shadow: inset 0 0 0 1px rgba(127, 227, 200, .28);
}

/* ------------------------------------------------------------ 分段 / 控件 */
.org-seg {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--org-line);
  border-radius: var(--org-r2);
  background: var(--bg-3, var(--bg-2, rgba(127,127,127,.06)));
}
.org-seg button {
  border: 0; background: transparent;
  padding: 6px 12px; border-radius: 7px;
  font: inherit; font-size: 12.5px; color: var(--org-text-2);
  cursor: pointer; white-space: nowrap;
}
.org-seg button.on { background: var(--org-surface); color: var(--org-text); }
.org-seg button:hover { color: var(--org-text); }

.org-search {
  width: 100%;
  height: 38px;
  padding: 0 12px;
  border: 1px solid rgba(216, 234, 246, .12);
  border-radius: 10px;
  background: rgba(8, 13, 17, .5);
  color: #e9f0f5;
  font: inherit; font-size: 12.5px;
}
.org-search:focus { outline: none; border-color: rgba(127, 227, 200, .55); box-shadow: 0 0 0 3px rgba(127, 227, 200, .12); }
.org-search::placeholder { color: #6d7e8c; }
select.org-search { color-scheme: dark; cursor: pointer; }

.org-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.org-chip {
  border: 1px solid var(--org-line);
  background: transparent;
  color: var(--org-text-2);
  border-radius: 999px;
  padding: 4px 11px;
  font: inherit; font-size: 12px; cursor: pointer;
}
.org-chip.on { background: var(--org-primary); border-color: var(--org-primary); color: #fff; }

.org-list { flex: 1 1 auto; min-height: 120px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; margin-right: -4px; padding-right: 4px; }
.org-item {
  position: relative;
  border: 1px solid rgba(216, 234, 246, .07);
  border-radius: 10px;
  padding: 9px 12px;
  cursor: pointer;
  background: rgba(255, 255, 255, .028);
  transition: background .16s, border-color .16s, transform .16s;
}
.org-item:hover { border-color: rgba(216, 234, 246, .2); background: rgba(255, 255, 255, .055); }
.org-item.on {
  border-color: rgba(127, 227, 200, .42);
  background: linear-gradient(90deg, rgba(127, 227, 200, .13), rgba(127, 227, 200, .03));
}
.org-item.on::before {
  content: ''; position: absolute; left: -1px; top: 20%; bottom: 20%;
  width: 2px; border-radius: 2px; background: var(--org-primary);
  box-shadow: 0 0 10px rgba(127, 227, 200, .7);
}
.org-item[aria-selected="true"] { background: rgba(127, 227, 200, .08); }
.org-it-t { font-size: 12.8px; color: #e6eef4; word-break: break-word; }
.org-item.on .org-it-t { color: #dcfff5; }
.org-it-s { font-size: 11px; color: #7d8f9d; margin-top: 3px; letter-spacing: .015em; }
.org-empty { color: var(--org-text-3); font-size: 12px; padding: 12px 4px; }
.org .dim { color: var(--org-text-3); }

.org-badge {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 7px;
  border: 1px solid var(--org-line);
  border-radius: 999px;
  font-size: 10.5px; color: var(--org-text-2);
  vertical-align: 1px;
}

/* ------------------------------------------------------------ 舞台 */
.org-stage {
  position: absolute; inset: 0;
  min-width: 0; min-height: 0;
  background: transparent;
}
.org-stage canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }

.org-hud {
  position: absolute; top: 18px; left: 50%;
  transform: translateX(-50%);
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  padding: 5px 8px; border-radius: 12px;
  border: 1px solid rgba(216, 234, 246, .14);
  background: rgba(11, 17, 22, .62);
  box-shadow: 0 14px 34px -18px rgba(0, 0, 0, .8), inset 0 1px 0 rgba(255, 255, 255, .05);
  color: var(--org-text-2);
  font-size: 12px;
  z-index: 4;
  max-width: calc(100% - 680px);
}
.org-hud .org-seg { padding: 3px; border-color: rgba(216, 234, 246, .1); background: rgba(8, 13, 17, .42); }
.org-hud .org-seg button { padding: 5px 12px; border-radius: 6px; }
.org-hud .org-seg button.on {
  background: rgba(127, 227, 200, .18);
  color: #dcfff5;
  box-shadow: inset 0 0 0 1px rgba(127, 227, 200, .28);
}
.org-hud-bl { top: auto; bottom: 22px; left: 50%; transform: translateX(-50%); }

.org-btn {
  height: 36px; padding: 0 14px;
  border: 1px solid var(--stroke-strong, var(--org-line));
  border-radius: var(--org-r2);
  background: transparent; color: var(--org-text);
  font: inherit; font-size: 12.5px; cursor: pointer;
}
.org-btn:hover { background: rgba(127,127,127,.07); }
.org-btn.org-primary { background: var(--org-primary); border-color: var(--org-primary); color: #fff; }
.org-btn.blocked { opacity: .6; }

.org-chk { display: inline-flex; align-items: center; gap: 5px; color: var(--org-text-2); cursor: pointer; }
.org-slider { display: inline-flex; align-items: center; gap: 6px; color: var(--org-text-2); }
.org-slider input { width: 84px; accent-color: var(--org-primary); }

.org-stage-msg {
  position: absolute; top: 76px; left: 50%; transform: translateX(-50%);
  max-width: min(560px, calc(100% - 680px));
  padding: 7px 14px;
  border-radius: 999px;
  background: rgba(11, 17, 22, .55);
  border: 1px solid rgba(216, 234, 246, .1);
  font-size: 12px; color: #b9cad7;
  text-align: center;
  z-index: 3; pointer-events: none;
}
.org-stage-msg:empty { display: none; }
.org-hint {
  position: absolute; bottom: 20px; right: 24px;
  font-size: 11px; color: rgba(214, 232, 244, .34);
  pointer-events: none; z-index: 2;
}

/* ------------------------------------------------------------ 详情面板 */
.org-detail { display: flex; flex-direction: column; gap: 14px; }
.org-panel {
  border: 0;
  border-top: 1px solid rgba(216, 234, 246, .08);
  border-radius: 0;
  padding: 14px 0 0;
  background: transparent;
}
.org-panel:first-child { border-top: 0; padding-top: 0; }
.org-label {
  display: flex; align-items: center; gap: 8px;
  font-size: 10px; font-weight: 600; letter-spacing: .16em;
  text-transform: uppercase;
  color: #6d7e8c; margin: 2px 0 10px;
}
.org-label::after { content: ''; flex: 1; height: 1px; background: linear-gradient(90deg, rgba(216,234,246,.12), transparent); }
.org-head { padding-bottom: 4px; }
.org-head .org-name { font-size: 21px; font-weight: 600; color: #f1f7fa; letter-spacing: .01em; }
.org-head .org-formula {
  font-family: var(--org-mono); font-size: 13px;
  color: var(--org-primary); margin-top: 5px; letter-spacing: .04em;
}

.org-kv { display: grid; grid-template-columns: 1fr 1fr; gap: 0 18px; margin: 8px 0; }
.org-kv dt { font-size: 11px; color: #6d7e8c; margin-top: 9px; }
.org-kv dd { margin: 2px 0 0; font-size: 12.5px; color: #dfe9f0; }
.org-kv > dt, .org-kv > dd { border-bottom: 1px solid rgba(216, 234, 246, .06); padding-bottom: 8px; }

.org-eq {
  font-size: 16px; line-height: 1.7; color: #e9fff8;
  padding: 12px 14px; text-align: center;
  border: 1px solid rgba(127, 227, 200, .22);
  border-radius: 12px;
  background: radial-gradient(120% 160% at 50% -30%, rgba(127, 227, 200, .16), transparent 62%), rgba(9, 15, 20, .45);
}
.org-type { font-size: 12px; font-weight: 500; margin-top: 8px; }

.org-groups { display: flex; flex-wrap: wrap; gap: 6px; }
.org-group {
  border: 1px solid rgba(216, 234, 246, .14); background: rgba(255, 255, 255, .03);
  border-radius: 999px; padding: 5px 12px;
  font: inherit; font-size: 11.5px; color: var(--org-text-2); cursor: pointer;
  transition: all .16s;
}
.org-group:hover { border-color: rgba(127, 227, 200, .4); color: #dcfff5; }
.org-group.on { border-color: rgba(127, 227, 200, .55); color: #dffff5; background: rgba(127, 227, 200, .16); }

.org-bondtable { width: 100%; border-collapse: collapse; font-size: 11.5px; }
.org-bondtable th, .org-bondtable td { padding: 7px 5px; border-bottom: 1px solid rgba(216, 234, 246, .07); text-align: left; }
.org-bondtable th { color: #6d7e8c; font-weight: 500; font-size: 10.5px; letter-spacing: .04em; }
.org-bondtable td { color: #cdd9e1; }
.org-bondtable td.num, .org-bondtable th.num { text-align: right; font-variant-numeric: tabular-nums; }
.org-bondtable .dim { color: #6d7e8c; }
.org-bondtable em { font-style: normal; color: #6d7e8c; font-size: 10.5px; }

.org-steps { display: flex; flex-direction: column; gap: 8px; }
.org-step { display: flex; gap: 9px; font-size: 12px; line-height: 1.6; color: var(--org-text-2); opacity: .45; transition: opacity .18s; }
.org-step.on { opacity: 1; color: #e6f0f5; }
.org-step i {
  flex: 0 0 18px; height: 18px; border-radius: 50%;
  border: 1px solid rgba(216, 234, 246, .16);
  display: inline-flex; align-items: center; justify-content: center;
  font-style: normal; font-size: 10.5px; color: var(--org-text-3);
}
.org-step.on i { background: rgba(127, 227, 200, .2); border-color: rgba(127, 227, 200, .5); color: var(--org-primary); }

.org-events { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.org-events li { font-size: 12.5px; color: var(--org-text-2); padding-left: 2px; }
.org-events li .tag { display: inline-block; min-width: 52px; font-size: 11px; margin-right: 6px; }
.org-events li.broken .tag { color: var(--org-danger); }
.org-events li.formed .tag { color: var(--org-ok); }
.org-events li.changed .tag { color: var(--info, #6fa8ff); }

.org-src, .org-note { font-size: 12px; color: var(--org-text-2); line-height: 1.6; }
.org-note { color: var(--org-text-2); }
.org-note b, .org-src b { color: var(--org-text); }

/* 条件面板 */
.org-cond { display: flex; flex-direction: column; gap: 10px; }
.org-cond-sub { font-size: 10.5px; letter-spacing: .14em; color: var(--org-text-3); }
.org-temp-wrap { position: relative; display: block; margin-top: 6px; }
.org-temp-band {
  position: absolute; top: 50%; transform: translateY(-50%);
  height: 6px; border-radius: 3px;
  background: rgba(127,127,127,.18);
  pointer-events: none;
}
.org-temp-wrap input[type="range"] { width: 100%; accent-color: var(--org-primary); }
.org-temp-scale { display: flex; justify-content: space-between; font-size: 10.5px; color: var(--org-text-3); margin-top: 2px; font-variant-numeric: tabular-nums; }
.org-cond-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12.5px; }
.org-cond-row select {
  height: 34px; border: 1px solid var(--stroke-strong, var(--org-line));
  border-radius: 8px; background: var(--org-surface); color: var(--org-text); padding: 0 8px; font: inherit;
}

.org-verdict { border-radius: var(--org-r2); padding: 10px 12px; font-size: 12.5px; }
.org-verdict.ok { background: rgba(44,122,91,.08); }
.org-verdict.no { background: rgba(226,75,74,.08); }
.org-verdict ul { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 5px; }
.org-verdict li { display: flex; gap: 7px; font-size: 12px; color: var(--org-text-2); }
.org-verdict li i { font-style: normal; }
.org-verdict li.ok i { color: var(--org-ok); }
.org-verdict li.no i { color: var(--org-danger); }
.org-verdict li em { font-style: normal; color: var(--org-text-3); margin-left: auto; }

/* 焦点环（两层：内圈底色 + 外圈主色） */
.org button:focus-visible, .org input:focus-visible, .org select:focus-visible, .org [tabindex]:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring, 0 0 0 2px var(--org-surface, #fff), 0 0 0 4px var(--org-primary, #5fe0cb));
}

@media (max-width: 1180px) {
  .org { --org-panel-w: 272px; --org-panel-gap: 14px; }
  .org-left, .org-right { width: 272px; padding: 14px; top: 14px; bottom: 16px; }
  .org-hud, .org-stage-msg { max-width: calc(100% - 596px); }
}
@media (max-width: 900px) {
  .org-left, .org-right {
    transform: none !important; opacity: 1 !important; visibility: visible !important;
  }
  .org-panel-toggle { display: none !important; }
}
@media (prefers-reduced-motion: reduce) {
  .org *, .org *::before, .org *::after { transition-duration: .01ms !important; animation-duration: .01ms !important; }
}
`;

let styleInjected = false;
function injectStyle() {
  if (styleInjected) return;
  if (document.getElementById('organic-view-style')) { styleInjected = true; return; }
  const el = document.createElement('style');
  el.id = 'organic-view-style';
  el.textContent = CSS;
  document.head.appendChild(el);
  styleInjected = true;
}

/* ================================================================ 三维舞台 */
class OrgStage {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x0d1014, 1);
    installColorPipeline(this.renderer);

    this.scene = new THREE.Scene();
    this.scene.background = makeStudioTexture();
    this.camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 600);
    this.root = new THREE.Group();
    this.scene.add(this.root);

    this._setupLights();

    this.mode = 'ball';
    this.payload = null;          // { kind:'mol', geom, meta } | { kind:'rx', rx, mech }
    this.atomObjs = [];
    this.bonds = [];
    this.stubLines = [];
    this.t = 0;
    this.playing = false;
    this.speed = 1;
    // 默认不自动旋转：用户不碰它的时候分子必须静止（要转就勾「自动旋转」）
    this.autoRotate = false;
    this.onAutoRotate = null;   // 拖拽会把它关掉，UI 的复选框要跟着取消勾选

    this.az = 0.5; this.pol = 1.25; this.dist = 8;
    this.ctr = new THREE.Vector3(0, 0, 0);
    this._drag = null;

    this.highlightOn = true;
    this.hlSet = null;

    this._bind();
    this.molDrag = new MoleculeDragController({
      canvas: this.canvas,
      root: this.root,
      cameraGetter: () => this.camera,
      enabled: () => !(this.payload?.kind === 'rx' && this.playing),
      resolveHit: (hit) => {
        let o = hit.object;
        while (o && o !== this.root) {
          const ao = o.userData?.atomOwner;
          if (ao) {
            if (this.payload?.kind === 'mol') {
              return this._singleRoot
                ? { group: this._singleRoot, rotX: this._singleRoot.rotation.x, rotY: this._singleRoot.rotation.y }
                : null;
            }
            const product = this.t >= 0.5;
            return product ? (ao._molP || ao._molR) : (ao._molR || ao._molP);
          }
          o = o.parent;
        }
        return null;
      },
      onActiveChange: (on) => {
        this._molDragging = on;
        // 抓住分子时暂停舞台自转，便于对准某个键角
        if (on) this.autoRotate = false;
      },
    });
    this._resize();
    this._ro = new ResizeObserver(() => this._resize());
    if (canvas.parentElement) this._ro.observe(canvas.parentElement);
    window.addEventListener('resize', this._onResize = () => this._resize());
  }

  _setupLights() {
    installStudioLights(this.scene, this.renderer);
  }

  _bind() {
    const c = this.canvas;
    c.style.touchAction = 'none';
    c.style.cursor = 'grab';
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this._drag = { x: e.clientX, y: e.clientY, az: this.az, pol: this.pol };
      c.style.cursor = 'grabbing';
      if (this.autoRotate) { this.autoRotate = false; this.onAutoRotate?.(false); }
    });
    c.addEventListener('pointermove', (e) => {
      if (!this._drag) return;
      this.az = this._drag.az - (e.clientX - this._drag.x) * 0.008;
      this.pol = Math.max(0.12, Math.min(Math.PI - 0.12, this._drag.pol - (e.clientY - this._drag.y) * 0.008));
    });
    const end = () => { this._drag = null; c.style.cursor = 'grab'; };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this._zoomMul = Math.max(0.35, Math.min(4, (this._zoomMul || 1) * (e.deltaY > 0 ? 1.1 : 0.9)));
      this.dist = this._baseDist() * this._zoomMul;
    }, { passive: false });
  }

  _onResize() {}

  /** 当前进度下、未受滚轮缩放影响的基准视窗高度 */
  _baseDist() {
    if (this.payload?.kind === 'rx' && this._rxDistR !== undefined) {
      const k = smooth(clamp01(((this.t || 0) - 0.15) / 0.75));
      return THREE.MathUtils.lerp(this._rxDistR, this._rxDistP, k);
    }
    return this._fitDist || this.dist;
  }

  _resize() {
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 600;
    // 跨越宽 / 窄布局断点时重新排布反应分子并取景；_fit 内部会再次调用本函数，
    // 用 _inFit 防止递归。
    const nowWide = w >= 760;
    if (!this._inFit && this._wasWide !== undefined && nowWide !== this._wasWide && this.atomObjs?.length) {
      this._wasWide = nowWide;
      this._inFit = true;
      try { this._fit(); } finally { this._inFit = false; }
      return;
    }
    this._wasWide = nowWide;
    this.renderer.setSize(w, h, false);
    syncStudioBackground(this.scene, w, h);
    const aspect = w / h;
    this.camera.left = -this.dist * aspect;
    this.camera.right = this.dist * aspect;
    this.camera.top = this.dist;
    this.camera.bottom = -this.dist;
    this.camera.updateProjectionMatrix();
  }

  _clear() {
    while (this.root.children.length) {
      const o = this.root.children.pop();
      o.traverse((x) => {
        if (x.geometry) x.geometry.dispose();
        if (x.material) {
          if (Array.isArray(x.material)) x.material.forEach((m) => m.dispose());
          else x.material.dispose();
        }
      });
    }
    this.atomObjs = [];
    this.bonds = [];
    this.stubLines = [];
    this._singleRoot = null;
    this._molStates = [];
    this.molDrag?.reset();
  }

  /* ---------------------------------------------------------- 原子 / 键 */
  _makeAtom(sym) {
    const g = new THREE.Group();
    const elR = (COVALENT_R[sym] ?? BY_SYM[sym]?.radius ?? 150) / 100;
    const color = new THREE.Color(cpkOf(sym));
    let r;
    if (this.mode === 'space') r = (VDW_R[sym] ?? 170) / 100;
    else if (this.mode === 'skeleton') r = (sym === 'C' || sym === 'H') ? 0.075 : 0.16;
    else r = Math.max(0.16, elR * BALL_SCALE);
    const mat = makeAtomMaterial(color, { transparent: true });
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(r, this.mode === 'space' ? 28 : 20, this.mode === 'space' ? 20 : 14),
      mat
    );
    g.add(ball);
    g.userData.sym = sym;
    g.userData.mat = mat;
    return g;
  }

  _mkBond(aObj, bObj, order, cls) {
    const group = new THREE.Group();
    const radius = this.mode === 'skeleton' ? 0.03 : this.mode === 'space' ? 0.05 : 0.075;
    const spacing = 0.18;
    const colorMap = { normal: COLOR_BOND, broken: COLOR_BROKEN, formed: COLOR_FORMED, changed: COLOR_CHANGED };
    const color = colorMap[cls] || COLOR_BOND;
    const meshes = [];
    for (let k = 0; k < order; k++) {
      const geo = new THREE.CylinderGeometry(radius, radius, 1, this.mode === 'skeleton' ? 6 : 12, 1, false);
      const mat = makeBondMaterial(color, { transparent: true });
      const m = new THREE.Mesh(geo, mat);
      group.add(m);
      meshes.push({ mesh: m, off: order === 1 ? 0 : (k - (order - 1) / 2) * spacing });
    }
    this.root.add(group);
    return { group, meshes, a: aObj, b: bObj, order, cls };
  }

  _addStub(fromPos, dir) {
    const len = 1.05;
    const end = new THREE.Vector3(
      fromPos[0] + dir[0] * len,
      fromPos[1] + dir[1] * len,
      fromPos[2] + dir[2] * len
    );
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...fromPos), end]);
    const mat = new THREE.LineDashedMaterial({ color: 0x9aa3ad, dashSize: 0.12, gapSize: 0.08, transparent: true, opacity: 0.85 });
    const line = new THREE.Line(geo, mat);
    line.computeLineDistances();
    this.root.add(line);
    this.stubLines.push(line);
    // 链端开口价的小节点
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.08, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.5, transparent: true, opacity: 0.85 })
    );
    dot.position.copy(end);
    this.root.add(dot);
  }

  _placeBond(bd) {
    const A = bd.a.obj.position;
    const B = bd.b.obj.position;
    const dir = new THREE.Vector3().subVectors(B, A);
    const len = dir.length();
    bd.group.visible = len > 1e-4;
    if (!bd.group.visible) return;
    dir.normalize();
    const mid = new THREE.Vector3().addVectors(A, B).multiplyScalar(0.5);
    let side = null;
    if (bd.order > 1) {
      const view = new THREE.Vector3().subVectors(this.camera.position, mid).normalize();
      side = new THREE.Vector3().crossVectors(dir, view);
      if (side.lengthSq() < 1e-6) {
        side = new THREE.Vector3().crossVectors(dir, Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0));
      }
      side.normalize();
    }
    for (const mm of bd.meshes) {
      const p = side ? mid.clone().addScaledVector(side, mm.off) : mid;
      mm.mesh.position.copy(p);
      mm.mesh.scale.set(1, len, 1);
      mm.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    }
  }

  /* ---------------------------------------------------------- 场景装载 */
  showMolecule(geom, meta) {
    this.payload = { kind: 'mol', geom, meta };
    this._clear();
    if (!geom) return;
    // 单分子：所有原子/键都挂在同一个旋转根下，拖拽时绕分子中心旋转，
    // 而不是让原子各自绕世界原点散开。
    this._singleRoot = new THREE.Group();
    this._singleRoot.userData.moleculeRoot = true;
    this.root.add(this._singleRoot);
    this.atomObjs = geom.atoms.map((a, i) => {
      const obj = this._makeAtom(a[0]);
      obj.position.set(a[1], a[2], a[3]);
      obj.userData.atomOwner = null;
      this._singleRoot.add(obj);
      const ao = { obj, sym: a[0], ri: i, rPos: [a[1], a[2], a[3]], pPos: [a[1], a[2], a[3]] };
      obj.userData.atomOwner = ao;
      return ao;
    });
    const by = (i) => this.atomObjs[i];
    for (const [ia, ib, order] of geom.bonds) {
      const bd = this._mkBond(by(ia), by(ib), order, 'normal');
      // _mkBond 默认挂到 this.root；单分子模式改挂到旋转根
      this._singleRoot.attach(bd.group);
      this.bonds.push(bd);
    }
    for (const [ai, dx, dy, dz] of (geom.stubs || [])) {
      this._addStub(geom.atoms[ai].slice(1), [dx, dy, dz]);
    }
    // 旋转轴取分子包围盒中心：先算出中心，再把所有原子/虚线平移到
    // 以中心为原点的局部坐标，最后把旋转根放到世界中的原中心。
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const a of geom.atoms) {
      for (let k = 0; k < 3; k++) {
        mn[k] = Math.min(mn[k], a[k + 1]);
        mx[k] = Math.max(mx[k], a[k + 1]);
      }
    }
    const center = new THREE.Vector3(
      (mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2
    );
    for (const ao of this.atomObjs) {
      ao.obj.position.sub(center);
      ao.rPos = ao.rPos.map((v, k) => v - center.getComponent(k));
      ao.pPos = ao.pPos.slice();
    }
    for (const line of this.stubLines) {
      this._singleRoot.attach(line);
      line.geometry.translate(-center.x, -center.y, -center.z);
    }
    this._singleRoot.position.copy(center);
    this._fit();
    this._applyHighlight();
  }

  showReaction(rx, mech) {
    this.payload = { kind: 'rx', rx, mech };
    this._clear();
    this.t = 0;
    this.playing = false;
    if (!mech || !mech.ok) return;

    const R = mech.R, P = mech.P;
    // 与无机反应舞台一致：宽屏把反应物 / 产物沿 x 轴排成横排方程式，
    // 否则 z 轴串列在 az≈0.5 的相机下会叠成一团、且整组被取景算法缩得很小。
    const wide = (this.canvas.clientWidth || 800) >= 760;
    const ballR = this.mode === 'space' ? 1.7 : 0.32;
    const layout = (flat, sign) => {
      const inst = flat.inst.map((m) => {
        const atoms = flat.atoms.filter((a) => a.mol === m.index);
        let c = [0, 0, 0];
        atoms.forEach((a) => { c[0] += a.pos[0]; c[1] += a.pos[1]; c[2] += a.pos[2]; });
        c = c.map((v) => v / Math.max(1, atoms.length));
        let span = 0, xhalf = 0;
        atoms.forEach((a) => {
          span = Math.max(span, Math.hypot(a.pos[0] - c[0], a.pos[1] - c[1], a.pos[2] - c[2]));
          xhalf = Math.max(xhalf, Math.abs(a.pos[0] - c[0]));
        });
        return { ...m, c, span, xhalf };
      });
      if (wide) {
        const gap = 0.55;
        const sizes = inst.map((m) => (m.xhalf + ballR + 0.22) * 2 + gap);
        const total = sizes.reduce((a, b) => a + b, 0);
        const inner = 1.5;
        let cursor = sign < 0 ? -inner - total : inner;
        inst.forEach((m, i) => {
          m.cx = cursor + sizes[i] / 2;
          cursor += sizes[i];
          m.cy = 0;
          m.cz = 0;
        });
      } else {
        const gap = 1.5;
        const total = inst.reduce((s, m) => s + m.span * 2, 0) + gap * Math.max(0, inst.length - 1);
        let z = -total / 2;
        const maxSpan = Math.max(0.5, ...inst.map((x) => x.span));
        inst.forEach((m) => {
          m.cz = z + m.span;
          z += m.span * 2 + gap;
          m.cx = sign * (maxSpan + 1.4);
          m.cy = 0;
        });
      }
      return inst;
    };
    this.az = wide ? 0.06 : 0.5;
    const rInst = layout(R, -1);
    const pInst = layout(P, 1);
    const instOf = (inst, mol) => inst.find((x) => x.index === mol) || inst[0];

    this.atomObjs = R.atoms.map((a, ri) => {
      const pi = mech.map[ri];
      const pAtom = pi >= 0 ? P.atoms[pi] : null;
      const rI = instOf(rInst, a.mol);
      const rPos = [
        a.pos[0] - rI.c[0] + rI.cx,
        a.pos[1] - rI.c[1] + rI.cy,
        a.pos[2] - rI.c[2] + rI.cz,
      ];
      let pPos = rPos;
      if (pAtom) {
        const pI = instOf(pInst, pAtom.mol);
        pPos = [
          pAtom.pos[0] - pI.c[0] + pI.cx,
          pAtom.pos[1] - pI.c[1] + pI.cy,
          pAtom.pos[2] - pI.c[2] + pI.cz,
        ];
      }
      const obj = this._makeAtom(a.sym);
      obj.position.set(...rPos);
      this.root.add(obj);
      const ao = { obj, sym: a.sym, ri: ri, pi, rPos, pPos };
      obj.userData.atomOwner = ao;
      return ao;
    });

    const rBy = (gi) => this.atomObjs[gi];
    const pBy = (gi) => (mech.inv[gi] >= 0 ? this.atomObjs[mech.inv[gi]] : null);

    // 分子旋转状态：按反应物/产物的每个实例分组，中心为该实例的几何中心。
    this._molStates = [];
    const buildMolStates = (inst, atoms, posKey, side) => {
      for (const mi of inst) {
        const list = atoms.filter((a) => a.mol === mi.index);
        if (!list.length) continue;
        const c = new THREE.Vector3(mi.cx, mi.cy, mi.cz);
        const st = {
          side, index: mi.index, atoms: [], center: c,
          quat: new THREE.Quaternion(), rotX: 0, rotY: 0,
        };
        this._molStates.push(st);
        for (const a of list) {
          const ao = this.atomObjs[a._globalIndex];
          if (!ao) continue;
          st.atoms.push(ao);
          if (side === 'r') ao._molR = st;
          else ao._molP = st;
        }
      }
    };
    R.atoms.forEach((a, i) => { a._globalIndex = i; });
    P.atoms.forEach((a, i) => { a._globalIndex = i; });
    // P.atoms 与 atomObjs 的对应关系通过 mech.inv 反查。
    // 注意：flatten() 给每个原子的字段是 idx（分子内下标），没有 index；
    // 之前误用 a.index 导致产物分子状态收集到 0 个原子、无法拖拽。
    const pIndexToAo = new Map();
    mech.inv.forEach((ri, pi) => { if (ri >= 0) pIndexToAo.set(pi, this.atomObjs[ri]); });
    buildMolStates(rInst, R.atoms, 'rPos', 'r');
    for (const mi of pInst) {
      const list = P.atoms.filter((a) => a.mol === mi.index);
      if (!list.length) continue;
      const st = {
        side: 'p', index: mi.index, atoms: [],
        center: new THREE.Vector3(mi.cx, mi.cy, mi.cz),
        quat: new THREE.Quaternion(), rotX: 0, rotY: 0,
      };
      this._molStates.push(st);
      for (const a of list) {
        const ao = pIndexToAo.get(a._globalIndex);
        if (!ao) continue;
        st.atoms.push(ao);
        ao._molP = st;
      }
    }

    const brokenSet = new Set(mech.broken.map((b) => `${b.a}-${b.b}`));
    const formedSet = new Set(mech.formed.map((b) => `${b.a}-${b.b}`));
    const changedSet = new Set(mech.changed.map((b) => `${b.a}-${b.b}`));
    const changedP = new Set(mech.changed.flatMap((b) => {
      const pa = mech.map[b.a], pb = mech.map[b.b];
      return pa >= 0 && pb >= 0 ? [`${pa}-${pb}`] : [];
    }));

    for (const b of R.bonds) {
      const cls = brokenSet.has(`${b.a}-${b.b}`) ? 'broken'
        : changedSet.has(`${b.a}-${b.b}`) ? 'changed' : 'normal';
      this.bonds.push({ ...this._mkBond(rBy(b.a), rBy(b.b), b.order, cls), kind: 'react' });
    }
    for (const b of P.bonds) {
      const cls = formedSet.has(`${b.a}-${b.b}`) ? 'formed'
        : changedP.has(`${b.a}-${b.b}`) ? 'changed' : 'normal';
      const ao = pBy(b.a), bo = pBy(b.b);
      if (ao && bo) this.bonds.push({ ...this._mkBond(ao, bo, b.order, cls), kind: 'prod' });
    }

    // 产物重复单元：stubs 虚线画在产物侧位置
    P.inst.forEach((m) => {
      if (!m.g.stubs) return;
      m.g.stubs.forEach(([ai, dx, dy, dz]) => {
        const pAtom = P.atoms.find((x) => x.mol === m.index && x.idx === ai);
        if (!pAtom) return;
        const pI = instOf(pInst, m.index);
        const wp = [
          pAtom.pos[0] - pI.c[0] + pI.cx,
          pAtom.pos[1] - pI.c[1] + pI.cy,
          pAtom.pos[2] - pI.c[2] + pI.cz,
        ];
        this._addStub(wp, [dx, dy, dz]);
      });
    });

    this._fit();
    this._applyHighlight();
  }

  setMode(m) {
    if (m === this.mode) return;
    this.mode = m;
    if (!this.payload) return;
    if (this.payload.kind === 'mol') this.showMolecule(this.payload.geom, this.payload.meta);
    else this.showReaction(this.payload.rx, this.payload.mech);
  }

  setHighlight(on, set) {
    this.highlightOn = on;
    this.hlSet = set;
    this._applyHighlight();
  }

  _applyHighlight() {
    if (!this.atomObjs.length) return;
    const active = this.highlightOn && this.hlSet && this.hlSet.size;
    for (const ao of this.atomObjs) {
      const mat = ao.obj.userData.mat;
      if (!active) {
        mat.opacity = 1;
        mat.emissive = new THREE.Color(0x000000);
        mat.emissiveIntensity = 0;
      } else if (this.hlSet.has(ao.ri)) {
        mat.opacity = 1;
        mat.emissive = new THREE.Color(cpkOf(ao.sym));
        mat.emissiveIntensity = 0.4;
      } else {
        mat.opacity = 0.35;
        mat.emissive = new THREE.Color(0x000000);
        mat.emissiveIntensity = 0;
      }
    }
  }

  _fit() {
    if (!this.atomObjs.length) { this.dist = 8; this.ctr.set(0, 0, 0); return; }
    const cw = this.canvas.clientWidth || 800, ch = this.canvas.clientHeight || 600;

    // 反应：反应物和产物分别取景。旧逻辑只按反应物宽度算一次 dist，
    // 但镜头却移到整条方程式中心，导致产物偏小、甚至被右侧面板切掉。
    if (this.payload?.kind === 'rx') {
      const org = this.canvas.closest('.org');
      const occluded = (selector) => {
        if (cw <= 900 || !org) return 14;
        const el = org.querySelector(selector);
        if (!el || getComputedStyle(el).display === 'none') return 14;
        const r = el.getBoundingClientRect();
        return Math.max(14, r.width + (r.left > cw / 2 ? cw - r.right : r.left) + 18);
      };
      const leftInset = occluded('.org-left');
      const rightInset = occluded('.org-right');
      const safeW = Math.max(300, cw - leftInset - rightInset);
      const safeH = Math.max(280, ch - 205);   // 顶部模式条 + 底部播放控制
      const ballR = this.mode === 'space' ? 1.55 : this.mode === 'skeleton' ? 0.2 : 0.34;
      const sinP = Math.sin(this.pol), cosP = Math.cos(this.pol);

      const bounds = (key) => {
        const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
        for (const ao of this.atomObjs) {
          const p = ao[key];
          for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); }
        }
        const c = mn.map((v, k) => (v + mx[k]) / 2);
        const hx = (mx[0] - mn[0]) / 2 + ballR + 0.45;
        const hy = (mx[1] - mn[1]) / 2 + ballR + 0.35;
        const hz = (mx[2] - mn[2]) / 2 + ballR + 0.35;
        // 宽屏横排时相机方位角接近 0，横向主要看 x；
        // 窄屏沿 z 轴串列、az≈0.5，横向要按 x/z 的合成展布计算。
        const horiz = cw >= 760 ? hx : Math.hypot(hx, hz);
        const dWidth = horiz * ch / safeW;
        const dHeight = (sinP * hy + cosP * (cw >= 760 ? hz : horiz)) * ch / safeH;
        return { c, d: Math.max(2.8, dWidth * 1.08, dHeight * 1.16) };
      };

      const R = bounds('rPos');
      const P = bounds('pPos');
      this._rxDistR = R.d;
      this._rxDistP = P.d;
      this._rxCtrR = new THREE.Vector3(...R.c);
      this._rxCtrP = new THREE.Vector3(...P.c);
      this._rxStartCtr = this._rxCtrR.clone();
      this._rxUnionCtr = this._rxCtrP.clone();
      this._zoomMul = this._zoomMul || 1;
      const k = smooth(clamp01(((this.t || 0) - 0.15) / 0.75));
      this.ctr.lerpVectors(this._rxCtrR, this._rxCtrP, k);
      this.ctr.y -= 0.1;
      this.dist = THREE.MathUtils.lerp(this._rxDistR, this._rxDistP, k);
      this._resize();
      return;
    }

    let c = [0, 0, 0];
    for (const ao of this.atomObjs) {
      c[0] += ao.rPos[0]; c[1] += ao.rPos[1]; c[2] += ao.rPos[2];
    }
    c = c.map((v) => v / this.atomObjs.length);
    let r = 0;
    for (const ao of this.atomObjs) {
      r = Math.max(r, Math.hypot(ao.rPos[0] - c[0], ao.rPos[1] - c[1], ao.rPos[2] - c[2]));
      r = Math.max(r, Math.hypot(ao.pPos[0] - c[0], ao.pPos[1] - c[1], ao.pPos[2] - c[2]));
    }
    this.ctr.set(...c);
    const pad = this.mode === 'space' ? 1.8 : this.mode === 'skeleton' ? 1.3 : 1.35;
    const allowance = this.mode === 'space' ? 0.55 : 0.25;
    this._fitDist = Math.max(2.5, (r + allowance) * pad);
    // 左右面板是悬浮的，分子居中展示；只留少量余量，避免过大分子压到面板。
    const w = this.canvas.clientWidth || 800;
    if (w >= 1180) this._fitDist *= 1.04;
    this.dist = this._fitDist * (this._zoomMul || 1);
    this._resize();
  }

  /* ---------------------------------------------------------- 每帧 */
  play() { this.playing = true; }
  pause() { this.playing = false; }
  reset() { this.t = 0; this.playing = false; this._apply(this.t); }
  setSpeed(v) { this.speed = v; }
  stageOf(t) {
    if (t < 0.02) return 'idle';
    if (t < 0.30) return 'approach';
    if (t < 0.55) return 'break';
    if (t < 0.85) return 'form';
    return 'product';
  }

  _apply(t) {
    if (!this.atomObjs.length) return;
    if (this.payload?.kind === 'rx') {
      const k = smooth((t - 0.25) / 0.7);
      // 反应开始 / 结束后保留轻微的分子悬浮，避免产物像被钉在固定坐标上。
      // 只做整体平动（同一分子共用相位），不会把分子骨架抖散；
      // 反应进行中幅度降到 0，避免干扰断键 / 成键动画。
      const idleA = Math.min(1,
        1 - smooth(clamp01((t - 0.02) / 0.12)) + smooth(clamp01((t - 0.86) / 0.14))
      );
      const tt = performance.now() / 1000;
      for (const ao of this.atomObjs) {
        ao.obj.position.set(
          ao.rPos[0] + (ao.pPos[0] - ao.rPos[0]) * k,
          ao.rPos[1] + (ao.pPos[1] - ao.rPos[1]) * k,
          ao.rPos[2] + (ao.pPos[2] - ao.rPos[2]) * k
        );
        const st = k < 0.5 ? ao._molR : ao._molP;
        if (st && idleA > 0.001 && !st.__userRotating) {
          st.seed ??= st.index * 1.91 + st.center.x * 0.37 + (st.side === 'p' ? 2.4 : 0);
          const amp = 0.055 * idleA;
          ao.obj.position.x += Math.sin(tt * 0.55 + st.seed) * amp;
          ao.obj.position.y += Math.cos(tt * 0.43 + st.seed * 1.7) * amp * 0.7;
          ao.obj.position.z += Math.sin(tt * 0.48 + st.seed * 2.3) * amp;
        }
      }
      const rA = 1 - clamp01((t - 0.34) / 0.2);
      const pA = clamp01((t - 0.56) / 0.22);
      for (const bd of this.bonds) {
        const a = bd.kind === 'react' ? rA : pA;
        bd.group.visible = a > 0.02;
        if (!bd.group.visible) continue;
        for (const mm of bd.meshes) mm.mesh.material.opacity = Math.min(1, a * 1.6);
        this._placeBond(bd);
      }
    } else {
      for (const bd of this.bonds) this._placeBond(bd);
    }

    // 反应分子的独立旋转（动画结束后仍可拖拽查看键角）
    if (this.payload?.kind === 'rx' && this._molStates) {
      const v = new THREE.Vector3();
      for (const st of this._molStates) {
        if (!st.quat || (st.rotX === 0 && st.rotY === 0)) continue;
        for (const ao of st.atoms) {
          const isR = st.side === 'r';
          if (isR && t > 0.55) continue;
          if (!isR && t < 0.45) continue;
          v.copy(ao.obj.position).sub(st.center).applyQuaternion(st.quat).add(st.center);
          ao.obj.position.copy(v);
        }
      }
      // 旋转后按原子新位置重摆所有键
      for (const bd of this.bonds) {
        const visible = bd.kind === 'react' ? t < 0.55 : t > 0.45;
        if (visible) this._placeBond(bd);
      }
    }
  }

  render(dt) {
    if (this.payload?.kind === 'rx' && this.playing) {
      this.t = Math.min(1, this.t + dt * 0.16 * this.speed);
      if (this.t >= 1) this.playing = false;
    }
    this._apply(this.t);

    if (this.autoRotate && !this._drag) this.az += dt * 0.2;
    if (this.payload?.kind === 'rx' && this._rxStartCtr && this._rxUnionCtr) {
      const k = smooth(clamp01((this.t - 0.15) / 0.75));
      this.ctr.lerpVectors(this._rxStartCtr, this._rxUnionCtr, k);
      this.ctr.y -= 0.1;
      // 随产物包围盒推进缩放；滚轮倍率保留，不能每帧把用户缩放覆盖掉。
      if (this._rxDistR !== undefined) this.dist = this._baseDist() * (this._zoomMul || 1);
    }
    const d = this.dist, sp = Math.sin(this.pol), tg = this.ctr;
    this.camera.position.set(
      tg.x + d * sp * Math.sin(this.az),
      tg.y + d * Math.cos(this.pol),
      tg.z + d * sp * Math.cos(this.az)
    );
    this.camera.lookAt(tg);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this._ro?.disconnect();
    window.removeEventListener('resize', this._onResize);
    this._clear();
    this.renderer.dispose();
  }
}

/* ================================================================ 视图编排 */
class OrganicView {
  constructor(root, opts = {}) {
    this.root = root;
    this.opts = opts;

    this.pane = 'mol';
    this.mode = 'ball';
    this.cls = '全部';
    this.query = '';
    this.selectedMol = null;
    this.selectedRx = null;
    this.activeGroup = null;      // 官能团按钮索引
    this.cond = { temp: 25, cat: false, states: {} };
    this.condOk = false;
    this.mech = null;
    this._lastStage = '';
    this._transientUntil = 0;
    this._panels = { left: false, right: false };

    this._buildDOM();
    this.stage = new OrgStage(this.refs.canvas);
    this._bind();
    this._renderChips();

    const list = orgMoleculeList();
    const pick = list.find((m) => m.id === 'C2H6O') || list[0];
    if (pick) this.selectMolecule(pick.id, { pushHash: false });
    else this._renderEmptyDetail();
  }

  _buildDOM() {
    const el = document.createElement('div');
    el.className = 'org';
    el.innerHTML = `
      <aside class="org-left" aria-label="筛选与列表">
        <div class="org-seg" role="group" aria-label="视图分段">
          <button type="button" data-pane="mol" class="on">分子库</button>
          <button type="button" data-pane="rx">反应</button>
        </div>
        <input class="org-search" type="search" placeholder="名称 / 分子式 / 官能团" aria-label="搜索分子或反应">
        <select class="org-chips org-search" aria-label="分子分类"></select>
        <div class="org-list" role="listbox" aria-label="列表"></div>
      </aside>
      <section class="org-stage" aria-label="有机分子观察台">
        <canvas aria-label="有机分子三维模型，拖拽旋转，滚轮缩放"></canvas>
        <div class="org-hud">
          <div class="org-seg" role="group" aria-label="显示模式">
            <button type="button" data-mode="ball" class="on">球棍</button>
            <button type="button" data-mode="space">空间填充</button>
            <button type="button" data-mode="skeleton">骨架</button>
          </div>
          <label class="org-chk"><input type="checkbox" data-opt="group" checked> 官能团高亮</label>
          <label class="org-chk"><input type="checkbox" data-opt="rotate"> 自动旋转</label>
        </div>
        <div class="org-hud org-hud-bl" hidden>
          <button type="button" class="org-btn org-primary" data-act="play">开始反应</button>
          <button type="button" class="org-btn" data-act="reset">重置</button>
          <label class="org-slider">速度 <input type="range" data-opt="speed" min="0.2" max="3" step="0.1" value="1"></label>
        </div>
        <div class="org-stage-msg" aria-live="polite"></div>
        <div class="org-hint">拖拽旋转 · 滚轮缩放</div>
      </section>
      <aside class="org-right" aria-label="详情">
        <div class="org-detail"></div>
      </aside>
      <button type="button" class="org-panel-toggle left" data-panel-toggle="left"
              aria-label="收起分子库与反应列表" aria-pressed="false" title="收起左栏">‹</button>
      <button type="button" class="org-panel-toggle right" data-panel-toggle="right"
              aria-label="收起反应详情" aria-pressed="false" title="收起右栏">›</button>`;
    this.root.appendChild(el);
    this.el = el;
    const q = (s) => el.querySelector(s);
    this.refs = {
      canvas: q('canvas'),
      search: q('.org-search'),
      chips: q('.org-chips'),
      list: q('.org-list'),
      detail: q('.org-detail'),
      msg: q('.org-stage-msg'),
      segPane: q('[data-pane]').parentElement,
      segMode: q('[data-mode]').parentElement,
      play: q('[data-act="play"]'),
      reset: q('[data-act="reset"]'),
    };
  }

  _bind() {
    // 左右检查器收起 / 展开。收起后重新取景，分子会自动利用空出来的空间。
    this.el.querySelectorAll('[data-panel-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => this.togglePanel(btn.dataset.panelToggle));
    });
    this.refs.segPane.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-pane]');
      if (!b) return;
      if (b.dataset.pane === this.pane) return;
      this.setPane(b.dataset.pane);
      if (this.pane === 'mol') this.selectMolecule(this.lastMol);
      else this.selectReaction(this.lastRx || ORG_REACTIONS[0]);
    });
    this.refs.segMode.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-mode]');
      if (!b) return;
      this.setMode(b.dataset.mode);
    });
    this.refs.chips.addEventListener('change', () => {
      this.cls = this.refs.chips.value;
      this._renderList();
    });
    this.refs.search.addEventListener('input', () => {
      this.query = this.refs.search.value.trim().toLowerCase();
      this._renderList();
    });
    this.refs.list.addEventListener('click', (e) => {
      const item = e.target.closest('.org-item');
      if (item) this._activateItem(item);
    });
    this.refs.list.addEventListener('keydown', (e) => {
      const items = [...this.refs.list.querySelectorAll('.org-item')];
      const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = e.key === 'ArrowDown' ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1);
        items[n]?.focus();
      } else if ((e.key === 'Enter' || e.key === ' ') && i >= 0) {
        e.preventDefault();
        this._activateItem(items[i]);
      }
    });
    this.refs.play.addEventListener('click', () => this._onPlay());
    this.refs.reset.addEventListener('click', () => {
      this.stage.reset();
      this._setMsg('已重置');
    });
    this.el.querySelector('[data-opt="speed"]').addEventListener('input', (e) => {
      this.stage.setSpeed(+e.target.value);
    });
    const rotateBox = this.el.querySelector('[data-opt="rotate"]');
    rotateBox.addEventListener('change', (e) => {
      this.stage.autoRotate = e.target.checked;
    });
    // 拖拽会把自动旋转关掉，复选框要跟着取消勾选，否则勾选状态和实际不一致
    this.stage.onAutoRotate = (on) => { rotateBox.checked = on; };
    this.el.querySelector('[data-opt="group"]').addEventListener('change', (e) => {
      this.stage.setHighlight(e.target.checked, this.activeGroup ? new Set(this.activeGroup.atoms) : null);
    });
  }

  /* ------------------------------------------------------------ 分段 / 模式 */
  setPane(pane) {
    this.pane = pane;
    this.el.querySelectorAll('[data-pane]').forEach((b) => b.classList.toggle('on', b.dataset.pane === pane));
    this.refs.search.placeholder = pane === 'mol' ? '名称 / 分子式 / 官能团' : '方程式 / 反应类型';
    this.refs.search.value = '';
    this.query = '';
    this._renderChips();
    this._renderList();
  }

  setMode(m) {
    this.mode = m;
    this.el.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    this.stage.setMode(m);
  }

  /* ------------------------------------------------------------ 左侧列表 */
  _moleculeRows() {
    let rows = orgMoleculeList();
    if (this.cls !== '全部') rows = rows.filter((r) => r.cls === this.cls);
    if (this.query) {
      rows = rows.filter((r) => {
        const hay = [r.id, r.name, r.formula, r.cls, ...(r.groups || []).map((g) => g.name)].join(' ').toLowerCase();
        return hay.includes(this.query);
      });
    }
    return rows;
  }

  _reactionRows() {
    let rows = [...ORG_REACTIONS];
    if (this.query) {
      rows = rows.filter((r) => {
        const t = ORG_ALL_TYPES[r.type];
        const hay = [r.plain, r.eq, t?.name || ''].join(' ').toLowerCase();
        return hay.includes(this.query);
      });
    }
    return rows;
  }

  _renderChips() {
    const box = this.refs.chips;
    box.innerHTML = '';
    const cats = this.pane === 'mol'
      ? ['全部', ...ORG_CLASSES.filter((c) => orgMoleculeList().some((r) => r.cls === c))]
      : [];
    if (!cats.length) { box.hidden = true; return; }
    box.hidden = false;
    box.replaceChildren(...cats.map((name) => new Option(name === '全部' ? '全部分类' : name, name)));
    box.value = this.cls;
  }

  _renderList() {
    const box = this.refs.list;
    box.innerHTML = '';

    if (this.pane === 'mol') {
      const rows = this._moleculeRows();
      if (!rows.length) { box.innerHTML = '<div class="org-empty">没有匹配的分子</div>'; return; }
      for (const r of rows) {
        const item = document.createElement('div');
        item.className = 'org-item' + (r.id === this.selectedMol ? ' on' : '');
        item.setAttribute('role', 'option');
        item.setAttribute('tabindex', '0');
        item.dataset.id = r.id;
        item.dataset.kind = 'mol';
        const rep = isRepeatUnit(r.id);
        item.innerHTML = `
          <div class="org-it-t">${escapeHtml(r.name)}${rep ? '<span class="org-badge">重复单元</span>' : ''}</div>
          <div class="org-it-s">${escapeHtml(r.formula)} · ${escapeHtml(r.cls || '')}</div>`;
        box.appendChild(item);
      }
    } else {
      const rows = this._reactionRows();
      if (!rows.length) {
        // 被分子筛选卡住时要说清原因，并给一个一键看全部的出口
        box.innerHTML = '<div class="org-empty">没有匹配的反应</div>';
        return;
      }
      for (const r of rows) {
        const t = ORG_ALL_TYPES[r.type];
        const item = document.createElement('div');
        item.className = 'org-item' + (r.id === this.selectedRx?.id ? ' on' : '');
        item.setAttribute('role', 'option');
        item.setAttribute('tabindex', '0');
        item.dataset.id = r.id;
        item.dataset.kind = 'rx';
        item.innerHTML = `
          <div class="org-it-t">${escapeHtml(r.plain)}</div>
          <div class="org-it-s" style="color:${t?.color || 'inherit'}">${escapeHtml(t?.name || r.type)}</div>`;
        box.appendChild(item);
      }
    }
  }

  _activateItem(item) {
    if (item.dataset.kind === 'mol') this.selectMolecule(item.dataset.id);
    else {
      const rx = ORG_REACTIONS.find((x) => x.id === item.dataset.id);
      if (rx) this.selectReaction(rx);
    }
  }

  /* ------------------------------------------------------------ 选中分子 */
  selectMolecule(id, opts = {}) {
    const geom = orgGeomOf(id);
    const meta = ORG_MOLECULE_META[id];
    if (!geom || !meta) return;
    if (this.pane !== 'mol') {
      this.pane = 'mol';
      this.el.querySelectorAll('[data-pane]').forEach((b) => b.classList.toggle('on', b.dataset.pane === 'mol'));
      this._renderChips();
    }
    this.selectedMol = id;
    this.selectedRx = null;
    this.lastMol = id;
    this.refs.play.parentElement.hidden = true;
    this.activeGroup = null;
    this.stage.setHighlight(this.el.querySelector('[data-opt="group"]').checked, null);
    this.stage.showMolecule(geom, meta);
    this._renderMolDetail(meta, geom);
    this._renderList();
    if (opts.pushHash !== false) this._syncHash('mol', id);
    this._setMsg('');   // 分子名称已在右侧详情中作为大标题展示，舞台不再重复胶囊
    this.refs.list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  _renderMolDetail(meta, geom) {
    const box = this.refs.detail;
    const rep = isRepeatUnit(this.selectedMol);
    const groups = meta.groups || [];

    // 键长表（去重）
    const seen = new Set();
    const rows = [];
    for (const [ia, ib, order] of geom.bonds) {
      const A = geom.atoms[ia], B = geom.atoms[ib];
      const key = [A[0], B[0], order].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const model = Math.hypot(A[1] - B[1], A[2] - B[2], A[3] - B[3]) * 100;
      const ref = orgBondLength(A[0], B[0], order, meta.lit);
      const dev = ref != null ? model - ref : null;
      rows.push({ A: A[0], B: B[0], order, model, ref, dev });
    }

    const groupsHtml = groups.length
      ? `<div class="org-label">官能团（点击高亮对应原子）</div>
        <div class="org-groups">${groups.map((g, i) =>
          `<button type="button" class="org-group${this.activeGroup?.idx === i ? ' on' : ''}" data-g="${i}">${escapeHtml(g.name)}</button>`
        ).join('')}</div>`
      : '';

    const bondHtml = rows.length ? `
      <table class="org-bondtable">
        <thead><tr><th>键</th><th>类型</th><th class="num">模型 pm</th><th class="num">文献 pm</th><th class="num">偏差</th></tr></thead>
        <tbody>${rows.map((r) => `
          <tr>
            <td>${r.A}${ORDER_MARK[r.order]}${r.B}</td>
            <td><em>${BOND_ORDER_TEXT[r.order] || ''}</em></td>
            <td class="num">${r.model.toFixed(0)}</td>
            <td class="num">${r.ref != null ? r.ref : '<span class="dim">—</span>'}</td>
            <td class="num">${r.dev != null ? (r.dev >= 0 ? '+' : '') + r.dev.toFixed(0) + ' pm' : '<span class="dim">—</span>'}</td>
          </tr>`).join('')}</tbody>
      </table>` : '<div class="org-empty">无键数据</div>';

    box.innerHTML = `
      <div class="org-panel">
        <div class="org-head">
          <div class="org-name">${escapeHtml(meta.name)}${rep ? '<span class="org-badge">重复单元</span>' : ''}</div>
          <div class="org-formula">${escapeHtml(meta.formula || '')}</div>
        </div>
        ${rep ? '<div class="org-note" style="margin-top:8px">重复单元 · 链向两端延伸（真实分子量远大于此）</div>' : ''}
        <dl class="org-kv">
          ${meta.mw != null ? `<div><dt>相对分子质量</dt><dd>${meta.mw}</dd></div>` : ''}
          ${meta.cls ? `<div><dt>分类</dt><dd>${escapeHtml(meta.cls)}</dd></div>` : ''}
          ${meta.state ? `<div><dt>物态</dt><dd>${STATE_ZH[meta.state] || escapeHtml(meta.state)}</dd></div>` : ''}
          ${meta.polarity ? `<div><dt>极性</dt><dd>${escapeHtml(meta.polarity)}</dd></div>` : ''}
          ${meta.hyb ? `<div><dt>杂化</dt><dd>${escapeHtml(meta.hyb)}</dd></div>` : ''}
        </dl>
        ${groupsHtml}
      </div>
      <div class="org-panel">
        <div class="org-label">键长（模型 vs 文献）</div>
        ${bondHtml}
      </div>
      ${meta.src ? `<div class="org-src"><b>教材出处：</b>${escapeHtml(meta.src)}</div>` : ''}
      ${meta.note ? `<div class="org-note"><b>教学说明：</b>${escapeHtml(meta.note)}</div>` : ''}`;

    box.querySelectorAll('.org-group').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = +btn.dataset.g;
        const g = groups[i];
        if (this.activeGroup?.idx === i) {
          this.activeGroup = null;
          this.stage.setHighlight(true, null);
        } else {
          this.activeGroup = { idx: i, atoms: g.atoms };
          this.stage.setHighlight(this.el.querySelector('[data-opt="group"]').checked, new Set(g.atoms));
        }
        this._renderMolDetail(meta, geom);
      });
    });
  }

  /* ------------------------------------------------------------ 面板收放 */
  togglePanel(side, force) {
    if (side !== 'left' && side !== 'right') return;
    const collapsed = typeof force === 'boolean' ? force : !this._panels[side];
    this._panels[side] = collapsed;
    this.el.classList.toggle(`panels-${side}-collapsed`, collapsed);
    this.el.classList.toggle(
      'panels-both-collapsed',
      this._panels.left && this._panels.right
    );
    const btn = this.el.querySelector(`[data-panel-toggle="${side}"]`);
    if (btn) {
      btn.setAttribute('aria-pressed', String(collapsed));
      btn.setAttribute('aria-label', collapsed
        ? `展开${side === 'left' ? '分子库与反应列表' : '反应详情'}`
        : `收起${side === 'left' ? '分子库与反应列表' : '反应详情'}`);
      btn.title = collapsed ? '展开面板' : '收起面板';
      btn.textContent = side === 'left'
        ? (collapsed ? '›' : '‹')
        : (collapsed ? '‹' : '›');
    }
    // 等滑出动画结束再精确重算一次；立即先算一次让分子同时放大。
    this.stage._fit?.();
    clearTimeout(this._panelFitTimer);
    this._panelFitTimer = setTimeout(() => this.stage._fit?.(), 300);
  }

  /* ------------------------------------------------------------ 选中反应 */
  selectReaction(rx, opts = {}) {
    if (typeof rx === 'string') rx = ORG_REACTIONS.find((x) => x.id === rx);
    if (!rx) return;
    if (this.pane !== 'rx') {
      this.pane = 'rx';
      this.el.querySelectorAll('[data-pane]').forEach((b) => b.classList.toggle('on', b.dataset.pane === 'rx'));
      this._renderChips();
    }
    this.selectedRx = rx;
    this.lastRx = rx;
    this.refs.play.parentElement.hidden = false;
    this.selectedMol = null;
    this.activeGroup = null;
    this.mech = mechanismOf(rx);
    this.stage.showReaction(rx, this.mech);

    this._setupCond(rx);
    this._renderRxDetail(rx, this.mech);
    this._renderList();
    if (opts.pushHash !== false) this._syncHash('rx', rx.id);
    this._setMsg(this.mech.ok ? STAGE_TXT.idle : (this.mech.reason || '无法推导机理'));
    this._lastStage = '';
  }

  _renderRxDetail(rx, mech) {
    const box = this.refs.detail;
    const t = ORG_ALL_TYPES[rx.type];
    const [lo, hi] = (rx.cond && rx.cond.temp) || [25, 25];

    // 断键 / 成键 / 键级变化清单
    const evRows = [];
    const evLabel = (flat, b) => {
      const A = flat.atoms[b.a], B = flat.atoms[b.b];
      const inst = flat.inst[b.mol];
      const s = inst && ORG_ALL_SUBSTANCES[inst.id];
      const mol = s ? s.formula : (inst ? inst.id : `#${b.mol}`);
      const la = A ? `${A.sym}${A.idx + 1}` : `#${b.a}`;
      const lb = B ? `${B.sym}${B.idx + 1}` : `#${b.b}`;
      return `${mol} 的 ${la}—${lb}`;
    };
    for (const b of mech.broken) evRows.push({ cls: 'broken', tag: '断键', text: evLabel(mech.R, b) });
    for (const b of mech.formed) evRows.push({ cls: 'formed', tag: '成键', text: evLabel(mech.P, b) });
    for (const b of mech.changed) {
      evRows.push({ cls: 'changed', tag: '键级变化', text: `${evLabel(mech.R, b)}（${b.order} → ${b.to}）` });
    }

    const steps = (rx.micro || []).map((s, i) => `<div class="org-step" data-i="${i}"><i>${i + 1}</i><span>${escapeHtml(s)}</span></div>`).join('');

    box.innerHTML = `
      <div class="org-panel">
        <div class="org-eq">${rx.eq}</div>
        <div class="org-type" style="color:${t?.color || 'inherit'}">${escapeHtml(t?.name || rx.type)}${rx.polymer ? ' · 产物为聚合物重复单元' : ''}</div>
        <dl class="org-kv">
          <div><dt>温度区间</dt><dd>${lo}–${hi} ℃</dd></div>
          <div><dt>催化剂</dt><dd>${rx.cond?.cat ? escapeHtml(rx.cond.cat) : '无'}</dd></div>
          <div><dt>介质</dt><dd>${escapeHtml(rx.cond?.medium || '—')}</dd></div>
          <div><dt>反应条件</dt><dd>${escapeHtml(rx.cond?.need || '—')}</dd></div>
        </dl>
        ${rx.phen ? `<div class="org-note"><b>现象：</b>${escapeHtml(rx.phen)}</div>` : ''}
        ${rx.mechNote ? `<div class="org-note" style="margin-top:6px"><b>机理要点：</b>${escapeHtml(rx.mechNote)}</div>` : ''}
        ${mech.ok ? `<div class="org-it-s" style="margin-top:6px">${escapeHtml(mechSummary(mech))}</div>` : `<div class="org-note" style="color:var(--org-danger)">${escapeHtml(mech.reason || '机理推导失败')}</div>`}
      </div>
      <div class="org-panel">
        <div class="org-label">微观过程（随动画逐步高亮）</div>
        <div class="org-steps">${steps || '<div class="org-empty">无分步说明</div>'}</div>
      </div>
      ${evRows.length ? `<div class="org-panel">
        <div class="org-label">断键 / 成键 / 键级变化</div>
        <ul class="org-events">${evRows.map((e) => `<li class="${e.cls}"><span class="tag">${e.tag}</span>${escapeHtml(e.text)}</li>`).join('')}</ul>
      </div>` : ''}
      <div class="org-panel">
        <div class="org-label">反应条件</div>
        <div class="org-cond" id="org-cond"></div>
        <div class="org-verdict" id="org-verdict" hidden></div>
      </div>
      ${rx.src ? `<div class="org-src"><b>教材出处：</b>${escapeHtml(rx.src)}</div>` : ''}
      ${rx.note ? `<div class="org-note"><b>备注：</b>${escapeHtml(rx.note)}</div>` : ''}`;

    this._renderCondPanel(rx);
    this._checkCond();
  }

  /* ------------------------------------------------------------ 条件面板 */
  _renderCondPanel(rx) {
    const box = this.el.querySelector('#org-cond');
    if (!box) return;
    const [lo, hi] = (rx.cond && rx.cond.temp) || [25, 25];
    const min = Math.min(-20, Math.floor(lo / 50) * 50);
    const max = Math.max(1200, Math.ceil(hi / 100) * 100);
    const step = max - min > 2000 ? 10 : 5;
    const bandL = Math.max(0, ((lo - min) / (max - min)) * 100);
    const bandR = Math.min(100, ((hi - min) / (max - min)) * 100);

    const stateRows = rx.react.map((id) => {
      const s = ORG_ALL_SUBSTANCES[id];
      const need = (rx.state || {})[id];
      return `
        <label class="org-cond-row">
          <span>${s ? s.formula : id} <span class="dim org-it-s">${s ? s.name : ''}</span></span>
          <select data-sub="${id}">
            ${Object.entries(STATE_ZH).map(([v, z]) => `<option value="${v}"${this.cond.states[id] === v ? ' selected' : ''}>${z}</option>`).join('')}
          </select>
        </label>`;
    }).join('');

    box.innerHTML = `
      <div>
        <div class="org-cond-row"><span>温度</span><span class="org-it-s" id="org-tempv">${this.cond.temp} ℃</span></div>
        <span class="org-temp-wrap">
          <span class="org-temp-band" style="left:${bandL}%;width:${Math.max(1.5, bandR - bandL)}%"></span>
          <input type="range" id="org-temp" min="${min}" max="${max}" step="${step}" value="${this.cond.temp}" aria-label="温度">
        </span>
        <span class="org-temp-scale"><span>${min} ℃</span><span>所需 ${lo}–${hi} ℃</span><span>${max} ℃</span></span>
      </div>
      <label class="org-cond-row">
        <span>催化剂</span>
        <select id="org-cat">
          <option value="">无</option>
          <option value="yes"${this.cond.cat ? ' selected' : ''}>加入${rx.cond?.cat ? '（' + escapeHtml(rx.cond.cat) + '）' : ''}</option>
        </select>
      </label>
      <div>${stateRows}</div>
      <button type="button" class="org-btn" id="org-auto">按反应要求配好条件</button>`;

    const temp = box.querySelector('#org-temp');
    const tempv = box.querySelector('#org-tempv');
    temp.addEventListener('input', () => {
      this.cond.temp = +temp.value;
      tempv.textContent = this.cond.temp + ' ℃';
      this._checkCond();
    });
    box.querySelector('#org-cat').addEventListener('change', (e) => {
      this.cond.cat = e.target.value === 'yes';
      this._checkCond();
    });
    box.querySelectorAll('select[data-sub]').forEach((sel) => {
      sel.addEventListener('change', () => {
        this.cond.states[sel.dataset.sub] = sel.value;
        this._checkCond();
      });
    });
    box.querySelector('#org-auto').addEventListener('click', () => this._applyRequiredCond(rx));
  }

  _setupCond(rx) {
    this.cond.temp = 25;
    this.cond.cat = false;
    this.cond.states = {};
    for (const id of rx.react) {
      this.cond.states[id] = (ORG_ALL_SUBSTANCES[id] && ORG_ALL_SUBSTANCES[id].state) || 'solid';
    }
  }

  _checkCond() {
    const rx = this.selectedRx;
    if (!rx) return;
    const c = rx.cond || {};
    const [lo, hi] = c.temp || [25, 25];
    const tOk = this.cond.temp >= lo && this.cond.temp <= hi;
    const catOk = !c.cat || this.cond.cat;

    const badStates = [];
    const needStates = rx.state || {};
    for (const id of rx.react) {
      const need = needStates[id];
      if (need && this.cond.states[id] && this.cond.states[id] !== need) {
        const s = ORG_ALL_SUBSTANCES[id];
        badStates.push(`${s ? s.formula : id} 需为${STATE_ZH[need]}（当前${STATE_ZH[this.cond.states[id]]}）`);
      }
    }
    const stOk = badStates.length === 0;
    this.condOk = tOk && catOk && stOk;

    const v = this.el.querySelector('#org-verdict');
    if (!v) return;
    const item = (ok, label, detail) =>
      `<li class="${ok ? 'ok' : 'no'}"><i>${ok ? '✓' : '✗'}</i><span>${label}</span><em>${detail}</em></li>`;
    const list = [
      item(tOk, '温度', `${this.cond.temp} ℃（需 ${lo}–${hi} ℃）`),
      ...(c.cat ? [item(catOk, '催化剂', this.cond.cat ? `已加入 ${c.cat}` : `需加入 ${c.cat}`)] : []),
      ...rx.react.filter((id) => needStates[id]).map((id) => {
        const need = needStates[id];
        const cur = this.cond.states[id];
        const s = ORG_ALL_SUBSTANCES[id];
        return item(!cur || cur === need, `${s ? s.formula : id} 物态`, `${STATE_ZH[cur] || '—'}（需 ${STATE_ZH[need]}）`);
      }),
    ];
    v.hidden = false;
    v.className = 'org-verdict ' + (this.condOk ? 'ok' : 'no');
    v.innerHTML = `<b>${this.condOk ? '条件满足，可以反应。' : '条件不足，反应不能进行。'}</b>
      <ul>${list.join('')}</ul>
      <p class="org-it-s" style="margin-top:6px">需要的条件：${escapeHtml(c.need || '—')}</p>`;

    this.refs.play.classList.toggle('blocked', !this.condOk);
    this.refs.play.setAttribute('aria-disabled', String(!this.condOk));
    this.refs.play.title = this.condOk ? '开始反应' : '条件不足，先调整温度、催化剂或物态';
  }

  _applyRequiredCond(rx) {
    const c = rx.cond || {};
    const [lo, hi] = c.temp || [25, 25];
    const temp = this.el.querySelector('#org-temp');
    const min = temp ? +temp.min : -20, max = temp ? +temp.max : 1200;
    const step = temp ? +temp.step || 5 : 5;
    const midpoint = (lo + Math.min(hi, max)) / 2;
    this.cond.temp = Math.max(min, Math.min(max, min + Math.round((midpoint - min) / step) * step));
    if (temp) temp.value = this.cond.temp;
    const tempv = this.el.querySelector('#org-tempv');
    if (tempv) tempv.textContent = this.cond.temp + ' ℃';
    this.cond.cat = !!c.cat;
    const cat = this.el.querySelector('#org-cat');
    if (cat) cat.value = c.cat ? 'yes' : '';
    this.cond.states = { ...(rx.state || {}) };
    for (const id of rx.react) {
      if (!this.cond.states[id]) this.cond.states[id] = (ORG_ALL_SUBSTANCES[id] && ORG_ALL_SUBSTANCES[id].state) || 'solid';
    }
    this._renderCondPanel(rx);
    this._checkCond();
    this._setMsg('已按反应要求配好条件，可以开始反应', true);
  }

  _onPlay() {
    if (this.stage.playing) { this.stage.pause(); return; }
    if (!this.selectedRx) { this._setMsg('请先在左侧选择一个反应'); return; }
    if (!this.mech?.ok) { this._setMsg('该反应无法推导机理，不能播放'); return; }
    if (!this.condOk) { this._flashHint(); return; }
    if (this.stage.t >= 1) this.stage.reset();
    this.stage.play();
  }

  _flashHint() {
    const rx = this.selectedRx;
    const c = rx.cond || {};
    const [lo, hi] = c.temp || [25, 25];
    const lack = [];
    if (this.cond.temp < lo || this.cond.temp > hi) lack.push(`温度调到 ${lo}–${hi} ℃`);
    if (c.cat && !this.cond.cat) lack.push(`加入催化剂（${c.cat}）`);
    for (const id of rx.react) {
      const need = (rx.state || {})[id];
      if (need && this.cond.states[id] !== need) {
        const s = ORG_ALL_SUBSTANCES[id];
        lack.push(`${s ? s.formula : id} 改为${STATE_ZH[need]}`);
      }
    }
    this._setMsg(lack.length ? `还不能反应：${lack.join('，')}` : '条件不足，先调整温度或催化剂', true);
  }

  /* ------------------------------------------------------------ hash 联动 */
  _syncHash(kind, id) {
    try { history.replaceState(null, '', `#${kind}=${id}`); } catch { /* file:// 下失败忽略 */ }
  }

  openFromHash(hashStr) {
    const mol = /[#&]mol=([A-Za-z0-9_-]+)/.exec(hashStr || '');
    if (mol) {
      const geom = orgGeomOf(mol[1]);
      if (geom && ORG_MOLECULE_META[mol[1]]) {
        this.setPane('mol');
        this.selectMolecule(mol[1]);
        return true;
      }
    }
    const rx = /[#&]rx=([A-Za-z0-9_-]+)/.exec(hashStr || '');
    if (rx) {
      const r = ORG_REACTIONS.find((x) => x.id === rx[1]);
      if (r) {
        this.setPane('rx');
        this.selectReaction(r);
        return true;
      }
    }
    return false;
  }

  /* ------------------------------------------------------------ 每帧 */
  render(dt) {
    this.stage.render(dt);
    const playLabel = this.stage.playing ? '暂停反应' : this.stage.t >= 1 ? '重播反应' :
      this.stage.t > 0 ? '继续反应' : '开始反应';
    if (this.refs.play.textContent !== playLabel) this.refs.play.textContent = playLabel;
    const transient = performance.now() < (this._transientUntil || 0);
    if (!transient && this.selectedRx && this.mech?.ok) {
      const st = this.stage.stageOf(this.stage.t);
      if (st !== this._lastStage) {
        this._lastStage = st;
        this._setMsg(STAGE_TXT[st] || '');
        this._highlightMicro(st);
      }
    }
  }

  _highlightMicro(stage) {
    const steps = this.el.querySelectorAll('.org-step');
    if (!steps.length) return;
    const idx = STAGE_ORDER.indexOf(stage);
    const n = steps.length;
    // approach→第 1 步，break→第 2 步，form→第 3 步，product→最后一步
    const target = idx < 0 ? 0 : Math.min(n - 1, idx >= n ? n - 1 : idx);
    steps.forEach((el, i) => {
      el.classList.toggle('on', i === target);
      el.style.opacity = i <= target ? '1' : '0.45';
    });
  }

  _setMsg(txt, transient = false) {
    this.refs.msg.textContent = txt || '';
    if (transient) this._transientUntil = performance.now() + 2600;
  }

  _renderEmptyDetail() {
    this.refs.detail.innerHTML = '<div class="org-empty">暂无数据</div>';
  }

  destroy() {
    this.stage.dispose();
    this.el.remove();
  }
}

/* ================================================================ 工具 */
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/* ================================================================ 挂载与全局接口 */
let active = null;

/**
 * 在 root 内构建全部 DOM。
 * @returns {{ destroy: () => void, view: OrganicView }}
 */
export function mountOrganic(root, opts = {}) {
  if (!root) throw new Error('mountOrganic: root 容器为空');
  injectStyle();
  const view = new OrganicView(root, opts);
  const destroy = () => {
    view.destroy();
    if (active?.view === view) active = null;
    if (window.__organicView === view) window.__organicView = null;
  };
  active = { view, destroy };
  window.__organicView = view;
  return { destroy, view };
}

/** 幂等初始化：找 #organic-root 容器，找不到就 warn 并什么都不做 */
function initOrganic() {
  if (active) return;
  const root = document.getElementById('organic-root');
  if (!root) {
    console.warn('[organicView] 未找到 #organic-root 容器，有机模式不挂载');
    return;
  }
  mountOrganic(root);
}

/** 每帧渲染（未挂载时空操作） */
function renderOrganic(dt) {
  if (active) active.view.render(dt);
}

/** 支持 #mol=<分子id> 与 #rx=<反应id>，返回是否命中 */
function openFromHash(hashStr) {
  if (!active) return false;
  return active.view.openFromHash(hashStr);
}

/* ------------------------------------------------------------ 正式 API 门面 */
function organicState() {
  const view = active?.view;
  if (!view) return null;
  const rx = view.selectedRx;
  const stage = view.stage;
  const condition = rx ? {
    temperatureC: view.cond.temp,
    catalyst: !!view.cond.cat,
    reactantStates: { ...view.cond.states },
    satisfied: !!view.condOk,
    requiredTemperatureRangeC: rx.cond?.temp || null,
    requiredCatalyst: rx.cond?.cat || null,
    requiredStates: { ...(rx.state || {}) },
  } : null;
  return {
    pane: view.pane,
    mode: view.mode,
    selectedMolecule: view.selectedMol,
    selectedRoute: rx?.id || null,
    progress: stage?.t || 0,
    playing: !!stage?.playing,
    stage: stage?.stageOf ? stage.stageOf(stage.t || 0) : 'idle',
    speed: stage?.speed ?? 1,
    autoRotate: !!stage?.autoRotate,
    condition,
    mechanism: view.mech ? {
      ok: !!view.mech.ok,
      reason: view.mech.reason || null,
      broken: view.mech.broken?.length || 0,
      formed: view.mech.formed?.length || 0,
      changed: view.mech.changed?.length || 0,
      // mechanismOf 的完整结果在 stage 切换后可能被视图释放；详细事件由
      // adapter 在选择路线时另行缓存，这里只报告安全的标量摘要。
    } : { ok: false, reason: 'NO_ROUTE_SELECTED', broken: 0, formed: 0, changed: 0 },
  };
}

function selectOrganicMolecule(id) {
  const view = active?.view;
  if (!view) throw new Error('有机视图尚未挂载');
  view.selectMolecule(id, { pushHash: false });
  return organicState();
}

function selectOrganicRoute(id) {
  const view = active?.view;
  if (!view) throw new Error('有机视图尚未挂载');
  const route = ORG_REACTIONS.find((item) => item.id === id);
  if (!route) {
    const error = new Error(`未收录有机反应路线：${id}`);
    error.code = 'UNSUPPORTED_REACTION_ROUTE';
    throw error;
  }
  if (view.selectedRx?.id !== id) view.selectReaction(route, { pushHash: false });
  return organicState();
}

function setOrganicConditions(next = {}) {
  const view = active?.view;
  if (!view?.selectedRx) throw new Error('请先选择反应路线');
  if (next.temperatureC !== undefined) view.cond.temp = next.temperatureC;
  if (next.catalyst !== undefined) view.cond.cat = !!next.catalyst;
  if (next.reactantStates !== undefined) {
    for (const id of view.selectedRx.react) {
      if (next.reactantStates[id]) view.cond.states[id] = next.reactantStates[id];
    }
  }
  // 复用原面板渲染，确保滑块、催化剂和物态选择器与状态一致。
  view._renderCondPanel(view.selectedRx);
  const temp = view.el.querySelector('#org-temp');
  if (temp) temp.value = String(view.cond.temp);
  view._checkCond();
  return organicState();
}

function organicControl(command, value) {
  const view = active?.view;
  if (!view) throw new Error('有机视图尚未挂载');
  if (command === 'reset') {
    view.stage.reset();
    view._setMsg('已重置');
  } else if (command === 'pause') {
    view.stage.pause();
  } else if (command === 'play') {
    if (!view.selectedRx) {
      const error = new Error('尚未选择反应路线');
      error.code = 'NO_ROUTE_SELECTED';
      throw error;
    }
    if (!view.condOk) {
      const error = new Error('当前温度、催化剂或物态不满足该路线条件');
      error.code = 'REACTION_CONDITIONS_NOT_SATISFIED';
      error.details = organicState().condition;
      throw error;
    }
    if (!view.mech?.ok) {
      const error = new Error('该路线无法推导完整机理，不能播放');
      error.code = 'MECHANISM_UNAVAILABLE';
      throw error;
    }
    if (view.stage.t >= 1) view.stage.reset();
    view.stage.play();
  } else if (command === 'step') {
    if (!view.selectedRx || !view.mech?.ok) {
      const error = new Error('当前路线没有可播放机理');
      error.code = 'MECHANISM_UNAVAILABLE';
      throw error;
    }
    if (!view.condOk) {
      const error = new Error('条件不足，不能推进机理');
      error.code = 'REACTION_CONDITIONS_NOT_SATISFIED';
      throw error;
    }
    const thresholds = [0.02, 0.3, 0.55, 0.85, 1];
    const next = thresholds.find((candidate) => candidate > (view.stage.t || 0) + 1e-4) ?? 0;
    view.stage.pause();
    view.stage.t = next;
    view.stage._apply(next);
    const stage = view.stage.stageOf(next);
    view._lastStage = stage;
    view._highlightMicro(stage);
  } else if (command === 'required') {
    if (!view.selectedRx) throw new Error('尚未选择反应路线');
    view._applyRequiredCond(view.selectedRx);
  } else if (command === 'mode') {
    view.setMode(value);
  } else if (command === 'speed') {
    view.stage.setSpeed(value);
    const input = view.el.querySelector('[data-opt="speed"]');
    if (input) input.value = String(value);
  } else if (command === 'autoRotate') {
    view.stage.autoRotate = !!value;
    const input = view.el.querySelector('[data-opt="rotate"]');
    if (input) input.checked = !!value;
  }
  return organicState();
}

window.__organicModel = {
  getState: organicState,
  selectMolecule: selectOrganicMolecule,
  selectRoute: selectOrganicRoute,
  setConditions: setOrganicConditions,
  control: organicControl,
  mechanism: () => active?.view?.mech || null,
  route: () => active?.view?.selectedRx || null,
};

window.__organicInit = initOrganic;
window.__organicRender = renderOrganic;
window.__organicOpenFromHash = openFromHash;
window.__organicView = null;

// hashchange：外壳未接管时自行响应（replaceState 不会触发 hashchange）
window.addEventListener('hashchange', () => {
  if (active) active.view.openFromHash(location.hash);
});
