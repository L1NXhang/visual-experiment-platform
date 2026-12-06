/**
 * atomView.js — 原子三维渲染
 *
 * 三种视图：
 *   cloud  真实电子云（波函数概率密度采样点云），按 ψ 符号着色
 *   shell  玻尔电子层模型（教学用，直观但非物理真实）
 *   ball   球棍模型里的那个「球」：CPK 配色 + 真实光照，正交投影。
 *          实心球 = 共价半径 × 0.28（球棍模型惯例，键才露得出来），
 *          外层半透明壳 = 范德华半径，两者同比例尺，一眼看出球棍模型把原子缩了多少
 */
import * as THREE from 'three';
import { zeffFromConfig, sampleOrbital, fillOrder, orbitalLabel, mostProbableR, radialDistribution } from './orbital.js';
import {
  makeStudioTexture, syncStudioBackground, installColorPipeline,
  installStudioLights, makeAtomMaterial,
} from './studio.js';
import { COVALENT_R, VDW_R, BALL_SCALE, cpkOf } from './chemdata.js';

/* 轨道正负相位配色：暖 = ψ>0，冷 = ψ<0 */
const PHASE_POS = new THREE.Color('#E24B4A');
const PHASE_NEG = new THREE.Color('#378ADD');
const ELEMENT_TINT = new THREE.Color('#888780');

export class AtomView {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x0d1014, 1);
    installColorPipeline(this.renderer);

    this.scene = new THREE.Scene();
    this.scene.background = makeStudioTexture();   // 冷色摄影棚；_resize() 会按视口比例重画
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 500);
    // 球棍模式用正交相机：没有近大远小，画出来就是教材里的原子模型图。
    // 透视相机无论 fov 多小，近处的球都会明显偏大（反应演示页踩过这个坑）。
    this.orthoCam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 500);

    this.root = new THREE.Group();
    this.scene.add(this.root);

    // 球棍/电子层模式：摄影棚布光 + 环境反射，与其他分子视图一致。
    // 电子云模式使用自己的着色器与点云，多余的方向光不影响 Points，
    // 但环境贴图会轻微照亮原子核，属于预期。
    installStudioLights(this.scene, this.renderer, { envIntensity: 0.35 });

    // 原子核
    this.nucleus = new THREE.Mesh(
      new THREE.SphereGeometry(1, 24, 18),
      new THREE.MeshBasicMaterial({ color: 0xff6b4a })
    );
    this.root.add(this.nucleus);

    this.cloudGroup = new THREE.Group();
    this.shellGroup = new THREE.Group();
    this.ballGroup = new THREE.Group();
    this.axisGroup = new THREE.Group();
    this.root.add(this.cloudGroup, this.shellGroup, this.ballGroup, this.axisGroup);
    this.shellGroup.visible = false;
    this.ballGroup.visible = false;

    this._buildAxes();

    this.mode = 'cloud';
    this.element = null;
    this.selectedOrbital = null;   // null = 全部价层
    this.pointSize = 2.4;
    this.opacity = 0.55;

    // 相机轨道参数
    this.az = 0.6;
    this.pol = 1.15;
    this.dist = 30;
    this.target = new THREE.Vector3();
    // 默认不自动旋转：用户不动的时候模型应该静止（要转可以勾「自动旋转」）
    this.autoRotate = false;
    this.onAutoRotate = null;   // 状态变化回调：拖拽会把它关掉，UI 的复选框要跟着变
    // 电子层模式的「电子绕核运动」同样默认关：默认打开时页面一直在动，
    // 用户要的是「不碰它就别动」，想看绕转自己勾。
    this.orbit = false;
    this._orbitT = 0;
    this._drag = null;

    this._bindPointer();
    this._resize();
    window.addEventListener('resize', () => this._resize());
  }

  _buildAxes() {
    const mk = (from, to, color) => {
      const g = new THREE.BufferGeometry().setFromPoints([from, to]);
      return new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.35 }));
    };
    const L = 10;
    this.axisGroup.add(mk(new THREE.Vector3(-L, 0, 0), new THREE.Vector3(L, 0, 0), 0x888780));
    this.axisGroup.add(mk(new THREE.Vector3(0, -L, 0), new THREE.Vector3(0, L, 0), 0x888780));
    this.axisGroup.add(mk(new THREE.Vector3(0, 0, -L), new THREE.Vector3(0, 0, L), 0x888780));
    this.axisGroup.visible = false;
  }

  _bindPointer() {
    const c = this.canvas;
    c.style.touchAction = 'none';
    c.style.cursor = 'grab';
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this._drag = { x: e.clientX, y: e.clientY, az: this.az, pol: this.pol };
      c.style.cursor = 'grabbing';
      // 手动拖拽时停掉自动旋转，并且通知 UI 把复选框取消勾选（否则勾选状态和实际不一致）
      if (this.autoRotate) { this.autoRotate = false; this.onAutoRotate?.(false); }
    });
    c.addEventListener('pointermove', (e) => {
      if (!this._drag) return;
      const dx = e.clientX - this._drag.x;
      const dy = e.clientY - this._drag.y;
      this.az = this._drag.az - dx * 0.008;
      this.pol = Math.max(0.08, Math.min(Math.PI - 0.08, this._drag.pol - dy * 0.008));
    });
    const end = () => { this._drag = null; c.style.cursor = 'grab'; };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const k = e.deltaY > 0 ? 1.1 : 0.9;
      // 正交相机的 dist 是视窗半高（世界单位），量级比透视相机距离小得多，
      // 所以两套模式的缩放范围要分开夹
      const [lo, hi] = this.mode === 'ball' ? [0.6, 40] : [4, 200];
      this.dist = Math.max(lo, Math.min(hi, this.dist * k));
    }, { passive: false });
  }

  _resize() {
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 600;
    this.renderer.setSize(w, h, false);
    syncStudioBackground(this.scene, w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // 正交相机：dist = 视窗半高，半宽 = 半高 × 宽高比（render() 里每帧按当前 dist 更新）
    this.aspect = w / h;
    this.orthoCam.top = this.dist;
    this.orthoCam.bottom = -this.dist;
    this.orthoCam.right = this.dist * this.aspect;
    this.orthoCam.left = -this.dist * this.aspect;
    this.orthoCam.updateProjectionMatrix();
  }

  /** 设置元素并重建 */
  setElement(el, opts = {}) {
    this.element = el;
    if (opts.orbital !== undefined) this.selectedOrbital = opts.orbital;
    this.rebuild();
  }

  setMode(mode) {
    this.mode = mode;
    this.cloudGroup.visible = mode === 'cloud';
    this.shellGroup.visible = mode === 'shell';
    this.ballGroup.visible = mode === 'ball';
    this.rebuild();
  }

  setOrbital(sel) {
    this.selectedOrbital = sel;
    this.rebuild();
  }

  /** 参与显示的亚层列表 */
  _orbitalsToShow() {
    const el = this.element;
    if (!el) return [];
    if (this.selectedOrbital) {
      const [n, l] = this.selectedOrbital;
      const found = el.config.find(([a, b]) => a === n && b === l);
      return found ? [found] : [];
    }
    // 默认：只画最外层（价层）——内层太小看不清，且价层决定化学性质
    const maxN = Math.max(...el.config.map(([n]) => n));
    return el.config.filter(([n]) => n === maxN);
  }

  rebuild() {
    this._clear(this.cloudGroup);
    this._clear(this.shellGroup);
    this._clear(this.ballGroup);
    const el = this.element;
    if (!el) return;

    if (this.mode === 'cloud') this._buildCloud(el);
    else if (this.mode === 'shell') this._buildShell(el);
    else this._buildBall(el);

    // 球棍模式里那个球就是原子本身，原子核要藏起来，否则会从球里透出来
    this.nucleus.visible = this.mode !== 'ball';
    if (this.mode === 'ball') return;

    // 原子核：示意大小，不能挡住内层电子云
    const nucR = Math.min(0.12 + Math.cbrt(el.Z) * 0.035, this.cloudRadius * 0.06);
    this.nucleus.scale.setScalar(nucR);
    this.nucleus.material.color.set(el.color && el.color !== '#ffffff' ? el.color : '#ff6b4a');
    if (el.cat === 'nonmetal' || el.cat === 'noble' || el.cat === 'halogen') {
      this.nucleus.material.color.set('#ff6b4a');
    }
  }

  _clear(g) {
    while (g.children.length) {
      const o = g.children.pop();
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    }
  }

  _buildCloud(el) {
    const subs = this._orbitalsToShow();
    // 用径向分布 98% 分位半径定视野：采样上限会把稀薄的外围算进去，
    // 导致相机拉太远、点云铺满画布而看不出形状（1s 尤其明显）
    let viewR = 0;
    const built = [];

    for (const [n, l, count] of subs) {
      const Zeff = zeffFromConfig(el.config, n, l);
      const ms = fillOrder(l, count);
      // 采样总数固定，再按该亚层的轨道数均分，保证单轨道也能有足够点
      const perOrbital = Math.max(3000, Math.round(60000 / Math.max(1, ms.length)));

      // 累积径向分布，求分位半径
      const { points } = radialDistribution(n, l, Zeff, 240);
      let total = 0;
      for (const [, p] of points) total += p;
      let acc = 0, r90 = points[points.length - 1][0];
      for (const [r, p] of points) {
        acc += p;
        if (acc >= total * 0.90) { r90 = r; break; }
      }
      viewR = Math.max(viewR, r90);
      // 采样范围略大于取景范围，避免边界被硬切
      const sampleMax = r90 * 1.5;

      for (const m of ms) {
        const s = sampleOrbital(n, l, m, Zeff, perOrbital, sampleMax);
        built.push({ n, l, m, s, Zeff });
      }
    }

    // 所有点合并成一个 Points，一次 draw call
    let total = 0;
    for (const b of built) total += b.s.n;
    const pos = new Float32Array(total * 3);
    const col = new Float32Array(total * 3);
    const size = new Float32Array(total);
    let k = 0;
    for (const b of built) {
      for (let i = 0; i < b.s.n; i++) {
        pos[k * 3] = b.s.pos[i * 3];
        pos[k * 3 + 1] = b.s.pos[i * 3 + 1];
        pos[k * 3 + 2] = b.s.pos[i * 3 + 2];
        const c = b.s.sign[i] > 0 ? PHASE_POS : PHASE_NEG;
        col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
        size[k] = 1;
        k++;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uSize: { value: this.pointSize },
        uOpacity: { value: this.opacity },
        uScale: { value: 1 },
        // 轨道数少（电子云稀薄）时放大点，保证看得清；轨道多时缩小避免糊成一片
        uBoost: { value: 1 },
      },
      vertexShader: `
        attribute float aSize;
        varying vec3 vColor;
        uniform float uSize;
        uniform float uScale;
        uniform float uBoost;
        void main() {
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          // 点大小在屏幕空间基本恒定，只随距离缓慢变化，避免拉远后看不见
          gl_PointSize = uSize * uScale * uBoost * aSize * (1.0 + 6.0 / max(1.0, -mv.z));
        }`,
      fragmentShader: `
        varying vec3 vColor;
        uniform float uOpacity;
        void main() {
          vec2 d = gl_PointCoord - vec2(0.5);
          float r2 = dot(d, d);
          if (r2 > 0.25) discard;
          float a = smoothstep(0.25, 0.0, r2);
          gl_FragColor = vec4(vColor, a * uOpacity);
        }`,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    this.cloudGroup.add(points);
    this.cloudMat = mat;

    // 轨道数越少，每个轨道分到的点越少、云越稀薄 → 放大点补偿
    const orbitalCount = built.length;
    mat.uniforms.uBoost.value = orbitalCount <= 1 ? 1.9 : orbitalCount <= 3 ? 1.3 : 1.0;

    // 相机距离自适应：按 90% 分位半径取景。
    // 视场角 38°，要让半径 R 的球完整入画且留边，dist ≈ R / tan(19°) × 1.45 ≈ R × 4.2
    this.cloudRadius = viewR || 3;
    this.dist = Math.max(4, this.cloudRadius * 4.2);
    this.target.set(0, 0, 0);
    this.axisGroup.scale.setScalar(this.cloudRadius / 10);
  }

  _buildShell(el) {
    // 玻尔模型：每层一个圆轨道，电子均匀分布并绕转
    const maxN = Math.max(...el.shells.map(([n]) => n));
    this.shellAnim = [];
    let R = 0;
    const rings = [];

    for (const [n, cnt] of el.shells) {
      // 层半径按 n² 增长但压缩，保证内层也能看见
      R += 1.5 + (n === maxN ? 1.0 : 0.4);
      rings.push({ n, cnt, R });
    }

    for (const { n, cnt, R } of rings) {
      const curve = new THREE.EllipseCurve(0, 0, R, R, 0, Math.PI * 2, false, 0);
      const pts = curve.getPoints(128).map((p) => new THREE.Vector3(p.x, 0, p.y));
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0x888780, transparent: true, opacity: 0.45 })
      );
      // 不同层略微倾斜，避免完全重合看不清
      line.rotation.x = (n % 3) * 0.16 - 0.16;
      line.rotation.z = (n % 2) * 0.12;
      this.shellGroup.add(line);

      const elecMat = new THREE.MeshBasicMaterial({ color: 0x74bdff });
      const elecs = [];
      const tilt = new THREE.Euler(line.rotation.x, 0, line.rotation.z);
      // 重元素有 6–7 层、取景更远；电子半径随轨道总半径略增，
      // 否则最外层电子在屏幕上只剩 2–3px，像没画出来。
      const elecR = Math.max(0.26, R * 0.032);
      for (let i = 0; i < cnt; i++) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(elecR, 12, 10), elecMat);
        const phase = (i / cnt) * Math.PI * 2;
        // 关键：即使没有勾选「电子绕核运动」，也要先把电子均匀放到轨道上。
        // 旧代码只在 orbit=true 的每一帧更新位置，导致默认状态下所有电子
        // 都停在 (0,0,0)，与原子核叠成一个球，看起来像「没有电子」。
        m.position.set(R * Math.cos(phase), 0, R * Math.sin(phase)).applyEuler(tilt);
        this.shellGroup.add(m);
        elecs.push({ mesh: m, phase });
      }
      this.shellAnim.push({ R, elecs, tiltX: line.rotation.x, tiltZ: line.rotation.z, n });
    }

    this.cloudRadius = R;
    // 轨道是倾斜的圆，z 方向展布投影到屏幕后会超过半径 R；
    // 再扣除右侧元素面板的遮挡，避免最外层电子跑到面板后面。
    const cw = this.canvas.clientWidth || 800;
    let inset = 0;
    if (cw >= 1180) {
      const panel = document.querySelector('#atom-right');
      if (panel && !panel.hidden) {
        const pr = panel.getBoundingClientRect();
        if (pr.width) inset = Math.max(inset, cw - pr.left + 24);
      }
    }
    const aspect = Math.max(0.45, (cw - inset) / (this.canvas.clientHeight || 800));
    // 电子层使用透视相机：距离要按 fov 换算，不能直接套正交相机的视窗半高。
    // 纵向：d ≈ R / tan(fov/2)；横向再除以安全宽高比，保证不钻进右侧面板。
    const tanFov = Math.tan(((this.camera.fov || 38) * Math.PI) / 360);
    const fitR = R + 0.8;
    this.dist = Math.max(
      12,
      fitR / tanFov * 1.12,
      fitR / (tanFov * aspect) * 1.08
    );
    this.target.set(0, 0, 0);
    this.axisGroup.scale.setScalar(R / 10);
  }

  /**
   * 球棍模式：CPK 配色的实心球 + 范德华半径外壳，两者同一比例尺。
   *
   * 半径口径（与反应演示页的球棍模型完全一致）：
   *   共价半径  COVALENT_R（Slater / Clementi-Raimondi），缺文献值时退回 elements.radius
   *   范德华半径 VDW_R，缺文献值就不画外壳，面板里注明「无文献值」
   */
  _buildBall(el) {
    const covPm = COVALENT_R[el.sym] ?? el.radius;      // pm
    const vdwPm = VDW_R[el.sym] ?? null;                // pm
    const color = new THREE.Color(cpkOf(el.sym));

    // 球棍模型惯例：球半径 = 共价半径 × 0.28，否则键被球挡住露不出来
    const rBall = Math.max(0.16, (covPm / 100) * BALL_SCALE);
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(rBall, 48, 32),
      makeAtomMaterial(color)
    );
    this.ballGroup.add(ball);

    // 范德华外壳：边缘亮、正对处几乎透明（Fresnel），像一层肥皂泡
    let R = rBall;
    if (vdwPm) {
      const rVdw = vdwPm / 100;
      const shell = new THREE.Mesh(
        new THREE.SphereGeometry(rVdw, 48, 32),
        new THREE.ShaderMaterial({
          uniforms: { uColor: { value: color }, uOpacity: { value: 0.9 } },
          vertexShader: `
            varying vec3 vN;
            varying vec3 vV;
            void main() {
              vec4 mv = modelViewMatrix * vec4(position, 1.0);
              vN = normalize(normalMatrix * normal);
              // 正交相机下视线方向恒为 +z，不能用 -mv.xyz
              vV = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(-mv.xyz);
              gl_Position = projectionMatrix * mv;
            }`,
          fragmentShader: `
            varying vec3 vN;
            varying vec3 vV;
            uniform vec3 uColor;
            uniform float uOpacity;
            void main() {
              float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
              // 指数取 2.0（不是更大）：浅色元素（H、C）的壳在灰蓝背景上本来就淡，
              // 边缘带太窄会几乎看不见
              gl_FragColor = vec4(uColor, pow(f, 2.0) * uOpacity + 0.06);
            }`,
          transparent: true,
          depthWrite: false,
        })
      );
      this.ballGroup.add(shell);
      R = rVdw;
    }

    // 取景：正交相机 dist = 视窗半高，要装下外壳并留边
    this.cloudRadius = R;
    this.dist = Math.max(0.6, R * 1.35);
    this.target.set(0, 0, 0);
    this.axisGroup.scale.setScalar(R / 10);
    this._resize();
  }

  render(dt = 0.016, t = 0) {
    if (this.autoRotate && !this._drag) this.az += dt * 0.25;

    const isOrtho = this.mode === 'ball';
    const cam = isOrtho ? this.orthoCam : this.camera;
    // 透视相机：dist 是相机到目标的距离；正交相机：dist 是视窗半高，
    // 相机本身退到固定远处（120），远近只影响裁剪不影响大小
    const d = isOrtho ? 120 : this.dist;
    const sp = Math.sin(this.pol);
    cam.position.set(
      this.target.x + d * sp * Math.sin(this.az),
      this.target.y + d * Math.cos(this.pol),
      this.target.z + d * sp * Math.cos(this.az)
    );
    cam.lookAt(this.target);
    if (isOrtho) {
      cam.top = this.dist;
      cam.bottom = -this.dist;
      cam.right = this.dist * (this.aspect || 1);
      cam.left = -this.dist * (this.aspect || 1);
      cam.updateProjectionMatrix();
    }

    if (this.mode === 'shell' && this.shellAnim && this.orbit) {
      // 角度自己累加而不是直接乘全局时间 t：开关切换时电子不会瞬移，
      // 关掉后停在原地，再打开从停的位置接着转。
      this._orbitT = (this._orbitT || 0) + dt;
      for (const s of this.shellAnim) {
        const speed = 1.6 / s.n;
        for (const e of s.elecs) {
          const a = e.phase + this._orbitT * speed;
          const v = new THREE.Vector3(s.R * Math.cos(a), 0, s.R * Math.sin(a));
          v.applyEuler(new THREE.Euler(s.tiltX, 0, s.tiltZ));
          e.mesh.position.copy(v);
        }
      }
    }

    if (this.cloudMat) {
      this.cloudMat.uniforms.uScale.value = this.renderer.getPixelRatio();
    }

    this.renderer.render(this.scene, cam);
  }

  setPointSize(v) { this.pointSize = v; if (this.cloudMat) this.cloudMat.uniforms.uSize.value = v; }
  setOpacity(v) { this.opacity = v; if (this.cloudMat) this.cloudMat.uniforms.uOpacity.value = v; }
  setAxes(on) { this.axisGroup.visible = on; }
  setAutoRotate(on) { this.autoRotate = on; }
  setOrbit(on) { this.orbit = !!on; }
}
