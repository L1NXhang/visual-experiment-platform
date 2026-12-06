/**
 * studio.js — 统一的「冷色摄影棚」视觉层
 *
 * 目标：让微观分子舞台与宏观实验室（chemlab template）的冷灰蓝背景、
 * 柔和顶部光、玻璃仪器高光保持同一质感。
 *
 * 设计要点：
 *  1. 背景画在场景里（alpha:false + preserveDrawingBuffer），保证探针
 *     canvas.toDataURL() 截图仍然有底色，不会变成透明/黑色。
 *  2. 环境反射用 PMREM + 程序化「竖向柔光箱」场景现算，零 HDR 外链，
 *     单文件离线可用。清漆层（clearcoat）依赖环境贴图才有高光。
 *  3. 正交相机继续保留：教学结构判断不能有近大远小。
 */
import * as THREE from 'three';

/** 与宏观实验室 body 渐变同源，再叠一层右上柔光与暗角 */
export const STAGE_COLORS = {
  top: '#4a545e',
  mid1: '#3a434c',
  mid2: '#2b3239',
  bottom: '#1d2228',
  glow: 'rgba(186, 214, 232, 0.20)',
};

function paintStudio(g, w, h) {
  // 无缝摄影棚背景：使用连续的纵向渐变 + 大面积柔光，不画「墙 / 实验台」
  // 的硬分界线。之前在 76% 高度画了一条地平线和一段突然加深的台面，
  // 不同高度的屏幕上会出现明显色差断层。
  const base = g.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, '#35414b');
  base.addColorStop(0.28, '#2d3842');
  base.addColorStop(0.55, '#232d35');
  base.addColorStop(0.78, '#19222a');
  base.addColorStop(1, '#111820');
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);

  // 顶部柔光箱：中心略偏左，光斑边缘完全消融在底色里
  const key = g.createRadialGradient(
    w * 0.46, -h * 0.18, 0,
    w * 0.46, -h * 0.18, Math.max(w, h) * 0.92
  );
  key.addColorStop(0, 'rgba(206, 226, 240, 0.24)');
  key.addColorStop(0.30, 'rgba(184, 208, 224, 0.10)');
  key.addColorStop(0.68, 'rgba(160, 190, 210, 0.025)');
  key.addColorStop(1, 'rgba(160, 190, 210, 0)');
  g.fillStyle = key;
  g.fillRect(0, 0, w, h);

  // 右侧冷色轮廓光，增加空间纵深但不形成额外色块
  const rim = g.createRadialGradient(
    w * 0.92, h * 0.38, 0,
    w * 0.92, h * 0.38, Math.max(w, h) * 0.62
  );
  rim.addColorStop(0, 'rgba(126, 168, 190, 0.10)');
  rim.addColorStop(0.55, 'rgba(126, 168, 190, 0.03)');
  rim.addColorStop(1, 'rgba(126, 168, 190, 0)');
  g.fillStyle = rim;
  g.fillRect(0, 0, w, h);

  // 底部很轻的反光，让分子像悬浮在摄影棚里；不用直线、不突然压暗
  const floor = g.createRadialGradient(
    w * 0.5, h * 0.86, 0,
    w * 0.5, h * 0.86, Math.max(w, h) * 0.56
  );
  floor.addColorStop(0, 'rgba(104, 138, 154, 0.075)');
  floor.addColorStop(0.55, 'rgba(80, 110, 126, 0.025)');
  floor.addColorStop(1, 'rgba(80, 110, 126, 0)');
  g.fillStyle = floor;
  g.fillRect(0, 0, w, h);

  // 暗角：把视线收回到舞台中央；最大浓度比旧版低，避免底部发黑
  const vig = g.createRadialGradient(
    w * 0.5, h * 0.44, Math.min(w, h) * 0.42,
    w * 0.5, h * 0.5, Math.max(w, h) * 0.82
  );
  vig.addColorStop(0, 'rgba(4, 8, 11, 0)');
  vig.addColorStop(0.70, 'rgba(4, 8, 11, 0.10)');
  vig.addColorStop(1, 'rgba(4, 8, 11, 0.38)');
  g.fillStyle = vig;
  g.fillRect(0, 0, w, h);

  // 细颗粒：用可平铺的噪声纹理而不是稀疏的 1px 点，
  // 既能消除大面积渐变的 8-bit 色带，也不会出现随机闪烁。
  const noise = document.createElement('canvas');
  noise.width = noise.height = 128;
  const ng = noise.getContext('2d');
  const img = ng.createImageData(128, 128);
  let seed = 20261206;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    const v = rand() > 0.5 ? 255 : 0;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = Math.round(8 + rand() * 14);
  }
  ng.putImageData(img, 0, 0);
  const pat = g.createPattern(noise, 'repeat');
  if (pat) {
    g.globalAlpha = 0.5;
    g.fillStyle = pat;
    g.fillRect(0, 0, w, h);
    g.globalAlpha = 1;
  }
}

/** 生成摄影棚背景纹理（尺寸跟视口，上限 2048） */
export function makeStudioTexture(opts = {}) {
  const w = Math.max(2, Math.min(2048, Math.round(opts.w || 1600)));
  const h = Math.max(2, Math.min(2048, Math.round(opts.h || 900)));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paintStudio(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 场景背景按视口比例更新：比例不变就复用 */
export function syncStudioBackground(scene, w, h) {
  const aspect = (w || 1600) / (h || 900);
  const cur = scene.userData.__studioBg;
  if (cur && Math.abs(cur.aspect - aspect) < 0.02) return cur.tex;
  if (cur?.tex?.dispose) cur.tex.dispose();
  const tex = makeStudioTexture({ w, h });
  scene.userData.__studioBg = { tex, aspect };
  scene.background = tex;
  return tex;
}

/** Canvas 2D（反应网络图）用同一套背景，按尺寸缓存 */
let cache = null, cacheW = 0, cacheH = 0;
export function fillStudio2D(g, w, h) {
  const cw = Math.max(2, Math.round(w)), ch = Math.max(2, Math.round(h));
  if (!cache || cacheW !== cw || cacheH !== ch) {
    cache = document.createElement('canvas');
    cache.width = cw;
    cache.height = ch;
    paintStudio(cache.getContext('2d'), cw, ch);
    cacheW = cw; cacheH = ch;
  }
  g.drawImage(cache, 0, 0, w, h);
}

/* ------------------------------------------------------------------ 环境反射 */

let envRT = null;

/**
 * 程序化柔光箱环境：深色房间 + 顶部大柔光 + 左右两条竖直灯带。
 * 只生成一次，所有视图共享一张 PMREM；不需要任何外部 HDR。
 */
export function ensureEnvironment(renderer) {
  if (envRT) return envRT.texture;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const room = new THREE.Mesh(
    new THREE.SphereGeometry(50, 32, 16),
    new THREE.MeshBasicMaterial({ color: 0x202a33, side: THREE.BackSide })
  );
  envScene.add(room);

  const panel = (w, h, color, intensity, pos, lookAt = true) => {
    const c = new THREE.Color(color).multiplyScalar(intensity);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })
    );
    m.position.set(...pos);
    if (lookAt) m.lookAt(0, 0, 0);
    envScene.add(m);
    return m;
  };

  // 顶部大面积柔光（主光箱）
  panel(18, 12, 0xeaf4ff, 5.2, [0, 16, 6]);
  // 右侧竖直条形灯：在球面/清漆表面形成标志性的竖向高光
  panel(3.2, 16, 0xd6ecff, 4.0, [13, 4, 4]);
  // 左侧冷色补光条
  panel(2.4, 12, 0x9fc8e8, 1.7, [-12, 1, -2]);
  // 后方轮廓光
  panel(8, 6, 0xffffff, 2.4, [0, 5, -14]);
  // 底部反光板（很弱，避免原子球下半部死黑）
  panel(14, 10, 0x8fa6b8, 0.5, [0, -12, 3]);

  envRT = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  envScene.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) o.material.dispose();
  });
  return envRT.texture;
}

/**
 * 安装渲染器的统一色彩管线。
 * ACES Filmic + sRGB 输出 + 适度曝光：高光滚降更接近真实摄影，
 * 红色氧原子不会糊成一片，白色氢球也保留层次。
 */
export function installColorPipeline(renderer, exposure = 1.06) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
}

/** 统一三点布光：主光（暖白）+ 冷补光 + 轮廓光，并启用环境反射 */
export function installStudioLights(scene, renderer, opts = {}) {
  const env = ensureEnvironment(renderer);
  scene.environment = env;
  scene.environmentIntensity = opts.envIntensity ?? 0.55;

  const hemi = new THREE.HemisphereLight(0xdceaf6, 0x141a20, 0.55);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff4e6, 2.1);
  key.position.set(6, 10, 8);
  scene.add(key);

  const fill = new THREE.DirectionalLight(0xa9c8ff, 0.7);
  fill.position.set(-8, -2, -4);
  scene.add(fill);

  const rim = new THREE.DirectionalLight(0xd8f2ff, 1.15);
  rim.position.set(-3, 6, -9);
  scene.add(rim);

  return { hemi, key, fill, rim };
}

/* ------------------------------------------------------------------ 材质 */

/**
 * 原子球：物理清漆材质。
 * clearcoat 模拟球体表面的一层透明釉面，envMap 提供竖向柔光箱反射；
 * 保留 CPK 本色，不做金属化（原子不是金属珠）。
 */
export function makeAtomMaterial(color, opts = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color),
    roughness: opts.roughness ?? 0.24,
    metalness: 0.0,
    clearcoat: opts.clearcoat ?? 0.85,
    clearcoatRoughness: 0.16,
    envMapIntensity: opts.envMapIntensity ?? 0.9,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    ...(opts.extra || {}),
  });
}

/** 化学键：略深的哑光陶瓷/金属质感，避免和原子抢视觉 */
export function makeBondMaterial(color = 0x9aa6b2, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? 0.34,
    metalness: opts.metalness ?? 0.32,
    envMapIntensity: opts.envMapIntensity ?? 0.75,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    ...(opts.extra || {}),
  });
}
