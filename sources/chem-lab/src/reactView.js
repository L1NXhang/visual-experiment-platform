/**
 * reactView.js — 反应微观过程演示
 *
 * 把反应拆成阶段动画：
 *   1. approach  反应物原子/分子靠近
 *   2. break     旧键断裂（电子云分开）
 *   3. form      新键形成（轨道重叠，电子云重新分布）
 *   4. product   产物分子稳定
 *
 * 原子用「原子核 + 价电子云」渲染：电子云是真实的波函数采样点云，
 * 成键时两个原子的点云互相重叠（用 LCAO 思想：概率密度叠加）。
 */
import * as THREE from 'three';
import { zeffFromConfig, sampleOrbital, fillOrder } from './orbital.js';
import { BY_SYM } from './elements.js';
import { SUBSTANCES, elementsOf } from './reactions.js';
import { MOLECULES } from './molecules.js';
import { COVALENT_R, BALL_SCALE, VDW_R, cpkOf } from './chemdata.js';
import {
  makeStudioTexture, syncStudioBackground, installColorPipeline,
  installStudioLights, makeAtomMaterial, makeBondMaterial,
} from './studio.js';
import { productPhases } from './phase.js';
import { MoleculeDragController } from './moleculeDrag.js';
import { MACRO_RECIPES, MacroFx } from './macroFx.js';

/** 原子显示半径（Å）——按共价半径 */
const ATOM_R = Object.fromEntries(
  Object.entries(COVALENT_R).map(([k, v]) => [k, v / 100])
);

const PHASE_POS = new THREE.Color('#E24B4A');
const PHASE_NEG = new THREE.Color('#378ADD');
const H_CLOUD = new THREE.Color('#9aa3ad');

/** 元素配色（CPK） */
function cpk(sym) {
  return cpkOf(sym);
}

/** 物质 id → 分子几何 */
export function geomOf(subId) {
  if (MOLECULES[subId]) return MOLECULES[subId];
  const s = SUBSTANCES[subId];
  if (s) {
    // 单质：单原子
    const m = s.formula.match(/^([A-Z][a-z]?)$/);
    if (m) return monoAtom(m[1]);
  }
  // 兜底：按元素符号当单原子
  const m2 = String(subId).match(/^([A-Z][a-z]?)$/);
  if (m2) return monoAtom(m2[1]);
  return null;
}

/** 单原子（金属单质、非金属单质原子） */
function monoAtom(sym) {
  return { atoms: [[sym, 0, 0, 0]], bonds: [] };
}

/* ------------------------------------------------------------ 视图 */
export class ReactView {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x0d1014, 1);
    installColorPipeline(this.renderer);

    this.scene = new THREE.Scene();
    this.scene.background = makeStudioTexture();   // 冷色摄影棚；_resize() 按视口比例重画
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 600);
    this.root = new THREE.Group();
    this.scene.add(this.root);

    // 球棍模式需要真实光照才有立体感
    this._setupLights();

    this.reaction = null;
    this.t = 0;            // 0..1 进度
    this.playing = false;
    this.speed = 1;
    this.stage = 'idle';
    this._thermK = 0;   // 热运动强度系数：只有播放时才 > 0
    this.mode = 'cloud';   // 'cloud' 电子云 | 'ball' 球棍 | 'space' 空间填充
    this._userZoom = false;

    this.az = 0.5; this.pol = 1.2; this.dist = 14;
    this.target = new THREE.Vector3(0, 0, 0);
    // 默认不自动旋转：用户不碰它的时候画面必须完全静止（要转就勾「自动旋转」）
    this.autoRotate = false;
    this.onAutoRotate = null;
    this._drag = null;
    this._tip = canvas.parentElement?.querySelector('#molecule-tip');
    this._ray = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._pointer = null;
    this._cloudMat = null;

    this._bind();
    this._bindMoleculeDrag();
    this._resize();
    window.addEventListener('resize', () => this._resize());
  }

  /** 灯光：摄影棚三点布光 + 环境反射，让球棍有高光和暗部 */
  _setupLights() {
    installStudioLights(this.scene, this.renderer);
    // 高温辉光：温度高时逐渐点亮，偏橙红
    const glow = new THREE.PointLight(0xff6a2a, 0, 60, 1.6);
    glow.position.set(0, 0, 0);
    this.scene.add(glow);
    this._glow = glow;
  }

  /** 切换显示模式 */
  setMode(m) {
    if (m === this.mode) return;
    this.mode = m;
    // 电子云用透视相机（38°）；球棍/空间填充用正交相机，
    // 正交投影没有近大远小，画出来就是标准教材里的分子模型图
    const w = this.canvas.clientWidth || 800, h = this.canvas.clientHeight || 600;
    const aspect = w / h;
    this.camera = m === 'cloud'
      ? new THREE.PerspectiveCamera(38, aspect, 0.1, 600)
      : new THREE.OrthographicCamera(-10 * aspect, 10 * aspect, 10, -10, 0.1, 600);
    this._resize();
    this._buildScene();
  }

  _bind() {
    const c = this.canvas;
    c.style.touchAction = 'none';
    c.style.cursor = 'grab';
    c.addEventListener('pointerdown', (e) => {
      this._pointer = null;
      this._hideTip();
      c.setPointerCapture(e.pointerId);
      this._drag = { x: e.clientX, y: e.clientY, az: this.az, pol: this.pol };
      c.style.cursor = 'grabbing';
      if (this.autoRotate) { this.autoRotate = false; this.onAutoRotate?.(false); }
    });
    c.addEventListener('pointermove', (e) => {
      if (!this._drag) {
        if (e.pointerType === 'mouse' || e.pointerType === 'pen') this._pointer = { x: e.clientX, y: e.clientY };
        return;
      }
      this.az = this._drag.az - (e.clientX - this._drag.x) * 0.008;
      this.pol = Math.max(0.1, Math.min(Math.PI - 0.1, this._drag.pol - (e.clientY - this._drag.y) * 0.008));
    });
    const end = () => { this._drag = null; c.style.cursor = 'grab'; };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('pointerleave', () => { this._pointer = null; this._hideTip(); });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this._userZoom = true;
      this.dist = Math.max(3, Math.min(200, this.dist * (e.deltaY > 0 ? 1.1 : 0.9)));
    }, { passive: false });
  }

  _hideTip() { if (this._tip) this._tip.hidden = true; }

  /**
   * 分子级拖拽：命中原子时，归到它当前所在的反应物/产物分子。
   * 每个分子有独立旋转状态（四元数），_apply() 里绕该分子当前质心应用。
   */
  _bindMoleculeDrag() {
    this._molStates = [];
    this._molDragging = false;
    this.molDrag = new MoleculeDragController({
      canvas: this.canvas,
      root: this.root,
      cameraGetter: () => this.camera,
      enabled: () => !this.playing && !(this.t > 0.02 && this.t < 0.99),
      resolveHit: (hit) => {
        let o = hit.object;
        while (o && o !== this.root) {
          const ao = o.userData?.atomOwner;
          if (ao) {
            const product = this.t >= 0.5;
            return product ? (ao._molP || ao._molR) : (ao._molR || ao._molP);
          }
          o = o.parent;
        }
        return null;
      },
      onActiveChange: (on) => { this._molDragging = on; if (on) this._hideTip(); },
    });
  }

  _molStateFor(m, side) {
    if (!m) return null;
    let st = this._molStates.find((x) => x.m === m && x.side === side);
    if (!st) {
      // 几何中心取包围盒中点，而不是原子坐标平均值：
      // 前者才是用户理解的「绕体积中心转」。
      let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (const a of m.g.atoms) {
        for (let k = 0; k < 3; k++) {
          mn[k] = Math.min(mn[k], a[k + 1]);
          mx[k] = Math.max(mx[k], a[k + 1]);
        }
      }
      const mid = mn.map((v, k) => (v + mx[k]) / 2);
      st = {
        m, side, atoms: [],
        center: new THREE.Vector3(m.cx + mid[0], m.cy + mid[1], m.cz + mid[2]),
        quat: new THREE.Quaternion(),
        rotX: 0, rotY: 0,
      };
      this._molStates.push(st);
    }
    return st;
  }

  _updateTip() {
    const tip = this._tip;
    const point = this._pointer;
    // 不给断键、成键中的原子团标上完整物质的名字。
    if (!tip || !point || this._drag || this.playing || (this.t > 0.02 && this.t < 0.99)) { this._hideTip(); return; }
    const product = this.t >= 0.99;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) { this._hideTip(); return; }
    const x = point.x - rect.left, y = point.y - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) { this._hideTip(); return; }
    this._ndc.set(x / rect.width * 2 - 1, 1 - y / rect.height * 2);
    this._ray.setFromCamera(this._ndc, this.camera);
    const hits = this._ray.intersectObjects(this.root.children, true);
    let id;
    for (const { object } of hits) {
      if (!object.isMesh || !object.visible || object.parent?.visible === false) continue;
      const ao = object.userData.atomOwner ?? object.parent?.userData.atomOwner;
      id = product ? ao?.p?.m?.id : ao?.r?.m?.id;
      if (id) break;
    }
    const detail = SUBSTANCES[id];
    if (!detail) { this._hideTip(); this.canvas.style.cursor = 'grab'; return; }
    // 同一个 HCl 在氢氯化合反应中是气态氯化氢，不是盐酸。
    const name = id === 'HCl' ? '氯化氢（HCl）' : detail.name + ' · ' + detail.formula;
    if (tip.textContent !== name) tip.textContent = name;
    tip.hidden = false;
    tip.style.left = Math.max(6, Math.min(x + 14, rect.width - tip.offsetWidth - 8)) + 'px';
    tip.style.top = (y + tip.offsetHeight + 22 > rect.height ? Math.max(6, y - tip.offsetHeight - 12) : y + 16) + 'px';
    this.canvas.style.cursor = 'help';
  }

  /** 左右玻璃面板对舞台的实际遮挡宽度；收起 / 窄屏时只留少量边距 */
  _panelInset(selector, fallback, cw) {
    if (cw < 1180) return 24;
    const el = document.querySelector(selector);
    if (!el || el.hidden || getComputedStyle(el).display === 'none') return 24;
    const r = el.getBoundingClientRect();
    if (!r.width) return 24;
    return Math.round(r.width + (r.left > cw / 2 ? cw - r.right : r.left) + 22);
  }

  /** 面板收放后重新取景，让分子利用空出来的舞台；不重建、不丢反应进度 */
  relayoutForPanels() {
    if (!this.reaction || !this.atomObjs?.length) return;
    this._fitView();
    this._apply(this.t);
  }

  _resize() {
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 600;
    this.renderer.setSize(w, h, false);
    syncStudioBackground(this.scene, w, h);
    const aspect = w / h;
    if (this.camera.isOrthographicCamera) {
      // 正交相机：dist 表示视窗半高（世界单位）
      const hh = this.dist || 6;
      this.camera.left = -hh * aspect;
      this.camera.right = hh * aspect;
      this.camera.top = hh;
      this.camera.bottom = -hh;
      this.camera.updateProjectionMatrix();
    } else {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    // 视口跨越宽/窄布局断点时重排（只在确有变化时重建，避免拖动窗口时抖动）
    const nowWide = w >= 760;
    if (this.reaction && this.wideLayout !== undefined && nowWide !== this.wideLayout) {
      this._buildScene();
    }
  }

  _clear() {
    this._connectors = [];
    this._shadows = [];
    if (this.macro) { this.macro.dispose(); this.macro = null; }
    while (this.root.children.length) {
      const o = this.root.children.pop();
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    }
  }

  /* ---------------------------------------------------- 方程式连接符 */
  _clearConnectors() {
    if (!this._connectors) { this._connectors = []; return; }
    for (const s of this._connectors) {
      this.root.remove(s);
      s.traverse?.((o) => {
        o.geometry?.dispose();
        if (o.material) {
          o.material.map?.dispose();
          o.material.dispose();
        }
      });
      if (s.isSprite) {
        s.material.map?.dispose();
        s.material.dispose();
      }
    }
    this._connectors.length = 0;
  }

  /**
   * 在世界坐标里放一个始终面向相机的符号（+ / →）。
   * 用 CanvasTexture 而不是 HTML 浮层：截图探针、全屏、缩放都不会错位。
   */
  _addConnector(text, x, y, z, worldH, opts = {}) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 128;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 256, 128);
    g.font = `${opts.weight || 500} ${opts.fontSize || 84}px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = opts.color || 'rgba(214, 234, 246, 0.62)';
    g.shadowColor = 'rgba(0, 0, 0, 0.55)';
    g.shadowBlur = 18;
    g.fillText(text, 128, 68);
    const tex = new THREE.CanvasTexture(c);
    if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex, transparent: true, depthWrite: false, depthTest: false,
      opacity: opts.opacity ?? 0.9,
    });
    const sp = new THREE.Sprite(mat);
    sp.center.set(0.5, 0.5);
    sp.scale.set(worldH * 2, worldH, 1);
    sp.position.set(x, y, z);
    sp.renderOrder = 20;
    this.root.add(sp);
    this._connectors.push(sp);
  }

  /** 中央反应箭头：横杆 + 箭头，冷色微光，不抢分子主体 */
  _addArrow(width = 1.55) {
    const group = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({
      color: 0xbcd8e8, transparent: true, opacity: 0.5, depthTest: false,
    });
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(width, 0.035, 0.035), mat);
    group.add(shaft);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.3, 18), mat);
    head.rotation.z = -Math.PI / 2;
    head.position.x = width / 2 + 0.12;
    group.add(head);
    group.position.set(0, 0, -1.15);
    group.renderOrder = 20;
    this.root.add(group);
    this._connectors.push(group);
  }

  /* ---------------------------------------------------- 实验台柔影 */
  _clearShadows() {
    if (!this._shadows) { this._shadows = []; return; }
    for (const m of this._shadows) {
      this.root.remove(m);
      m.geometry.dispose();
      m.material.map?.dispose();
      m.material.dispose();
    }
    this._shadows.length = 0;
  }

  _addShadow(x, z, r) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(4, 8, 12, 0.55)');
    grad.addColorStop(0.55, 'rgba(4, 8, 12, 0.22)');
    grad.addColorStop(1, 'rgba(4, 8, 12, 0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, opacity: 0.85,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(r * 2.4, r * 1.5), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, -1.45, z + 0.3);
    mesh.renderOrder = -1;
    this.root.add(mesh);
    this._shadows.push(mesh);
    return mesh;
  }

  /* ---------------------------------------------------------- 设置反应 */
  setReaction(rx) {
    this.reaction = rx;
    this.t = 0;
    this.playing = false;
    this.stage = 'idle';
    this._buildScene();
  }

  /** 场景由「反应物分子」和「产物分子」组成，原子按映射配对 */
  _buildScene() {
    this._clear();
    const rx = this.reaction;
    if (!rx) return;

    // 按化学计量系数展开：2H₂ + O₂ → 2H₂O 场景里要有 2 个 H₂ 和 2 个 H₂O，
    // 否则反应物/产物原子数不等，原子配对会错位、键会连到别的分子上
    const expand = (ids, coefs, phases) => {
      const out = [];
      for (const id of ids) {
        const g = geomOf(id);
        if (!g) continue;
        const k = Math.max(1, Math.round((coefs && coefs[id]) || 1));
        const ph = (phases && phases[id]) || 'solid';
        for (let i = 0; i < k; i++) out.push({ ...g, id, phase: ph });
      }
      return out;
    };
    // 物态：反应物用 r.state（库里明确要求），产物用 phase.js 推导
    const rPhase = {};
    for (const id of rx.react) rPhase[id] = (rx.state || {})[id] || 'solid';
    const pPhases = productPhases(rx, SUBSTANCES);
    const pPhase = {};
    for (const [id, v] of Object.entries(pPhases)) pPhase[id] = v.state;
    this.phases = { react: rPhase, prod: pPhase };
    this.phaseInfo = pPhases;

    const rGeoms = expand(rx.react, rx.coef && rx.coef.react, rPhase);
    const pGeoms = expand(rx.prod, rx.coef && rx.coef.prod, pPhase);
    if (!rGeoms.length || !pGeoms.length) { this.stage = 'unsupported'; return; }

    // 布局：把反应物 / 产物排成一条「化学方程式」横排。
    // 2026-12 视觉重做：原来分子沿 z 轴排布、x 只分两侧，全屏后相机会把
    // z 轴投影成屏幕纵向，两个分子上下相隔很远、产物还在画面外。
    // 现在宽屏沿 x 轴紧凑排列（z=0），相机初始 az=0，横排就是阅读顺序；
    // 窄屏退化为沿 z 轴排列，避免横向拥挤。
    const wide = (this.canvas.clientWidth || 800) >= 760;
    const ballR = this.mode === 'cloud' ? 0 : this.mode === 'space' ? 1.7 : 0.34;
    const gap = this.mode === 'cloud' ? 0.5 : this.mode === 'space' ? 0.9 : 0.28;
    const phaseGap = (ph) => (ph === 'gas' ? 0.22 : ph === 'liquid' || ph === 'aq' ? 0.16 : 0.12);
    const spanOf = (g) => {
      let r = 0;
      for (const a of g.atoms) r = Math.max(r, Math.hypot(a[1], a[2], a[3]));
      return r;
    };
    // 横排时只按分子在屏幕 x 方向的实际宽度分配位置（CO₂ 是沿 z 轴的直线，
    // 不能按 z 展布占一大块横向空间），这样分子可以更大、更紧凑。
    const xHalfOf = (g) => {
      let mn = Infinity, mx = -Infinity;
      for (const a of g.atoms) { mn = Math.min(mn, a[1]); mx = Math.max(mx, a[1]); }
      return Number.isFinite(mn) ? (mx - mn) / 2 : 0;
    };
    const side = (geoms, sign) => {
      const spans = geoms.map(spanOf);
      const sizes = geoms.map((g, i) => wide
        ? (xHalfOf(g) + ballR + 0.22) * 2 + gap + phaseGap(geoms[i].phase)
        : (spans[i] + (this.mode === 'space' ? 2.2 : 1.5)) * 2 + phaseGap(geoms[i].phase));
      const total = sizes.reduce((a, b) => a + b, 0);
      const inner = wide ? 1.35 : 2.1;   // 中间留给箭头 / 加号的空间
      if (wide) {
        // 反应物从箭头向左排，产物从箭头向右排
        let cursor = sign < 0 ? -inner - total : inner;
        return geoms.map((g, i) => {
          const cx = cursor + sizes[i] / 2;
          cursor += sizes[i];
          return { g, id: g.id, phase: g.phase, cx, cy: 0, cz: 0 };
        });
      }
      // 窄屏：沿用 z 轴纵深排列，x 方向分两侧
      let cursor = -total / 2;
      const half = Math.max(...spans) + gap * 0.6;
      return geoms.map((g, i) => {
        const cz = cursor + sizes[i] / 2;
        cursor += sizes[i];
        return { g, id: g.id, phase: g.phase, cx: sign * (half + 0.6), cy: 0, cz };
      });
    };
    const R = side(rGeoms, -1);
    const P = side(pGeoms, +1);
    this.wideLayout = wide;

    // 横排时在分子之间放「+」，中央放「→」，让 3D 舞台本身就是方程式。
    this._clearConnectors();
    if (wide) {
      for (const list of [R, P]) {
        for (let i = 1; i < list.length; i++) {
          const x = (list[i - 1].cx + list[i].cx) / 2;
          this._addConnector('+', x, 0, -1.15, 0.72, {
            color: 'rgba(198, 220, 234, 0.42)', fontSize: 72,
          });
        }
      }
      // 箭头：用细长的发光几何体而不是字符，保证任何字体下都一致
      this._addArrow(1.55);
    }

    // 每个分子的影子单独登记：反应物影子随旧分子淡出，产物影子随新分子淡入。
    // 不能按 R+P 全量各放一个，否则反应结束后反应物的影子还留在台上。
    this._clearShadows();
    this._shadowR = [];
    this._shadowP = [];
    if (wide && this.mode !== 'cloud') {
      for (const m of R) {
        const r = Math.max(0.9, spanOf(m.g) * 1.25 + 0.5);
        const shadow = this._addShadow(m.cx, m.cz, r);
        shadow._molLayout = m;
        this._shadowR.push(shadow);
      }
      for (const m of P) {
        const r = Math.max(0.9, spanOf(m.g) * 1.25 + 0.5);
        const shadow = this._addShadow(m.cx, m.cz, r);
        shadow._molLayout = m;
        this._shadowP.push(shadow);
      }
    }

    // 横排时相机方位角 0：世界 x → 屏幕横向，z → 轻微纵深。
    // 窄屏保留 az≈0.28，让 z 轴的串列有一点立体感。
    this.az = wide ? 0 : 0.28;

    // 原子总数检查：反应物原子数应等于产物原子数
    const nR = R.reduce((s, x) => s + x.g.atoms.length, 0);
    const nP = P.reduce((s, x) => s + x.g.atoms.length, 0);
    this.atomBalance = { react: nR, prod: nP, ok: nR === nP };

    // 按元素配对原子（保证每个反应物原子都有去向）
    const rAtoms = [];
    R.forEach((m) => m.g.atoms.forEach((a) => rAtoms.push({ sym: a[0], m, phase: m.phase })));
    const pAtoms = [];
    P.forEach((m) => m.g.atoms.forEach((a) => pAtoms.push({ sym: a[0], m, phase: m.phase })));

    // 配对：同元素优先，按顺序
    const pairs = [];
    const pool = pAtoms.map((p, i) => ({ ...p, i, used: false }));
    for (const ra of rAtoms) {
      const k = pool.findIndex((p) => !p.used && p.sym === ra.sym);
      if (k >= 0) { pool[k].used = true; pairs.push({ r: ra, p: pool[k] }); }
      else pairs.push({ r: ra, p: null });
    }
    // 产物里多出来的原子（配平系数不为 1 时会出现）
    const extra = pool.filter((p) => !p.used);

    this.atomObjs = [];
    this._molStates = [];
    const mk = (sym) => this._makeAtom(sym);
    for (const pr of pairs) {
      const a = mk(pr.r.sym);
      a.userData.from = [pr.r.m.cx + pr.r.m.g.atoms.find((x) => x[0] === pr.r.sym && !x.__used) ? 0 : 0, 0, 0];
      this.atomObjs.push({ obj: a, sym: pr.r.sym, rPos: null, pPos: null, r: pr.r, p: pr.p });
    }

    // 计算每个原子在反应物/产物里的位置
    const rIdx = {}, pIdx = {};
    for (const m of R) {
      m.g.atoms.forEach((a, i) => {
        const key = m.cx + '|' + m.cz;
        rIdx[key] = rIdx[key] || [];
      });
    }
    // 简化：按顺序分配
    let ri = 0, pi = 0;
    const rList = [];
    R.forEach((m) => m.g.atoms.forEach((a) => rList.push({ sym: a[0], pos: [m.cx + a[1], m.cy + a[2], m.cz + a[3]], m, phase: m.phase })));
    const pList = [];
    P.forEach((m) => m.g.atoms.forEach((a) => pList.push({ sym: a[0], pos: [m.cx + a[1], m.cy + a[2], m.cz + a[3]], m, phase: m.phase })));

    // 每个原子对象记住自己在反应物序列 / 产物序列里的下标。
    // 键必须按下标查引用——atomObjs 的创建顺序（按反应物配对）与 pList 顺序
    // （按产物分子）在元素序列不同时并不一致，按 atomObjs 下标切片会连错原子。
    const rRef = new Array(rList.length).fill(null);
    const pRef = new Array(pList.length).fill(null);

    const usedP = new Set();
    for (const ao of this.atomObjs) {
      // 找反应物位置
      const rk = rList.findIndex((x, i) => x.sym === ao.sym && !x.__t);
      if (rk >= 0) {
        rList[rk].__t = true;
        ao.rPos = rList[rk].pos;
        ao.rPhase = rList[rk].phase;
        rRef[rk] = ao;
      }
      const pk = pList.findIndex((x, i) => x.sym === ao.sym && !usedP.has(i));
      if (pk >= 0) {
        usedP.add(pk);
        ao.pPos = pList[pk].pos;
        ao.pPhase = pList[pk].phase;
        pRef[pk] = ao;
      }
    }
    // 没配上的原子：产物侧留空，反应物侧照常
    for (const ao of this.atomObjs) {
      if (!ao.pPos) { ao.pPos = ao.rPos; ao.pPhase = ao.rPhase; }
    }

    // 产物侧多余原子：单独造，初始藏在反应物侧
    for (const p of extra) {
      const a = mk(p.sym);
      const pl = pList.findIndex((x, i) => !usedP.has(i) && x.sym === p.sym);
      const pos = pl >= 0 ? pList[pl].pos : [0, 0, 0];
      if (pl >= 0) usedP.add(pl);
      const ph = pl >= 0 ? pList[pl].phase : 'solid';
      const ao = { obj: a, sym: p.sym, rPos: pos, pPos: pos, rPhase: ph, pPhase: ph, r: null, p };
      if (pl >= 0) pRef[pl] = ao;
      this.atomObjs.push(ao);
    }

    for (const ao of this.atomObjs) {
      ao.obj.userData.atomOwner = ao;
      this.root.add(ao.obj);
      // 分子归属：r/p 是 { m: 布局项 }，同一个布局项即一个完整分子
      ao._molR = this._molStateFor(ao.r?.m, 'r');
      ao._molP = this._molStateFor(ao.p?.m, 'p');
      ao._molR?.atoms.push(ao);
      if (ao._molP && ao._molP !== ao._molR) ao._molP.atoms.push(ao);
    }

    // 键：反应物键（t<0.5 显示）、产物键（t>0.5 显示）
    this.bonds = [];
    const addBonds = (list, kind) => {
      let base = 0;
      for (const m of list) {
        m.g.bonds.forEach((b) => {
          this.bonds.push({ kind, a: base + b[0], b: base + b[1], order: b[2], m });
        });
        base += m.g.atoms.length;
      }
    };
    addBonds(R, 'react');
    addBonds(P, 'prod');

    // 原子索引重映射到 atomObjs（按下标查引用，不能按 atomObjs 顺序切片）
    this.reactAtoms = rRef;
    this.prodAtoms = pRef;

    this.reactBonds = [];
    let base = 0;
    for (const m of R) { m.g.bonds.forEach((b) => { const a = rRef[base + b[0]], bb = rRef[base + b[1]]; if (a && bb) this.reactBonds.push({ a, b: bb, order: b[2] }); }); base += m.g.atoms.length; }
    this.prodBonds = [];
    base = 0;
    for (const m of P) { m.g.bonds.forEach((b) => { const a = pRef[base + b[0]], bb = pRef[base + b[1]]; if (a && bb) this.prodBonds.push({ a, b: bb, order: b[2] }); }); base += m.g.atoms.length; }

    // 键的线段对象（单键细，双键/三键用多根平行细柱）
    this.bondLines = [];
    const isBall = this.mode !== 'cloud';
    // 球棍模式：键粗一些、带光照；电子云模式：细线、半透明
    const radius = isBall ? 0.075 : 0.045;
    const spacing = isBall ? 0.21 : 0.16;
    for (const b of [...this.reactBonds, ...this.prodBonds]) {
      for (let k = 0; k < b.order; k++) {
        const g = new THREE.CylinderGeometry(radius, radius, 1, isBall ? 20 : 8, 1, false);
        const m = isBall
          ? makeBondMaterial(0xaab6c2)
          : new THREE.MeshBasicMaterial({ color: 0xaab4be, transparent: true, opacity: 0.9 });
        const mesh = new THREE.Mesh(g, m);
        mesh.userData.atomOwner = b.a;
        this.root.add(mesh);
        // 多重键：平行错开
        const off = b.order === 1 ? 0 : (k - (b.order - 1) / 2) * spacing;
        this.bondLines.push({ mesh, b, off });
      }
    }

    // 视野：用包围盒中心（而不是原子平均位置）作为注视点，
    // 展布半径要把原子球半径算进去，否则大球会被裁掉。
    // 半径取「各原子到中心的最大距离 + 球半径」，而不是包围盒半对角线：
    // 分子会绕任意轴旋转，只有这个量对所有朝向都成立。
    this._fitView();
    this._apply(0);
  }

  /**
   * 取景：按当前物态与温度算出相机距离和注视点。
   * 独立成方法是因为温度变化时要重算（热运动幅度变了），但不能重建场景。
   */
  _fitView() {
    const ballR = this.mode === 'cloud' ? 0
      : this.mode === 'space' ? 1.7
      : 0.34;
    // 分子不会老实待在静止位置：热运动 + 气态漂移会把它们推离 rPos/pPos。
    // 取景要把这部分余量算进去，否则气态分子会飘出画面（实测过）。
    // 幅度与 _apply 里的公式保持一致：thermal × 物态系数 × (1 + 气态漂移 2.2)。
    const tempNow = this.temp ?? 25;
    const thermalNow = Math.min(0.22, Math.sqrt(Math.max(0, tempNow + 273.15) / 1473) * 0.16);
    const swayOf = (ph) => thermalNow * (ph === 'gas' ? 1.6 * 3.2 : ph === 'solid' ? 0.25 : 0.8);
    const boxOf = (key, phaseKey) => {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (const ao of this.atomObjs) {
        const p = ao[key];
        const sw = swayOf(ao[phaseKey]);
        for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], p[i] - sw); mx[i] = Math.max(mx[i], p[i] + sw); }
      }
      const c = [0, 1, 2].map((i) => (mn[i] + mx[i]) / 2);
      let r = 0;
      for (const ao of this.atomObjs) {
        const p = ao[key];
        const sw = swayOf(ao[phaseKey]);
        r = Math.max(r, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) + sw);
      }
      return { c, r: r + ballR, mn, mx };
    };
    const bR = boxOf('rPos', 'rPhase'), bP = boxOf('pPos', 'pPhase');
    this.ctrR = bR.c; this.ctrP = bP.c;
    const relR = bR.r, relP = bP.r;
    // 正交相机：dist = 视窗半高（世界单位），直接等于展布半径 × 余量
    // 透视相机：dist = rel / tan(fov/2) × 余量
    const isOrtho = !!this.camera.isOrthographicCamera;
    const fov = this.camera.fov || 38;
    // slack：分子占画面的余量。球棍模式取 1.05（分子大一点看得清，
    // 旋转时也不会出画）；电子云模式点云本身发散，取 1.25。
    const slack = this.mode === 'cloud' ? 1.25 : 1.05;
    const fit = isOrtho ? slack : slack / Math.tan(((fov / 2) * Math.PI) / 180);
    const margin = this.mode === 'cloud' ? 1.15 : 1.0;
    const minDist = isOrtho ? 1.0 : 5;
    // 宽屏下分子沿 x 轴分居两侧，宽度才是限制因素。
    // 包围球半径 rel 把三个方向的展布合成一个对角距离，对细长排布过于保守
    // （两侧分子相距远、但各自很矮）。正交相机下按屏幕方向分别判定：
    //
    // 相机绕 y 轴转（az 任意）、极角 pol 固定时，屏幕坐标是
    //   横向 = x·cos(az) − z·sin(az)
    //   纵向 = −cos(pol)·(x·sin(az) + z·cos(az)) + y·sin(pol)
    // 所以对任意 az：
    //   最大横向半宽 = hypot(hx, hz)
    //   最大纵向半高 = sin(pol)·hy + cos(pol)·hypot(hx, hz)
    // 视窗半高 = dist、半宽 = dist × aspect，故 dist = max(纵向, 横向 / aspect)。
    //
    // 原来只按 max(hy, max(hx,hz)/aspect) 算，漏了「z 展布会随 az 转到横向、
    // 也会随俯角转到纵向」，分子一旋转就被裁出画面。
    const cw = this.canvas.clientWidth || 800, ch = this.canvas.clientHeight || 600;
    const aspect = cw / ch;
    const sinP = Math.sin(this.pol), cosP = Math.cos(this.pol);
    const leftInset = this._panelInset('#react-left', 386, cw);
    const rightInset = this._panelInset('#react-right', 386, cw);
    const safeAspect = Math.max(0.3, (cw - leftInset - rightInset) / ch);
    const halfOf = (b) => {
      const hx = (b.mx[0] - b.mn[0]) / 2 + ballR;
      const hy = (b.mx[1] - b.mn[1]) / 2 + ballR;
      const hz = (b.mx[2] - b.mn[2]) / 2 + ballR;
      const horiz = Math.hypot(hx, hz);
      const vert = sinP * hy + cosP * horiz;
      // 窄屏也要用扣除边距后的 safeAspect；之前用整屏 aspect，
      // 产物分子在 390px 手机上会被切掉左右两半。
      return Math.max(vert * 1.12, horiz / safeAspect * 1.06);
    };

    // 横排时反应物 / 产物分处箭头两侧，各自的包围盒只覆盖半条方程式；
    // 用整体中心和总宽度估算，避免推近后另一侧出画。
    const union = {
      mn: [Math.min(bR.mn[0], bP.mn[0]), Math.min(bR.mn[1], bP.mn[1]), Math.min(bR.mn[2], bP.mn[2])],
      mx: [Math.max(bR.mx[0], bP.mx[0]), Math.max(bR.mx[1], bP.mx[1]), Math.max(bR.mx[2], bP.mx[2])],
    };
    const fullHalf = (() => {
      const hx = (union.mx[0] - union.mn[0]) / 2 + ballR;
      const hy = (union.mx[1] - union.mn[1]) / 2 + ballR;
      const hz = (union.mx[2] - union.mn[2]) / 2 + ballR;
      if (this.wideLayout) {
        // az=0：屏幕横向只由 x 决定；z 只以 cos(pol) 投影到纵向。
        // 纵向额外留 25% 余量给顶部模式条与底部播放控制。
        return Math.max((sinP * hy + cosP * hz) * 1.25, hx / safeAspect);
      }
      return Math.max(sinP * hy + cosP * Math.hypot(hx, hz), Math.hypot(hx, hz) / safeAspect);
    })();
    const unionCtr = [
      (union.mn[0] + union.mx[0]) / 2,
      (union.mn[1] + union.mx[1]) / 2,
      (union.mn[2] + union.mx[2]) / 2,
    ];

    if (this.mode === 'cloud') {
      this.distR = Math.max(minDist, relR * fit * margin);
      this.distP = Math.max(minDist, relP * fit * margin);
    } else {
      // 球棍/空间填充：反应物阶段只看反应物、产物阶段只看产物（推近看得清），
      // 正交投影下推近不会产生透视畸变。
      // （动画中途原子从一侧飞到另一侧，镜头跟着质心平移）
      this.distR = Math.max(minDist, halfOf(bR) * fit * margin);
      this.distP = Math.max(minDist, halfOf(bP) * fit * margin);
      this.ctrR = bR.c;
      this.ctrP = bP.c;
    }
    // 横排方程式：全程保持整条方程式可见，镜头不跟随单一一侧，
    // 否则开始时产物在画外、结束时反应物在画外。
    if (this.wideLayout && this.mode !== 'cloud') {
      // 正交投影下：世界单位 → 像素 = ch / (2d)。
      // 同时满足：① 整条方程式不被左右面板遮挡 ② 上下不压 HUD
      // ③ 原子球不超过 ~120px（单个原子时不会大得失真）。
      const safeW = Math.max(320, cw - leftInset - rightInset);
      const safeH = Math.max(260, ch - 190);
      const worldW = (union.mx[0] - union.mn[0]) + ballR * 2 + 0.8;
      const worldH = Math.max(1.6, (union.mx[1] - union.mn[1]) + (union.mx[2] - union.mn[2]) * Math.cos(this.pol)) + ballR * 2;
      const dWidth = worldW * ch / (2 * safeW);
      const dHeight = worldH * ch / (2 * safeH);
      const dMaxBall = ballR * ch / 120;   // 球直径 = ballR*ch/d，限制最大 120px
      const dAll = Math.max(minDist, dWidth, dHeight, dMaxBall) * 1.03;
      this.distR = dAll;
      // 开场展示整条方程式；反应完成后把镜头推近到产物一侧并居中，
      // 否则反应物消失后画面左侧只剩空场景和一个孤立的「+」。
      const dProduct = Math.max(minDist, halfOf(bP) * fit * 1.08);
      this.distP = this.wideLayout
        ? Math.max(dAll * 0.62, Math.min(dAll, dProduct))
        : dProduct;
      this.ctrR = [unionCtr[0], unionCtr[1] - 0.1, unionCtr[2]];
      this.ctrP = bP.c;
      this._userZoom = false;
    }
    this.dist = this.distR;
    this.target = new THREE.Vector3(...this.ctrR);

    // 宏观现象层：只给 MACRO_RECIPES 里的重点反应创建。
    // 位置在分子舞台下方偏右，避免和微观模型完全重叠。
    const recipe = MACRO_RECIPES[this.reaction?.id];
    // _fitView 也会被温度滑块反复调用：同一反应已有现象层时保留，
    // 否则每拖一格温度就销毁/重建一次粒子，既闪又浪费。
    if (this.macro && this.macro.recipe !== recipe) {
      this.macro.dispose();
      this.macro = null;
    }
    if (recipe && this._macroOn !== false && !this.macro) {
      this.macro = new MacroFx(this.scene, recipe, {
        x: 0, y: this.wideLayout ? -2.4 : -1.6, z: 0.5,
      });
      this.macro.update(0, 0);
    }
  }

  /**
   * 造一个原子。三种模式：
   *   cloud  原子核 + 价层电子云（真实波函数采样）
   *   ball   球棍模型：CPK 配色球体（半径 = 共价半径 × 0.28）
   *   space  空间填充模型：半径 = 范德华半径
   */
  _makeAtom(sym) {
    const g = new THREE.Group();
    const el = BY_SYM[sym];
    const R = ATOM_R[sym] || (el ? el.radius / 100 : 0.9);
    const color = new THREE.Color(cpk(sym));

    if (this.mode === 'cloud') {
      // 原子核：小球
      const nuc = new THREE.Mesh(
        new THREE.SphereGeometry(Math.max(0.14, R * 0.26), 18, 14),
        new THREE.MeshBasicMaterial({ color })
      );
      g.add(nuc);

      // 价层电子云
      if (el) {
        const maxN = Math.max(...el.config.map(([n]) => n));
        const subs = el.config.filter(([n]) => n === maxN);
        const pos = [], col = [];
        const per = Math.max(900, Math.round(5200 / Math.max(1, subs.length)));
        // 氢/氦的 1s 无节面，用中性灰白，避免整个原子被染成红色而认不出是氢
        const isSOnly = subs.every(([, l]) => l === 0);
        const cPos = isSOnly ? H_CLOUD : PHASE_POS;
        const cNeg = isSOnly ? H_CLOUD : PHASE_NEG;
        for (const [n, l, c] of subs) {
          const Zeff = zeffFromConfig(el.config, n, l);
          const ms = fillOrder(l, c);
          const perOrb = Math.max(300, Math.round(per / Math.max(1, ms.length)));
          for (const m of ms) {
            // 采样范围按原子显示半径收敛：电子云要包住原子核，
            // 但不能大到把相邻原子的键长盖住（否则看不出分子骨架）
            const s = sampleOrbital(n, l, m, Zeff, perOrb, R * 1.75);
            for (let i = 0; i < s.n; i++) {
              pos.push(s.pos[i * 3] * 0.62, s.pos[i * 3 + 1] * 0.62, s.pos[i * 3 + 2] * 0.62);
              const cc = s.sign[i] > 0 ? cPos : cNeg;
              col.push(cc.r, cc.g, cc.b);
            }
          }
        }
        if (pos.length) {
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
          geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
          const mat = new THREE.ShaderMaterial({
            uniforms: { uSize: { value: 2.2 }, uOpacity: { value: 0.5 }, uScale: { value: 1 } },
            vertexShader: `
              varying vec3 vColor;
              uniform float uSize; uniform float uScale;
              void main(){
                vColor = color;
                vec4 mv = modelViewMatrix * vec4(position,1.0);
                gl_Position = projectionMatrix * mv;
                gl_PointSize = uSize * uScale * (1.0 + 6.0 / max(1.0, -mv.z));
              }`,
            fragmentShader: `
              varying vec3 vColor; uniform float uOpacity;
              void main(){
                vec2 d = gl_PointCoord - vec2(0.5);
                float r2 = dot(d,d);
                if (r2 > 0.25) discard;
                gl_FragColor = vec4(vColor, smoothstep(0.25,0.0,r2) * uOpacity);
              }`,
            transparent: true, depthWrite: false, vertexColors: true,
          });
          const pts = new THREE.Points(geo, mat);
          pts.frustumCulled = false;
          g.add(pts);
          g.userData.cloud = mat;
        }
      }
    } else {
      // 球棍 / 空间填充：真实光照的球体
      // 视觉半径比教学比例略放大（×1.35），否则在全屏舞台上像小珠子，
      // 键长比例仍由数据坐标决定，不影响键角与结构判断。
      const r = this.mode === 'space'
        ? (VDW_R[sym] || 170) / 100
        : Math.max(0.22, R * BALL_SCALE * 1.35);
      const ball = new THREE.Mesh(
        new THREE.SphereGeometry(r, 32, 24),
        makeAtomMaterial(color)
      );
      g.add(ball);
    }

    g.userData.R = R;
    g.userData.sym = sym;
    return g;
  }

  /* ---------------------------------------------------------- 进度 */
  // 播放不擅自打开自动旋转：用户没勾就是固定机位，原子怎么动看得更清楚
  play() { this.playing = true; }
  pause() { this.playing = false; }
  reset() { this.t = 0; this.playing = false; this.stage = 'idle'; this._userZoom = false; this._apply(0); }
  setSpeed(v) { this.speed = v; }
  setAutoRotate(on) { this.autoRotate = !!on; }

  /**
   * 设置当前温度（℃）。只影响热运动幅度和发光，不重建场景——
   * 用户拖滑块时不能卡。
   */
  setTemp(c) {
    this.temp = c;
    // 高温时背景略微泛红，模拟「加热」。超过 600 ℃ 才明显。
    const k = Math.max(0, Math.min(1, (c - 300) / 1700));
    if (this._glow) this._glow.intensity = k * 0.5;
    if (this._key) this._key.intensity = 1.15 + k * 0.5;
    // 热运动幅度随温度变，取景余量也得跟着变。
    // 不重建场景（重建会打断动画、丢掉进度），只重算取景。
    if (this.reaction && this.atomObjs) this._refit();
  }

  /** 只重算取景，不重建场景（重建会打断动画、丢掉进度） */
  _refit() {
    this._fitView();
  }

  /** 进度 → 阶段名 */
  stageOf(t) {
    if (t < 0.02) return 'idle';
    if (t < 0.30) return 'approach';
    if (t < 0.55) return 'break';
    if (t < 0.85) return 'form';
    return 'product';
  }

  _apply(t) {
    if (!this.atomObjs) return;
    // 方程式连接符只在「反应物 + 箭头 + 产物」全景阶段显示；
    // 镜头推近产物后隐藏，避免左侧残留孤立的加号。
    if (this._connectors) {
      const show = t < 0.5;
      for (const c of this._connectors) c.visible = show;
    }
    const e = (x) => x * x * (3 - 2 * x);
    // 原子位置：0..0.55 从反应物位置保持/微动，0.55..1 移动到产物位置
    const mv = e(Math.max(0, Math.min(1, (t - 0.42) / 0.5)));
    // 反应进行中的碰撞抖动
    const jit = t > 0.02 && t < 0.9 ? 0.06 : 0;
    const tt = performance.now() / 1000;
    // 温度驱动热运动：温度越高，分子振动/平动越剧烈。
    // 常温（30 ℃）及以下幅度取 0；1200 ℃ 达到最大幅度 0.22。
    // 再乘 _thermK：热运动只在「反应播放过程中」出现，播完画面定格——
    // 用户不碰它的时候不能有任何东西在动。
    const tempC = this.temp ?? 30;
    let thermal = Math.min(0.22, Math.max(0, (tempC - 30) / 1170) * 0.22);
    // 死区：加热一点点（< 约 52 ℃）时幅度只有亚像素级，留着只会像故障一样微微发颤
    if (thermal < 0.004) thermal = 0;
    thermal *= this._thermK;

    for (const ao of this.atomObjs) {
      const x = ao.rPos[0] + (ao.pPos[0] - ao.rPos[0]) * mv;
      const y = ao.rPos[1] + (ao.pPos[1] - ao.rPos[1]) * mv;
      const z = ao.rPos[2] + (ao.pPos[2] - ao.rPos[2]) * mv;

      // 物态决定运动方式（两侧物态随进度过渡）：
      //   气态  分子整体自由平动，间距大、幅度大
      //   液态/溶液  分子原地摆动
      //   固态  只有晶格振动，几乎不动
      const ph = mv < 0.5 ? ao.rPhase : ao.pPhase;
      let amp = thermal;
      if (ph === 'solid') amp *= 0.25;
      else if (ph === 'liquid' || ph === 'aq') amp *= 0.8;
      else if (ph === 'gas') amp *= 1.6;

      // 同一分子的原子共用一组相位，分子才不会散架（原子各抖各的就不是分子了）。
      // 注意 ao.r / ao.p 的结构是 { sym, m, phase }，分子对象要再取一层 .m；
      // 直接用 ao.r.cx 会得到 undefined，算出 NaN 把整个原子位置毁掉。
      const mol = (ao.r && ao.r.m) || (ao.p && ao.p.m);
      const seed = ao._seed ?? (ao._seed = mol ? (mol.cx * 12.9898 + mol.cz * 78.233) % 6.283 : 0);
      // 气态：慢速大范围漂移（分子在容器里乱飞）
      const drift = ph === 'gas' ? 1 : 0;
      const ox = Math.sin(tt * 1.7 + seed) * amp * (1 + drift * 2.2);
      const oy = Math.cos(tt * 1.3 + seed * 1.3) * amp * (1 + drift * 2.2);
      const oz = Math.sin(tt * 1.1 + seed * 2.1) * amp * (1 + drift * 2.2);
      // 晶格振动：高频小幅。热运动越强，晶格振动也越强
      const vib = ph === 'solid' ? thermal * 0.5 : 0;
      const vx = Math.sin(tt * 31 + x * 7) * vib;
      const vy = Math.sin(tt * 29 + y * 5) * vib;
      const vz = Math.sin(tt * 37 + z * 9) * vib;

      // 反应过渡态：平滑的小幅摆动（正弦），不是逐帧随机——
      // 逐帧随机会让原子看起来像出了故障在「乱闪」。
      const jx = Math.sin(tt * 11 + seed * 5) * jit * 0.5;
      const jy = Math.cos(tt * 13 + seed * 3) * jit * 0.5;
      const jz = Math.sin(tt * 9 + seed * 7) * jit * 0.5;

      ao.obj.position.set(x + ox + vx + jx, y + oy + vy + jy, z + oz + vz + jz);
      const k = 1 + jit * Math.sin(tt * 9 + x * 3);
      ao.obj.scale.setScalar(k);
    }

    // 分子独立旋转：绕该分子的几何中心。反应动画期间禁止拖拽，
    // 这里只应用用户已经拖出的旋转；原子坐标仍由反应进度决定。
    if (this._molStates) {
      const v = new THREE.Vector3();
      const tt = performance.now() / 1000;
      const idleK = e(Math.max(0, Math.min(1, (t - 0.88) / 0.12)));
      for (const st of this._molStates) {
        const canRotate = st.quat && (st.rotX !== 0 || st.rotY !== 0);
        if (!canRotate && idleK < 0.001) continue;
        st.seed ??= (st.m?.cx || 0) * 1.71 + (st.side === 'p' ? 2.6 : 0);
        const bobX = Math.sin(tt * 0.52 + st.seed) * 0.045 * idleK;
        const bobY = Math.cos(tt * 0.41 + st.seed * 1.6) * 0.032 * idleK;
        const bobZ = Math.sin(tt * 0.46 + st.seed * 2.1) * 0.045 * idleK;
        for (const ao of st.atoms) {
          // 只在该侧可见时旋转；产物侧原子尚未到位时不提前套用产物旋转
          const isR = st.side === 'r';
          if (isR && t > 0.55) continue;
          if (!isR && t < 0.45) continue;
          if (idleK > 0.001 && !st.__userRotating) {
            ao.obj.position.x += bobX;
            ao.obj.position.y += bobY;
            ao.obj.position.z += bobZ;
          }
          if (canRotate) {
            v.copy(ao.obj.position).sub(st.center).applyQuaternion(st.quat).add(st.center);
            ao.obj.position.copy(v);
          }
        }
      }
    }

    // 影子：数量与当前可见分子一致。旧分子消散时影子同步淡出，
    // 新分子成键时影子同步出现；位置跟随各自分子的质心（只取 x/z）。
    if (this._shadowR || this._shadowP) {
      const srA = 1 - Math.max(0, Math.min(1, (t - 0.30) / 0.22));
      const spA = Math.max(0, Math.min(1, (t - 0.58) / 0.22));
      const place = (mesh, st, alpha) => {
        if (!mesh) return;
        mesh.visible = alpha > 0.02;
        mesh.material.opacity = 0.85 * alpha;
        if (!st?.atoms?.length) return;
        // 用当前原子位置的平均值跟踪分子；旋转/热运动时影子跟着移动
        let x = 0, z = 0, n = 0;
        for (const ao of st.atoms) {
          if (!ao.obj?.position) continue;
          x += ao.obj.position.x; z += ao.obj.position.z; n++;
        }
        if (n) { mesh.position.x = x / n; mesh.position.z = z / n + 0.3; }
      };
      this._shadowR?.forEach((mesh) => {
        const st = this._molStates.find((s) => s.side === 'r' && s.m === mesh._molLayout);
        place(mesh, st, srA);
      });
      this._shadowP?.forEach((mesh) => {
        const st = this._molStates.find((s) => s.side === 'p' && s.m === mesh._molLayout);
        place(mesh, st, spA);
      });
    }

    // 键：反应物键在 t<0.5 逐渐淡出，产物键在 t>0.55 逐渐淡入
    const rA = 1 - Math.max(0, Math.min(1, (t - 0.34) / 0.2));
    const pA = Math.max(0, Math.min(1, (t - 0.56) / 0.22));
    const isBall = this.mode !== 'cloud';
    for (const bl of this.bondLines) {
      const isR = this.reactBonds.includes(bl.b);
      const a = isR ? rA : pA;
      bl.mesh.visible = a > 0.01;
      if (!bl.mesh.visible) continue;
      // 球棍模式：实心柱，靠缩放表现断裂/形成；电子云模式：半透明淡入淡出
      bl.mesh.material.opacity = isBall ? Math.min(1, a * 1.6) : a * 0.85;
      const A = bl.b.a.obj.position, B = bl.b.b.obj.position;
      const dir = new THREE.Vector3().subVectors(B, A);
      const len = dir.length();
      if (len < 1e-4) { bl.mesh.visible = false; continue; }
      dir.normalize();
      const mid = new THREE.Vector3().addVectors(A, B).multiplyScalar(0.5);
      // 多重键：在垂直于键轴的方向上错开
      // 错开方向要稳定：优先取「垂直于键轴、且尽量接近屏幕上方」的向量，
      // 这样从常见视角看双键/三键是并排的，不会前后重叠
      if (bl.b.order > 1) {
        const cam = this.camera.position;
        const view = new THREE.Vector3().subVectors(cam, mid).normalize();
        let side = new THREE.Vector3().crossVectors(dir, view);
        if (side.lengthSq() < 1e-6) {
          const up = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
          side = new THREE.Vector3().crossVectors(dir, up);
        }
        side.normalize();
        mid.addScaledVector(side, bl.off);
      }
      bl.mesh.position.copy(mid);
      bl.mesh.scale.set(1, len, 1);
      bl.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    }
  }

  render(dt) {
    if (this.playing && this.reaction) {
      this.t = Math.min(1, this.t + dt * 0.16 * this.speed);
      if (this.t >= 1) { this.playing = false; }
    }
    // 热运动淡入淡出：播放时 0.25 秒线性淡入，停播后 0.5 秒线性淡出到完全静止
    // （用线性而不是指数：指数衰减尾巴太长，播完还会「微微抖」两三秒）
    if (this.playing) this._thermK = Math.min(1, this._thermK + dt / 0.25);
    else this._thermK = Math.max(0, this._thermK - dt / 0.5);
    this.stage = this.stageOf(this.t);
    this._apply(this.t);
    this.macro?.update(this.t, dt);
    // 溶液类小景跟随镜头注视点，始终停在产物左下方的安全区；
    // 火焰类则留在反应中心，和原子动画对齐。
    if (this.macro) {
      if (this.macro.recipe.kind === 'fire' || this.macro.recipe.kind === 'sparks') {
        this.macro.group.position.x = this.target.x - (this.wideLayout ? 0.6 : 0);
        this.macro.group.position.y = this.target.y - 1.5;
        this.macro.group.scale.setScalar(1);
      } else if (this.wideLayout) {
        this.macro.group.position.x = this.target.x - 3.6;
        this.macro.group.position.y = this.target.y - 2.2;
        this.macro.group.scale.setScalar(0.62);
      } else {
        // 窄屏横向视野很窄，烧杯再放左侧会被裁掉一半：
        // 缩小后放到分子下方、底部徽标上方的中轴区域。
        this.macro.group.position.x = this.target.x;
        this.macro.group.position.y = this.target.y - 2.9;
        this.macro.group.scale.setScalar(0.42);
      }
    }

    // 相机距离与注视点随进度从反应物过渡到产物
    if (this.distR !== undefined && !this._userZoom) {
      const k = Math.max(0, Math.min(1, (this.t - 0.35) / 0.5));
      const e = k * k * (3 - 2 * k);
      this.dist = this.distR + (this.distP - this.distR) * e;
      // 注视点跟着原子团的质心走，产物阶段分子才会居中
      const cx = this.ctrR[0] + (this.ctrP[0] - this.ctrR[0]) * e;
      const cy = this.ctrR[1] + (this.ctrP[1] - this.ctrR[1]) * e;
      const cz = this.ctrR[2] + (this.ctrP[2] - this.ctrR[2]) * e;
      this.target.set(cx, cy, cz);
    }

    if (this.autoRotate && !this._drag && !this._molDragging) this.az += dt * 0.2;
    const d = this.dist, sp = Math.sin(this.pol), tg = this.target;
    const isOrtho = !!this.camera.isOrthographicCamera;
    // 正交相机：位置固定在远处（视窗大小决定缩放），dist 表示视窗半高
    const camDist = isOrtho ? 120 : d;
    this.camera.position.set(tg.x + camDist * sp * Math.sin(this.az), tg.y + camDist * Math.cos(this.pol), tg.z + camDist * sp * Math.cos(this.az));
    this.camera.lookAt(tg);
    if (isOrtho) {
      const aspect = this.camera.right !== undefined && this.camera.top !== undefined
        ? this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight) : 1;
      this.camera.left = -d * aspect;
      this.camera.right = d * aspect;
      this.camera.top = d;
      this.camera.bottom = -d;
      this.camera.updateProjectionMatrix();
    }

    this.root.traverse((o) => {
      if (o.material && o.material.uniforms && o.material.uniforms.uScale) {
        o.material.uniforms.uScale.value = this.renderer.getPixelRatio();
      }
    });
    this.renderer.render(this.scene, this.camera);
    if (this._pointer || !this._tip?.hidden) this._updateTip();
  }
}
