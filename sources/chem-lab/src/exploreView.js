/**
 * exploreView.js — 自由探索页的三维视图
 *
 * 选满两种元素后，在舞台上显示「这两种元素能形成的分子」：
 *   1. 库里有单质直接反应 → 显示该反应的产物分子（真实几何）
 *   2. 没有 → 显示按化合价推测的产物分子（几何由原子按推测化学式拼出，
 *      标注为「推测」，不冒充真实结构）
 *   3. 判定为不能反应 → 只显示两个单质分子
 *
 * 球棍模型用正交相机（与 reactView 一致），避免近大远小。
 */
import * as THREE from 'three';
import { geomOf } from './reactView.js';
import { COVALENT_R, BALL_SCALE, VDW_R, cpkOf } from './chemdata.js';
import {
  makeStudioTexture, syncStudioBackground, installColorPipeline,
  installStudioLights, makeAtomMaterial, makeBondMaterial,
} from './studio.js';
import { MoleculeDragController } from './moleculeDrag.js';
import { BY_SYM } from './elements.js';

const ATOM_R = Object.fromEntries(
  Object.entries(COVALENT_R).map(([k, v]) => [k, v / 100])
);

export class ExploreView {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    installColorPipeline(this.renderer);
    this.scene = new THREE.Scene();
    this.scene.background = makeStudioTexture();
    this.camera = new THREE.OrthographicCamera(-6, 6, 6, -6, 0.1, 400);
    this.root = new THREE.Group();
    this.scene.add(this.root);

    installStudioLights(this.scene, this.renderer);

    this.mode = 'ball';
    this.mols = [];          // [{ g, id, label, guess }]
    this.az = 0.6; this.pol = 1.15; this.dist = 6;
    this.autoRotate = true;
    this._drag = null;
    this._userZoom = false;
    this._bind();
    this.molDrag = new MoleculeDragController({
      canvas: this.canvas,
      root: this.root,
      cameraGetter: () => this.camera,
      targets: () => this._molGroups || [],
      // 抓住单个分子时停下舞台自动旋转，否则视角和分子同时转，难以观察键角
      onActiveChange: (on) => { if (on) this.autoRotate = false; },
    });
    this._resize();
    window.addEventListener('resize', () => this._resize());
  }

  _bind() {
    const c = this.canvas;
    c.style.touchAction = 'none';
    c.style.cursor = 'grab';
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this._drag = { x: e.clientX, y: e.clientY, az: this.az, pol: this.pol };
      c.style.cursor = 'grabbing';
      this.autoRotate = false;
    });
    c.addEventListener('pointermove', (e) => {
      if (!this._drag) return;
      this.az = this._drag.az - (e.clientX - this._drag.x) * 0.008;
      this.pol = Math.max(0.1, Math.min(Math.PI - 0.1, this._drag.pol - (e.clientY - this._drag.y) * 0.008));
    });
    const end = () => { this._drag = null; c.style.cursor = 'grab'; };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this._userZoom = true;
      this.dist = Math.max(2, Math.min(40, this.dist * (e.deltaY > 0 ? 1.1 : 0.9)));
    }, { passive: false });
  }

  _resize() {
    const w = this.canvas.clientWidth || 800, h = this.canvas.clientHeight || 600;
    this.renderer.setSize(w, h, false);
    syncStudioBackground(this.scene, w, h);
    this.aspect = w / h;
  }

  setMode(m) {
    if (m === this.mode) return;
    this.mode = m;
    this._rebuild();
  }

  _clear() {
    while (this.root.children.length) {
      const o = this.root.children.pop();
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    }
  }

  /**
   * 设置要展示的分子。
   * @param {Array<{g:object, id:string, label:string, guess?:boolean}>} mols
   */
  setMolecules(mols) {
    this.mols = mols || [];
    this._userZoom = false;
    this._molGroups = [];
    this.molDrag?.reset();
    this._rebuild();
  }

  _rebuild() {
    this._clear();
    if (!this.mols.length) return;

    // 沿 x 轴横排，间距按各分子实际大小
    const spans = this.mols.map((m) => {
      let r = 0;
      for (const a of m.g.atoms) r = Math.max(r, Math.hypot(a[1], a[2], a[3]));
      return r;
    });
    const pad = this.mode === 'space' ? 2.0 : 1.3;
    const gap = this.mode === 'space' ? 0.9 : 1.5;
    const sizes = spans.map((s) => (s + pad) * 2 + gap);
    const total = sizes.reduce((a, b) => a + b, 0);
    let cursor = -total / 2;

    const ballR = this.mode === 'space' ? 1.7 : 0.45;
    let maxHalf = 0;
    this.mols.forEach((m, i) => {
      const cx = cursor + sizes[i] / 2;
      cursor += sizes[i];
      const grp = new THREE.Group();
      grp.position.set(cx, 0, 0);
      grp.userData.moleculeRoot = true;
      this._molGroups.push({ group: grp, id: m.id, rotX: 0, rotY: 0 });
      // 推测分子：整组略微透明，视觉上就提示「这不是库里的确定结构」
      const alpha = m.guess ? 0.62 : 1;
      const atoms = m.g.atoms.map((a) => this._makeAtom(a[0], alpha));
      atoms.forEach((o, k) => o.position.set(m.g.atoms[k][1], m.g.atoms[k][2], m.g.atoms[k][3]));
      atoms.forEach((o) => grp.add(o));
      // 键
      for (const [ia, ib, order] of m.g.bonds) {
        const A = m.g.atoms[ia], B = m.g.atoms[ib];
        const dir = new THREE.Vector3(B[1] - A[1], B[2] - A[2], B[3] - A[3]);
        const len = dir.length();
        if (len < 1e-4) continue;
        dir.normalize();
        const mid = new THREE.Vector3((A[1] + B[1]) / 2, (A[2] + B[2]) / 2, (A[3] + B[3]) / 2);
        const radius = this.mode === 'space' ? 0.02 : 0.075;
        const spacing = 0.21;
        for (let k = 0; k < order; k++) {
          const mesh = new THREE.Mesh(
            new THREE.CylinderGeometry(radius, radius, len, 16, 1, false),
            makeBondMaterial(0xaab6c2, { transparent: alpha < 1, opacity: alpha })
          );
          mesh.position.copy(mid);
          mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
          if (order > 1) {
            // 多重键：沿垂直于键轴、且尽量接近屏幕上方错开，视角下才并排可见
            const up = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
            const side = new THREE.Vector3().crossVectors(dir, up).normalize();
            mesh.position.addScaledVector(side, (k - (order - 1) / 2) * spacing);
          }
          grp.add(mesh);
        }
      }
      this.root.add(grp);
      maxHalf = Math.max(maxHalf, (sizes[i] - gap) / 2 + Math.abs(cx));
    });

    // 取景：按屏幕方向判定，任意 az 都不出画（与 reactView 同一套推导）
    const cw = this.canvas.clientWidth || 800, ch = this.canvas.clientHeight || 600;
    let leftInset = 0, rightInset = 0;
    if (cw >= 1180) {
      const measure = (sel) => {
        const el = document.querySelector(sel);
        if (!el || el.hidden) return 0;
        const r = el.getBoundingClientRect();
        return r.width ? r.width + (r.left > cw / 2 ? cw - r.right : r.left) + 22 : 0;
      };
      leftInset = measure('#explore-left');
      rightInset = measure('#explore-right');
    }
    const safeW = Math.max(320, cw - leftInset - rightInset);
    const safeAspect = safeW / ch;
    const sinP = Math.sin(this.pol), cosP = Math.cos(this.pol);
    let hx = 0, hy = 0, hz = 0;
    for (const m of this.mols) {
      for (const a of m.g.atoms) {
        hx = Math.max(hx, Math.abs(a[1]));
        hy = Math.max(hy, Math.abs(a[2]));
        hz = Math.max(hz, Math.abs(a[3]));
      }
    }
    hx += total / 2 + ballR; hy += ballR; hz += ballR;
    const horiz = Math.hypot(hx, hz);
    const vert = sinP * hy + cosP * horiz;
    if (!this._userZoom) {
      const d = Math.max(1.2, Math.max(vert, horiz / safeAspect) * 1.22);
      // 单分子展示：给一个最小视觉尺度，避免 CO₂ 这类小结构缩成一点
      this.dist = this.singleMolecule ? Math.min(d, 3.8) : d;
    }
  }

  _makeAtom(sym, alpha = 1) {
    const el = BY_SYM[sym];
    const R = ATOM_R[sym] || (el ? el.radius / 100 : 0.9);
    const r = this.mode === 'space'
      ? (VDW_R[sym] || 170) / 100
      : Math.max(0.2, R * BALL_SCALE * 1.35);
    return new THREE.Mesh(
      new THREE.SphereGeometry(r, 32, 24),
      makeAtomMaterial(cpkOf(sym), { transparent: alpha < 1, opacity: alpha })
    );
  }

  render(dt) {
    if (this.autoRotate && !this._drag) this.az += dt * 0.22;
    const d = this.dist, sp = Math.sin(this.pol);
    this.camera.position.set(120 * sp * Math.sin(this.az), 120 * Math.cos(this.pol), 120 * sp * Math.cos(this.az));
    this.camera.lookAt(0, 0, 0);
    const aspect = this.aspect || 1.5;
    this.camera.left = -d * aspect; this.camera.right = d * aspect;
    this.camera.top = d; this.camera.bottom = -d;
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
  }
}
