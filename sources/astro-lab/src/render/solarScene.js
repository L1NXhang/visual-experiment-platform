// 太阳系全景场景
// ---------------------------------------------------------------------------
// 物理层（位置、速度）全部来自 data/solar-system.js 与 physics/kepler.js，
// 这里只负责"把真实数据画出来"。任何比例压缩都在界面上明示。
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CONST, SUN, PLANETS, DWARF_PLANETS, MOON } from '../../data/solar-system.js';
import {
  heliocentricEcliptic, elementsAt, centuriesFromJ2000, julianDate,
  visViva, solveKepler, wrap180, DEG,
} from '../physics/kepler.js';
import {
  makeBodyCanvas, makeGlowCanvas, makeStarCanvas, makeRingCanvas, makeMilkyWayCanvas,
} from './textures.js';

const AU_UNITS = 60;              // 真实比例：1 au = 60 场景单位
const AU_KM = CONST.AU / 1000;    // 1 au = 149,597,870.7 km（只用于"米 → 千米"的读数换算）
const COMP_DIST_K = 14;           // 压缩比例：d = K · r^p（r 单位 au）
const COMP_DIST_P = 0.52;
const COMP_MOON_ORBIT = 1.7;      // 压缩比例下月球轨道半径（场景单位）
const SPIN_CAP_HOURS_PER_SEC = 6; // 高速时间流下自转显示上限（示意，见界面说明）

// 压缩比例下的天体半径（场景单位，纯示意）
const COMP_RADIUS = {
  sun: 5.5, mercury: 0.55, venus: 0.85, earth: 0.9, mars: 0.65,
  jupiter: 2.4, saturn: 2.0, uranus: 1.4, neptune: 1.35, pluto: 0.3, moon: 0.28,
};

const ORBIT_COLOR = {
  mercury: 0xb9b2a8, venus: 0xe6c98a, earth: 0x6fb7ff, mars: 0xe0734f,
  jupiter: 0xd9b48a, saturn: 0xe3cf9a, uranus: 0x9fe0e6, neptune: 0x6f8dff, pluto: 0xa89a90,
};

const RIM_COLOR = {
  earth: [0x6fb7ff, 0.85], venus: [0xf0c070, 0.55], mars: [0xe08a5a, 0.35],
  jupiter: [0xe8c9a0, 0.30], saturn: [0xe8d6a8, 0.28], uranus: [0x9fe8ee, 0.45], neptune: [0x6f9dff, 0.5],
};

const lerp = (a, b, t) => a + (b - a) * t;

const DEFS = [
  { ...SUN, kind: 'star' },
  ...PLANETS.map((p) => ({ ...p, kind: 'planet' })),
  { ...MOON, kind: 'moon', parent: 'earth' },
  ...DWARF_PLANETS.map((p) => ({ ...p, kind: 'dwarf' })),
];

function radiusM(def) {
  return def.radius ?? def.radiusMean ?? def.diameterEq / 2;
}

/** 月球相对地球的黄道坐标（au）。低精度模型：平黄经 + 一阶开普勒，含拱线进动。 */
function moonEcliptic(jd) {
  const d = jd - 2451545.0;
  const n = 360 / MOON.periodD;
  const L = 218.316 + n * d;                       // 平黄经
  const peri = 83.353 + (40.690 * d) / 365.25;     // 近日点黄经（含进动）
  const node = 125.045 - (19.355 * d) / 365.25;    // 升交点黄经（含退行）
  const e = MOON.e;
  const E = solveKepler(wrap180(L - peri), e) * DEG;
  const a = MOON.a / CONST.AU;
  const xp = a * (Math.cos(E) - e);
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const w = (peri - node) * DEG, O = node * DEG, I = MOON.inclination * DEG;
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), cI = Math.cos(I), sI = Math.sin(I);
  return {
    x: (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
    y: (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp,
    z: sw * sI * xp + cw * sI * yp,
  };
}

export class SolarScene {
  constructor({ stage, labels, onSelect }) {
    this.stage = stage;
    this.labelLayer = labels;
    this.onSelect = onSelect || (() => {});
    this.scale = 0;              // 0 = 压缩（示意），1 = 真实比例
    this.jd = julianDate(new Date());
    this.playing = true;
    this.speed = 7;              // 模拟天 / 真实秒
    this.selectedId = 'earth';
    this.focusId = null;
    this._focusT = 1;
    this._orbitsDirty = true;
    this._orbitJd = null;
    this._bodies = new Map();
    this._tmp = new THREE.Vector3();
    this._tmp2 = new THREE.Vector3();
    this._clock = new THREE.Clock();
    this._disposed = false;
    this._build();
    this._applyScale();
    this.setDate(this.jd, true);
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  // ------------------------------------------------------------------ 构建
  _build() {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setClearColor(0x04060b, 1);
    this.renderer = renderer;
    this.stage.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.01, 30000);
    camera.position.set(-34, 58, 128);
    this.camera = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.4;
    controls.maxDistance = 9000;
    controls.zoomSpeed = 0.9;
    this.controls = controls;

    // 光照：太阳在原点。decay = 0 表示不随距离衰减——否则外行星会黑成一片，
    // 教学上需要同时看清八颗行星的受光面。
    const sunLight = new THREE.PointLight(0xfff1dc, 3.4, 0, 0);
    scene.add(sunLight);
    scene.add(new THREE.AmbientLight(0x2a3a55, 0.85));

    this._buildBackground();
    this._buildBodies();
    this._buildOrbits();
    this._buildLabels();

    renderer.domElement.addEventListener('pointerdown', (e) => {
      this._downXY = [e.clientX, e.clientY];
    });
    renderer.domElement.addEventListener('pointerup', (e) => {
      const [x0, y0] = this._downXY || [e.clientX, e.clientY];
      if (Math.hypot(e.clientX - x0, e.clientY - y0) > 4) return; // 拖动不算点击
      const hit = this._pick(e.clientX, e.clientY);
      if (hit) this.select(hit, true);
    });
  }

  _buildBackground() {
    // 银河：示意性光带，不对应真实星图
    const mwTex = new THREE.CanvasTexture(makeMilkyWayCanvas());
    mwTex.colorSpace = THREE.SRGBColorSpace;
    const mw = new THREE.Mesh(
      new THREE.SphereGeometry(12000, 48, 24),
      new THREE.MeshBasicMaterial({ map: mwTex, side: THREE.BackSide, depthWrite: false, toneMapped: false }),
    );
    mw.rotation.set(1.05, 0.3, 0.25);
    this.scene.add(mw);

    // 恒星：星等分布近似（暗星多、亮星少）
    const N = 5200;
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 3);
    let seed = 20261205;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < N; i++) {
      const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, s = Math.sqrt(1 - u * u);
      pos[i * 3] = s * Math.cos(th) * 11000;
      pos[i * 3 + 1] = u * 11000;
      pos[i * 3 + 2] = s * Math.sin(th) * 11000;
      const mag = Math.pow(rnd(), 3.2);            // 0 暗 → 1 亮
      const warm = rnd();
      const b = 0.28 + 0.72 * mag;
      col[i * 3] = b * (0.82 + 0.18 * warm);
      col[i * 3 + 1] = b * 0.9;
      col[i * 3 + 2] = b * (1.0 - 0.16 * warm);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const starTex = new THREE.CanvasTexture(makeStarCanvas());
    const stars = new THREE.Points(g, new THREE.PointsMaterial({
      size: 2.1, sizeAttenuation: false, map: starTex, vertexColors: true,
      transparent: true, depthWrite: false, toneMapped: false,
    }));
    this.scene.add(stars);
  }

  _buildBodies() {
    const texCache = new Map();
    const tex = (id) => {
      if (!texCache.has(id)) {
        const t = new THREE.CanvasTexture(makeBodyCanvas(id));
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 4;
        texCache.set(id, t);
      }
      return texCache.get(id);
    };

    for (const def of DEFS) {
      const group = new THREE.Group();
      const tilt = new THREE.Group();
      tilt.rotation.z = (def.obliquity ?? 0) * DEG;
      group.add(tilt);

      const isStar = def.kind === 'star';
      const mat = isStar
        ? new THREE.MeshBasicMaterial({ map: tex(def.id), toneMapped: false })
        : new THREE.MeshStandardMaterial({ map: tex(def.id), roughness: 0.92, metalness: 0 });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), mat);
      tilt.add(mesh);

      // 临边辉光：让行星在暗背景上有大气感的轮廓
      let rim = null;
      const rimCfg = RIM_COLOR[def.id];
      if (rimCfg) {
        rim = new THREE.Mesh(
          new THREE.SphereGeometry(1.035, 48, 32),
          new THREE.ShaderMaterial({
            uniforms: {
              color: { value: new THREE.Color(rimCfg[0]) },
              intensity: { value: rimCfg[1] },
            },
            vertexShader: `varying vec3 vN; varying vec3 vV;
              void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0);
                vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
                gl_Position = projectionMatrix * mv; }`,
            fragmentShader: `uniform vec3 color; uniform float intensity; varying vec3 vN; varying vec3 vV;
              void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.6);
                gl_FragColor = vec4(color * f * intensity, f * intensity); }`,
            transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
          }),
        );
        tilt.add(rim);
      }

      // 土星环
      let ring = null;
      if (def.id === 'saturn') {
        const inner = 1.28, outer = 2.32;
        const rg = new THREE.RingGeometry(inner, outer, 128, 1);
        const p = rg.attributes.position, uv = rg.attributes.uv;
        for (let i = 0; i < p.count; i++) {
          const r = Math.hypot(p.getX(i), p.getY(i));
          uv.setXY(i, (r - inner) / (outer - inner), 0.5);
        }
        const rt = new THREE.CanvasTexture(makeRingCanvas());
        rt.colorSpace = THREE.SRGBColorSpace;
        ring = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({
          map: rt, transparent: true, side: THREE.DoubleSide, depthWrite: false,
        }));
        ring.rotation.x = -Math.PI / 2;
        tilt.add(ring);
      }

      // 太阳辉光
      let glow = null;
      if (isStar) {
        const gt = new THREE.CanvasTexture(makeGlowCanvas());
        gt.colorSpace = THREE.SRGBColorSpace;
        glow = new THREE.Sprite(new THREE.SpriteMaterial({
          map: gt, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, transparent: true,
        }));
        group.add(glow);
      }

      this.scene.add(group);
      this._bodies.set(def.id, {
        def, group, tilt, mesh, rim, ring, glow,
        radiusComp: COMP_RADIUS[def.id] ?? 0.3,
        // 真实比例：半径（米）换算成 au 再乘场景单位。注意必须用 CONST.AU（米），
        // 用千米会差 1000 倍——真实比例下太阳会变成 279 个场景单位的巨球。
        radiusTrue: (radiusM(def) / CONST.AU) * AU_UNITS,
        radiusNow: 1,
        pos: new THREE.Vector3(),
        live: null,
        spin: Math.random() * Math.PI * 2,
      });
    }
  }

  _buildOrbits() {
    this._orbitLines = new Map();
    for (const def of DEFS) {
      if (def.kind === 'star' || def.kind === 'moon') continue;
      if (!def.el && def.kind === 'dwarf') {
        // 矮行星没有 JPL 根数：用 NASA 表格的平均值画一个近似圆轨道，界面上标注"近似"
        def.el = null;
      }
      const n = def.id === 'neptune' || def.id === 'pluto' ? 512 : 256;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((n + 1) * 3), 3));
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({
        color: ORBIT_COLOR[def.id] ?? 0x8899aa, transparent: true, opacity: def.kind === 'dwarf' ? 0.16 : 0.34,
        depthWrite: false,
      }));
      line.frustumCulled = false;
      this.scene.add(line);
      this._orbitLines.set(def.id, { line, n });
    }
    // 月球轨道挂在地球位置上的一个组里
    this._moonOrbit = new THREE.Group();
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(129 * 3), 3));
    const ml = new THREE.Line(mg, new THREE.LineBasicMaterial({ color: 0x9aa4b2, transparent: true, opacity: 0.3, depthWrite: false }));
    ml.frustumCulled = false;
    this._moonOrbit.add(ml);
    this.scene.add(this._moonOrbit);
  }

  _buildLabels() {
    this._labels = new Map();
    for (const def of DEFS) {
      const el = document.createElement('button');
      el.className = 'label';
      el.type = 'button';
      el.dataset.id = def.id;
      el.innerHTML = `<i class="label-dot"></i><span class="label-name">${def.cn}</span>`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.select(def.id, true);
      });
      this.labelLayer.appendChild(el);
      this._labels.set(def.id, { el, shown: true });
    }
  }

  // ------------------------------------------------------------------ 比例
  _mapDist(rAu) {
    const comp = COMP_DIST_K * Math.pow(rAu, COMP_DIST_P);
    const truth = rAu * AU_UNITS;
    return lerp(comp, truth, this.scale);
  }

  _applyScale() {
    for (const b of this._bodies.values()) {
      b.radiusNow = lerp(b.radiusComp, b.radiusTrue, this.scale);
      b.mesh.scale.setScalar(b.radiusNow);
      if (b.rim) b.rim.scale.setScalar(b.radiusNow);
      if (b.ring) b.ring.scale.setScalar(b.radiusNow);
      if (b.glow) b.glow.scale.setScalar(b.radiusNow * 4.2);
    }
    this._orbitsDirty = true;
    if (this._focusTarget) this._focusToDist = Math.max(this._bodies.get(this._focusTarget).radiusNow * 7, 0.35);
  }

  setScale(s) {
    this.scale = Math.min(1, Math.max(0, s));
    this._applyScale();
    // 比例一变，位置和轨道线都要立刻重算——否则暂停状态下会显示旧比例的位置
    this._updatePositions();
    this._rebuildOrbits();
    this._orbitJd = this.jd;
  }

  // ------------------------------------------------------------------ 时间
  setDate(jd, force = false) {
    this.jd = jd;
    this._updatePositions();
    if (force || this._orbitJd === null || Math.abs(jd - this._orbitJd) > 60) {
      this._rebuildOrbits();
      this._orbitJd = jd;
    }
  }

  setPlaying(v) { this.playing = !!v; }
  setSpeed(daysPerSec) { this.speed = daysPerSec; }

  _updatePositions() {
    const T = centuriesFromJ2000(this.jd);
    for (const b of this._bodies.values()) {
      const def = b.def;
      if (def.kind === 'star') {
        b.pos.set(0, 0, 0);
        b.live = { rAu: 0, rKm: 0, vKms: 0, T };
        continue;
      }
      if (def.kind === 'moon') {
        const m = moonEcliptic(this.jd);
        const earth = this._bodies.get('earth');
        const r = Math.hypot(m.x, m.y, m.z);
        const d = lerp(COMP_MOON_ORBIT, (MOON.a / CONST.AU) * AU_UNITS, this.scale);
        const k = d / r;
        b.pos.set(earth.pos.x + m.x * k, earth.pos.y + m.z * k, earth.pos.z - m.y * k);
        const gmEM = CONST.G * (5.9722e24 + MOON.mass);
        b.live = {
          rAu: r, rKm: r * AU_KM,
          vKms: visViva(gmEM, r * CONST.AU, MOON.a) / 1000,
          T,
        };
        continue;
      }
      if (!def.el) {
        // 矮行星：NASA 表格给的是平均日心距与周期，按圆轨道近似（界面标注"近似"）
        const a = def.nasa.distFromSun / CONST.AU;
        const period = def.nasa.periodD;
        const ang = ((this.jd - 2451545.0) / period) * Math.PI * 2 + 0.6;
        const inc = def.nasa.inclination * DEG;
        const x = a * Math.cos(ang), y = a * Math.sin(ang) * Math.cos(inc), z = a * Math.sin(ang) * Math.sin(inc);
        const r = Math.hypot(x, y, z);
        const d = this._mapDist(r), k = d / r;
        b.pos.set(x * k, z * k, -y * k);
        b.live = { rAu: r, rKm: r * AU_KM, vKms: visViva(SUN.gm, r * CONST.AU, a * CONST.AU) / 1000, T, approx: true };
        continue;
      }
      const st = heliocentricEcliptic(def, this.jd);
      const d = this._mapDist(st.r), k = d / st.r;
      b.pos.set(st.x * k, st.z * k, -st.y * k);
      b.live = {
        rAu: st.r, rKm: st.r * AU_KM,
        vKms: visViva(SUN.gm, st.r * CONST.AU, st.a * CONST.AU) / 1000,
        aAu: st.a, e: st.e, incDeg: st.I, T,
      };
    }
    for (const b of this._bodies.values()) b.group.position.copy(b.pos);
    this._moonOrbit.position.copy(this._bodies.get('earth').pos);
  }

  _rebuildOrbits() {
    const T = centuriesFromJ2000(this.jd);
    for (const [id, o] of this._orbitLines) {
      const def = this._bodies.get(id).def;
      const arr = o.line.geometry.attributes.position.array;
      let a, e, I, w, O;
      if (def.el) {
        const el = elementsAt(def, T);
        a = el.a; e = el.e; I = el.I * DEG; w = (el.longPeri - el.longNode) * DEG; O = el.longNode * DEG;
      } else {
        a = def.nasa.distFromSun / CONST.AU; e = def.nasa.eccentricity;
        I = def.nasa.inclination * DEG; w = 0; O = 0;
      }
      const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), cI = Math.cos(I), sI = Math.sin(I);
      for (let i = 0; i <= o.n; i++) {
        const E = (i / o.n) * Math.PI * 2;
        const xp = a * (Math.cos(E) - e);
        const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
        const x = (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp;
        const y = (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp;
        const z = sw * sI * xp + cw * sI * yp;
        const r = Math.hypot(x, y, z);
        const k = this._mapDist(r) / r;
        arr[i * 3] = x * k;
        arr[i * 3 + 1] = z * k;
        arr[i * 3 + 2] = -y * k;
      }
      o.line.geometry.attributes.position.needsUpdate = true;
    }
    // 月球轨道
    const arr = this._moonOrbit.children[0].geometry.attributes.position.array;
    const d = lerp(COMP_MOON_ORBIT, (MOON.a / CONST.AU) * AU_UNITS, this.scale);
    for (let i = 0; i <= 128; i++) {
      const t = (i / 128) * Math.PI * 2;
      arr[i * 3] = Math.cos(t) * d;
      arr[i * 3 + 1] = Math.sin(t) * Math.sin(MOON.inclination * DEG) * d;
      arr[i * 3 + 2] = -Math.sin(t) * Math.cos(MOON.inclination * DEG) * d;
    }
    this._moonOrbit.children[0].geometry.attributes.position.needsUpdate = true;
  }

  // ------------------------------------------------------------------ 选择与聚焦
  select(id, focus = false) {
    if (!this._bodies.has(id)) return;
    this.selectedId = id;
    for (const [bid, l] of this._labels) l.el.classList.toggle('is-selected', bid === id);
    if (focus) this.focus(id);
    this.onSelect(id, this.getLive(id));
  }

  focus(id) {
    const b = this._bodies.get(id);
    this._focusTarget = id;
    this._focusT = 0;
    this._focusFromTarget = this.controls.target.clone();
    this._focusFromDist = this.camera.position.distanceTo(this.controls.target);
    this._focusToDist = Math.max(b.radiusNow * 7, 0.35);
  }

  getLive(id) {
    const b = this._bodies.get(id);
    if (!b) return null;
    const def = b.def;
    const truthDist = (b.live?.rAu ?? 0) * AU_UNITS;
    const nowDist = b.pos.length();
    return {
      id,
      def,
      live: b.live,
      // 相对真实比例的放大倍数，界面上如实显示
      distFactor: truthDist > 0 ? nowDist / truthDist : 1,
      radiusFactor: b.radiusNow / b.radiusTrue,
    };
  }

  _pick(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    let best = null, bestD = Infinity;
    for (const [id, b] of this._bodies) {
      // 用包围球做拾取，真实比例下天体小到亚像素也能点中
      const r = Math.max(b.radiusNow, this.camera.position.distanceTo(b.pos) * 0.012);
      const sphere = new THREE.Sphere(b.pos, r);
      const hit = ray.ray.intersectsSphere(sphere);
      if (hit) {
        const d = this.camera.position.distanceTo(b.pos);
        if (d < bestD) { bestD = d; best = id; }
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ 帧循环
  resize() {
    const w = this.stage.clientWidth || window.innerWidth;
    const h = this.stage.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this._w = w;
    this._h = h;
  }

  start() {
    const tick = () => {
      if (this._disposed) return;
      if (!this._suspended) this._frame();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** 模型模式打开时暂停渲染，避免与 2D 画布抢帧 */
  setSuspended(v) { this._suspended = !!v; }

  _frame() {
    const dt = Math.min(this._clock.getDelta(), 0.1);
    if (this.playing) {
      this.setDate(this.jd + this.speed * dt);
      const simHoursPerSec = Math.min(this.speed * 24, SPIN_CAP_HOURS_PER_SEC);
      for (const b of this._bodies.values()) {
        const p = b.def.rotationPeriodH;
        if (!p) continue;
        b.spin += dt * ((Math.PI * 2) / Math.abs(p)) * simHoursPerSec * Math.sign(p);
        b.mesh.rotation.y = b.spin;
      }
    }

    // 跟随聚焦天体
    if (this._focusTarget) {
      const b = this._bodies.get(this._focusTarget);
      this._focusT = Math.min(1, this._focusT + dt / 1.1);
      const t = 1 - Math.pow(1 - this._focusT, 3);
      if (this._focusT < 1) {
        // 飞行动画期间：目标点与相机距离都由动画驱动
        const target = this._tmp.copy(this._focusFromTarget).lerp(b.pos, t);
        const dir = this._tmp2.copy(this.camera.position).sub(this.controls.target);
        const dist = lerp(this._focusFromDist, this._focusToDist, t);
        if (dir.lengthSq() < 1e-9) dir.set(0, 0.4, 1);
        dir.normalize();
        this.controls.target.copy(target);
        this.camera.position.copy(target).addScaledVector(dir, dist);
      } else {
        // 动画结束后只让目标点继续跟着天体走；距离交还给 OrbitControls，
        // 否则每帧都把相机距离写死，滚轮缩放会永久失效。
        const delta = this._tmp.copy(b.pos).sub(this.controls.target);
        this.controls.target.add(delta);
        this.camera.position.add(delta);
      }
    }

    this.controls.update();

    // 真实比例下太阳会小到亚像素：给辉光一个随相机距离变化的最小视大小，
    // 保证它在任何缩放下都是个可见的亮点（否则"真实比例"里太阳直接消失）。
    const sun = this._bodies.get('sun');
    if (sun?.glow) {
      const dcam = this.camera.position.distanceTo(sun.pos);
      sun.glow.scale.setScalar(Math.max(sun.radiusNow * 4.2, dcam * 0.016));
    }

    this.renderer.render(this.scene, this.camera);
    this.frameCount = (this.frameCount || 0) + 1;
    this._updateLabels();
  }

  _updateLabels() {
    const placed = [];
    const order = [...this._bodies.entries()].sort(
      (p, q) => this.camera.position.distanceTo(p[1].pos) - this.camera.position.distanceTo(q[1].pos),
    );
    for (const [id, b] of order) {
      const l = this._labels.get(id);
      const v = this._tmp.copy(b.pos).project(this.camera);
      const visible = v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
      let show = visible;
      if (show) {
        const x = (v.x * 0.5 + 0.5) * this._w;
        const y = (-v.y * 0.5 + 0.5) * this._h;
        // 简单避让：与已放置标签重叠的（远的那个）隐藏
        const box = { x0: x - 4, x1: x + 62, y0: y - 12, y1: y + 12 };
        const hit = placed.some((p) => !(box.x1 < p.x0 || box.x0 > p.x1 || box.y1 < p.y0 || box.y0 > p.y1));
        if (hit && id !== this.selectedId) show = false;
        else {
          placed.push(box);
          l.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
        }
      }
      if (show !== l.shown) {
        l.el.classList.toggle('is-hidden', !show);
        l.shown = show;
      }
    }
  }

  dispose() {
    this._disposed = true;
    this.renderer.dispose();
  }
}
