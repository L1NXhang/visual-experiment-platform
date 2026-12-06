/**
 * macroFx.js — 重点反应的「风格化宏观现象」
 *
 * 定位：不是实验录像，也不追求全反应库真实模拟，而是用低成本 GPU 粒子
 * 把教材里最有画面感的现象（火焰、火星、水雾、沉淀、析铜）示意出来。
 * 每条特效都有文字标注「宏观示意」，避免与真实实验混淆。
 *
 * 生命周期：由 reactView 在 setReaction 时创建/销毁；
 * setProgress(t) 随反应进度 0..1 播放，t=1 后保留最终态（烟/沉淀）。
 */
import * as THREE from 'three';

/** 反应 id → 现象配方；没有列出的反应不显示宏观层 */
export const MACRO_RECIPES = {
  'na-o2-na2o2': { kind: 'fire', flame: ['#ffd36b', '#ff9a2e', '#ff6a1f'], smoke: '#f4e7b8', residue: '#f2df9a', label: '黄色火焰 · 淡黄色固体' },
  'mg-o2-mgo': { kind: 'fire', flame: ['#ffffff', '#dff3ff', '#9fd4ff'], smoke: '#ffffff', residue: '#f4f6f8', label: '耀眼白光 · 白色粉末' },
  'fe-o2-fe3o4': { kind: 'sparks', flame: ['#ffd27a', '#ff8a32', '#ffffff'], smoke: '#4a4f55', residue: '#20242a', label: '火星四射 · 黑色固体' },
  'h2-o2-h2o': { kind: 'fire', flame: ['#9fd8ff', '#6fb7ff', '#d9f2ff'], smoke: '#e8f4ff', residue: null, label: '淡蓝色火焰 · 水雾' },
  's-o2-so2': { kind: 'fire', flame: ['#8b7bff', '#5f54e8', '#b7a8ff'], smoke: '#d8d2ff', residue: null, label: '蓝紫色火焰 · 刺激性气体' },
  'c-o2-co2': { kind: 'fire', flame: ['#ffffff', '#ffe6b0', '#ff9a3c'], smoke: '#d7dde2', residue: null, label: '白光 · 生成 CO₂' },
  'al-fe2o3': { kind: 'sparks', flame: ['#fff1c4', '#ffb347', '#ff6a1f'], smoke: '#5b5148', residue: '#3a3028', label: '铝热反应 · 熔融铁' },
  'zn-cuso4': { kind: 'displacement', solution: '#2f7fc4', solutionEnd: '#a9d7e8', deposit: '#c86b4a', label: '锌表面析出红色铜 · 蓝色褪去' },
  'fe-cuso4': { kind: 'displacement', solution: '#2f7fc4', solutionEnd: '#9fc7a6', deposit: '#b85c42', label: '铁表面析出红色铜 · 溶液变浅绿' },
  'na2co3-caoh2': { kind: 'precipitate', solution: '#dfeef2', solutionEnd: '#eef6f7', deposit: '#f5f5f0', label: '生成白色 CaCO₃ 沉淀' },
  'agno3-hcl': { kind: 'precipitate', solution: '#dfeef2', solutionEnd: '#eef6f7', deposit: '#f2f0e6', label: '生成白色 AgCl 沉淀' },
};

function makeParticleTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,.75)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

export class MacroFx {
  /**
   * @param {THREE.Scene} scene
   * @param {object} recipe MACRO_RECIPES 项
   * @param {{x:number,y:number,z:number}} [anchor] 现象中心（世界坐标）
   */
  constructor(scene, recipe, anchor = { x: 0, y: -0.9, z: 0 }) {
    this.scene = scene;
    this.recipe = recipe;
    this.group = new THREE.Group();
    this.group.position.set(anchor.x, anchor.y, anchor.z);
    // 溶液类现象作为「小景」放在分子舞台侧下方，避免挡住微观结构
    if (!['fire', 'sparks'].includes(recipe.kind)) this.group.scale.setScalar(0.62);
    this.group.renderOrder = 5;
    scene.add(this.group);
    this.t = 0;
    this.clock = 0;
    this._tex = makeParticleTexture();
    this._particles = [];
    this._build();
  }

  _points(count, color, size, opacity, blending = THREE.AdditiveBlending) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const c = new THREE.Color(color);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = 0; pos[i * 3 + 1] = -999; pos[i * 3 + 2] = 0;
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size, map: this._tex, transparent: true, opacity,
      vertexColors: true, depthWrite: false, blending,
      sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.group.add(pts);
    return { pts, geo, pos, count };
  }

  _build() {
    const r = this.recipe;
    if (r.kind === 'fire' || r.kind === 'sparks') {
      this.flames = r.flame.map((c, i) => this._points(r.kind === 'sparks' ? 46 : 70, c, 0.55 - i * 0.1, 0.5));
      this.smoke = this._points(34, r.smoke, 0.9, 0.16, THREE.NormalBlending);
      // 每层火焰加一个大号柔光精灵，保证在明亮背景上也能看出「火焰」，
      // 而不是只有零散粒子。
      this.glows = r.flame.slice(0, 3).map((c, i) => {
        const mat = new THREE.SpriteMaterial({
          map: this._tex, color: new THREE.Color(c), transparent: true,
          opacity: 0.34 - i * 0.07, blending: THREE.AdditiveBlending,
          depthWrite: false, depthTest: false,
        });
        const sp = new THREE.Sprite(mat);
        sp.center.set(0.5, 0.18);
        sp.position.set((i - 1) * 0.22, -0.55 + i * 0.12, 0.2);
        sp.scale.set(2.0 + i * 0.55, 3.4 + i * 0.5, 1);
        sp.renderOrder = 8;
        this.group.add(sp);
        return sp;
      });
      this.light = new THREE.PointLight(new THREE.Color(r.flame[1] || r.flame[0]), 0, 18, 1.8);
      this.light.position.set(0, 1.2, 1.5);
      this.group.add(this.light);
    } else {
      // 溶液杯：半透明圆柱 + 液面 + 析出颗粒
      const glassGeo = new THREE.CylinderGeometry(1.55, 1.4, 2.5, 40, 1, true);
      const glassMat = new THREE.MeshPhysicalMaterial({
        color: 0xbcd9e8, roughness: 0.08, metalness: 0,
        transparent: true, opacity: 0.14, clearcoat: 1, side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.glass = new THREE.Mesh(glassGeo, glassMat);
      this.glass.position.y = 0.15;
      this.group.add(this.glass);

      this.liquidMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(r.solution), roughness: 0.25, metalness: 0,
        transparent: true, opacity: 0.42, clearcoat: 0.6,
        depthWrite: false,
      });
      this.liquid = new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.3, 1.7, 40), this.liquidMat);
      this.liquid.position.y = -0.15;
      this.group.add(this.liquid);

      this.surfaceMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(r.solution), transparent: true, opacity: 0.5, depthWrite: false,
      });
      this.surface = new THREE.Mesh(new THREE.CircleGeometry(1.42, 40), this.surfaceMat);
      this.surface.rotation.x = -Math.PI / 2;
      this.surface.position.y = 0.70;
      this.group.add(this.surface);

      this.deposit = this._points(r.kind === 'precipitate' ? 110 : 70, r.deposit, 0.16, 0.95, THREE.NormalBlending);
      // 初始藏到杯底下方，随进度出现
      for (let i = 0; i < this.deposit.count; i++) {
        const a = Math.random() * Math.PI * 2;
        const rr = Math.sqrt(Math.random()) * 1.15;
        this.deposit.pos[i * 3] = Math.cos(a) * rr;
        this.deposit.pos[i * 3 + 1] = -1.0 + Math.random() * 0.25;
        this.deposit.pos[i * 3 + 2] = Math.sin(a) * rr;
      }
      this.deposit.geo.attributes.position.needsUpdate = true;
      this.deposit.pts.visible = false;
    }
  }

  /** t: 反应进度；dt: 秒（用于火焰跳动） */
  update(t, dt = 0.016) {
    this.t = t;
    this.clock += dt;
    const k = THREE.MathUtils.smoothstep(t, 0.12, 0.55);
    const fadeOut = 1 - THREE.MathUtils.smoothstep(t, 0.72, 1);
    const r = this.recipe;

    if (r.kind === 'fire' || r.kind === 'sparks') {
      const intensity = k * (0.55 + 0.45 * Math.sin(this.clock * 11) ** 2) * (0.35 + 0.65 * fadeOut);
      if (this.light) this.light.intensity = intensity * 6;
      this.glows?.forEach((sp, i) => {
        sp.visible = t > 0.08 && t < 0.98;
        const flick = 1 + Math.sin(this.clock * (7 + i * 2) + i) * 0.08;
        sp.material.opacity = (0.30 - i * 0.06) * k * fadeOut * flick;
        sp.scale.y = (3.4 + i * 0.5) * flick;
      });
      this.flames?.forEach((f, layer) => {
        f.pts.visible = t > 0.08 && t < 0.98;
        f.pts.material.opacity = (0.18 + layer * 0.12) * k * fadeOut;
        for (let i = 0; i < f.count; i++) {
          const seed = i * 12.9898 + layer * 78.233;
          const life = ((this.clock * (r.kind === 'sparks' ? 0.9 : 0.55) + i / f.count) % 1);
          const angle = seed % (Math.PI * 2);
          const spread = r.kind === 'sparks' ? life * 2.8 : 0.35 * (1 - life);
          f.pos[i * 3] = Math.cos(angle) * spread + Math.sin(this.clock * 3 + i) * 0.08;
          f.pos[i * 3 + 1] = life * (r.kind === 'sparks' ? 3.4 : 2.4) - 0.4;
          f.pos[i * 3 + 2] = Math.sin(angle) * spread * 0.6;
        }
        f.geo.attributes.position.needsUpdate = true;
      });
      if (this.smoke) {
        this.smoke.pts.visible = t > 0.4;
        this.smoke.pts.material.opacity = 0.14 * THREE.MathUtils.smoothstep(t, 0.35, 0.8);
        for (let i = 0; i < this.smoke.count; i++) {
          const life = ((this.clock * 0.18 + i / this.smoke.count) % 1);
          const a = i * 2.4;
          this.smoke.pos[i * 3] = Math.cos(a) * life * 0.9;
          this.smoke.pos[i * 3 + 1] = 1.2 + life * 2.6;
          this.smoke.pos[i * 3 + 2] = Math.sin(a) * life * 0.6;
        }
        this.smoke.geo.attributes.position.needsUpdate = true;
      }
    } else {
      // 溶液颜色随反应进度从蓝变浅；析出颗粒逐渐显现
      const c0 = new THREE.Color(r.solution);
      const c1 = new THREE.Color(r.solutionEnd);
      const c = c0.clone().lerp(c1, k);
      this.liquidMat.color.copy(c);
      this.surfaceMat.color.copy(c);
      this.liquidMat.opacity = 0.30 + k * 0.16;
      this.deposit.pts.visible = t > 0.35;
      this.deposit.pts.material.opacity = 0.95 * THREE.MathUtils.smoothstep(t, 0.35, 0.85);
      if (r.kind === 'displacement') {
        // 析铜：颗粒附着在「金属片」一侧（杯内偏左），而不是均匀铺满杯底
        for (let i = 0; i < this.deposit.count; i++) {
          const p = THREE.MathUtils.smoothstep(t, 0.35 + (i % 10) * 0.01, 0.9);
          const seed = i * 3.7;
          this.deposit.pos[i * 3] = -0.55 + Math.sin(seed) * 0.18 * p;
          this.deposit.pos[i * 3 + 1] = -0.85 + p * (0.35 + ((i * 7) % 10) * 0.11);
          this.deposit.pos[i * 3 + 2] = Math.cos(seed) * 0.22;
        }
        this.deposit.geo.attributes.position.needsUpdate = true;
      }
    }
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      o.geometry?.dispose();
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
        else o.material.dispose();
      }
    });
    this._tex.dispose();
  }
}
