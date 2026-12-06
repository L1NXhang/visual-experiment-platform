// 程序化噪声与贴图生成
// ---------------------------------------------------------------------------
// 全部贴图在运行时用 canvas 生成，不依赖任何外部图片文件，
// 这样产物才能保持"单文件、离线可开、零外部请求"。
// ---------------------------------------------------------------------------

/** 整数格点哈希 → [0,1) */
function hash3(ix, iy, iz, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(iz, 2147483647) ^ Math.imul(seed, 144665);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 三维值噪声，返回 [0,1] */
export function vnoise3(x, y, z, seed = 1) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const c000 = hash3(ix, iy, iz, seed), c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed), c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed), c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed), c111 = hash3(ix + 1, iy + 1, iz + 1, seed);
  const x00 = c000 + (c100 - c000) * u, x10 = c010 + (c110 - c010) * u;
  const x01 = c001 + (c101 - c001) * u, x11 = c011 + (c111 - c011) * u;
  const y0 = x00 + (x10 - x00) * v, y1 = x01 + (x11 - x01) * v;
  return y0 + (y1 - y0) * w;
}

/** 分形布朗运动，返回 [0,1] */
export function fbm3(x, y, z, seed = 1, oct = 5) {
  let amp = 0.5, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise3(x * freq, y * freq, z * freq, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/**
 * 画一颗天体的等距柱状贴图。
 * paint(lon, lat, x, y, z) 返回 [r,g,b]（0–1）。
 * 在球面上取噪声坐标，所以经度方向天然无缝。
 */
function paintEquirect(w, h, paint) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let j = 0; j < h; j++) {
    const lat = Math.PI / 2 - (j / (h - 1)) * Math.PI; // 第 0 行是北极
    const cl = Math.cos(lat), sl = Math.sin(lat);
    for (let i = 0; i < w; i++) {
      const lon = (i / w) * Math.PI * 2 - Math.PI;
      const x = cl * Math.cos(lon), y = sl, z = cl * Math.sin(lon);
      const c = paint(lon, lat, x, y, z);
      const k = (j * w + i) * 4;
      d[k] = clamp01(c[0]) * 255;
      d[k + 1] = clamp01(c[1]) * 255;
      d[k + 2] = clamp01(c[2]) * 255;
      d[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

// 各天体的配色与纹理逻辑。全部是"示意性写实"：颜色与云带取自公开观测印象，
// 不是实测反照率图；结构（条带、极冠、陨击坑）只用于辨认天体。
const PAINTERS = {
  sun(lon, lat, x, y, z) {
    const g = fbm3(x * 6, y * 6, z * 6, 11, 5);
    const fine = fbm3(x * 22, y * 22, z * 22, 23, 3);
    const t = clamp01(g * 0.75 + fine * 0.35);
    const hot = [1.0, 0.93, 0.72], mid = [1.0, 0.72, 0.25], cool = [0.93, 0.42, 0.10];
    return t > 0.55 ? mix3(mid, hot, (t - 0.55) / 0.45) : mix3(cool, mid, t / 0.55);
  },
  mercury(lon, lat, x, y, z) {
    const base = fbm3(x * 3.2, y * 3.2, z * 3.2, 31, 5);
    const fine = fbm3(x * 14, y * 14, z * 14, 37, 3);
    const crater = smooth(0.62, 0.72, fbm3(x * 9, y * 9, z * 9, 41, 2));
    let c = mix3([0.42, 0.39, 0.37], [0.68, 0.65, 0.61], clamp01(base * 0.7 + fine * 0.4));
    c = mix3(c, [0.30, 0.28, 0.27], crater * 0.55);
    return c;
  },
  venus(lon, lat, x, y, z) {
    const swirl = fbm3(x * 2.2, y * 5.5, z * 2.2, 53, 5);
    const band = Math.sin(lat * 9 + swirl * 4) * 0.5 + 0.5;
    return mix3([0.76, 0.60, 0.34], [0.95, 0.85, 0.60], clamp01(swirl * 0.65 + band * 0.35));
  },
  earth(lon, lat, x, y, z) {
    const land = fbm3(x * 2.1, y * 2.1, z * 2.1, 61, 6);
    const detail = fbm3(x * 9, y * 9, z * 9, 67, 4);
    const isLand = smooth(0.52, 0.58, land + (detail - 0.5) * 0.18);
    const ocean = mix3([0.03, 0.12, 0.30], [0.07, 0.26, 0.48], clamp01(detail * 1.2));
    const ground = mix3([0.16, 0.33, 0.14], [0.46, 0.38, 0.22], smooth(0.45, 0.75, detail));
    let c = mix3(ocean, ground, isLand);
    const ice = smooth(1.16, 1.32, Math.abs(lat) + (detail - 0.5) * 0.25);
    c = mix3(c, [0.93, 0.96, 0.98], ice);
    const cloud = smooth(0.52, 0.72, fbm3(x * 4.5, y * 7, z * 4.5, 71, 5));
    return mix3(c, [0.97, 0.98, 1.0], cloud * 0.72);
  },
  mars(lon, lat, x, y, z) {
    const albedo = fbm3(x * 2.6, y * 2.6, z * 2.6, 83, 5);
    const fine = fbm3(x * 12, y * 12, z * 12, 89, 3);
    let c = mix3([0.34, 0.17, 0.11], [0.72, 0.36, 0.19], clamp01(albedo * 0.8 + fine * 0.3));
    const cap = smooth(1.30, 1.42, Math.abs(lat) + (fine - 0.5) * 0.2);
    return mix3(c, [0.92, 0.90, 0.88], cap);
  },
  jupiter(lon, lat, x, y, z) {
    const turb = fbm3(x * 3, y * 9, z * 3, 101, 5);
    const band = Math.sin(lat * 15 + turb * 3.2) * 0.5 + 0.5;
    const fine = fbm3(x * 14, y * 22, z * 14, 103, 3);
    let c = mix3([0.58, 0.40, 0.26], [0.90, 0.83, 0.70], clamp01(band * 0.75 + fine * 0.3));
    // 大红斑：南纬 22° 附近的一个椭圆斑
    const dLat = (lat + 0.38) / 0.11, dLon = lon / 0.26;
    const spot = Math.exp(-(dLat * dLat + dLon * dLon));
    return mix3(c, [0.74, 0.36, 0.24], spot * 0.75);
  },
  saturn(lon, lat, x, y, z) {
    const turb = fbm3(x * 2.5, y * 8, z * 2.5, 113, 4);
    const band = Math.sin(lat * 18 + turb * 2.2) * 0.5 + 0.5;
    return mix3([0.66, 0.54, 0.34], [0.90, 0.81, 0.58], clamp01(band * 0.8 + turb * 0.25));
  },
  uranus(lon, lat, x, y, z) {
    const band = Math.sin(lat * 6) * 0.5 + 0.5;
    const haze = fbm3(x * 2, y * 5, z * 2, 127, 3);
    return mix3([0.60, 0.80, 0.84], [0.76, 0.91, 0.93], clamp01(band * 0.5 + haze * 0.5));
  },
  neptune(lon, lat, x, y, z) {
    const band = Math.sin(lat * 8 + fbm3(x * 3, y * 7, z * 3, 131, 4) * 2.5) * 0.5 + 0.5;
    let c = mix3([0.16, 0.30, 0.68], [0.34, 0.55, 0.90], band);
    const dLat = (lat + 0.36) / 0.10, dLon = lon / 0.22;
    const spot = Math.exp(-(dLat * dLat + dLon * dLon));
    return mix3(c, [0.10, 0.18, 0.45], spot * 0.6);
  },
  moon(lon, lat, x, y, z) {
    const maria = fbm3(x * 2.4, y * 2.4, z * 2.4, 141, 5);
    const crater = smooth(0.60, 0.70, fbm3(x * 11, y * 11, z * 11, 149, 2));
    let c = mix3([0.36, 0.36, 0.37], [0.74, 0.73, 0.71], clamp01(maria * 1.1));
    return mix3(c, [0.28, 0.28, 0.29], crater * 0.45);
  },
  pluto(lon, lat, x, y, z) {
    const t = fbm3(x * 2.6, y * 2.6, z * 2.6, 151, 5);
    return mix3([0.52, 0.42, 0.36], [0.86, 0.78, 0.68], clamp01(t * 1.1));
  },
};

const TEX_SIZE = {
  sun: [512, 256], earth: [1024, 512], jupiter: [1024, 512], saturn: [512, 256],
  mars: [512, 256], venus: [512, 256], mercury: [256, 128], uranus: [256, 128],
  neptune: [256, 128], moon: [256, 128], pluto: [256, 128],
};

export function makeBodyCanvas(id) {
  const [w, h] = TEX_SIZE[id] || [256, 128];
  return paintEquirect(w, h, PAINTERS[id]);
}

/** 太阳辉光：径向渐变，加色混合 */
export function makeGlowCanvas() {
  const s = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0.0, 'rgba(255,244,214,1)');
  g.addColorStop(0.18, 'rgba(255,214,140,0.72)');
  g.addColorStop(0.42, 'rgba(255,160,70,0.26)');
  g.addColorStop(0.72, 'rgba(255,120,40,0.07)');
  g.addColorStop(1.0, 'rgba(255,110,30,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return cv;
}

/** 星点：柔和圆点 */
export function makeStarCanvas() {
  const s = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return cv;
}

/** 土星环：沿半径方向的明暗条带（u = 归一化半径） */
export function makeRingCanvas() {
  const w = 512, h = 4;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < w; i++) {
    const u = i / (w - 1);
    // C 环暗、B 环亮、卡西尼缝暗、A 环中等
    let a = 0;
    if (u > 0.02 && u < 0.22) a = 0.28 + 0.10 * Math.sin(u * 90);
    else if (u >= 0.22 && u < 0.60) a = 0.78 + 0.14 * Math.sin(u * 140);
    else if (u >= 0.60 && u < 0.66) a = 0.10;
    else if (u >= 0.66 && u < 0.96) a = 0.55 + 0.10 * Math.sin(u * 120);
    else a = 0;
    a *= 0.85 + 0.15 * vnoise3(u * 60, 0.5, 0.5, 7);
    for (let j = 0; j < h; j++) {
      const k = (j * w + i) * 4;
      img.data[k] = 226;
      img.data[k + 1] = 208;
      img.data[k + 2] = 172;
      img.data[k + 3] = clamp01(a) * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

/** 银河：一条沿大圆的暗淡光带 + 尘埃暗带（示意，不对应真实星图） */
export function makeMilkyWayCanvas() {
  const w = 1024, h = 512;
  return paintEquirect(w, h, (lon, lat, x, y, z) => {
    const band = Math.exp(-Math.pow(lat / 0.22, 2));
    const cloud = fbm3(x * 3.2, y * 3.2, z * 3.2, 211, 5);
    const dust = smooth(0.42, 0.66, fbm3(x * 5.5, y * 5.5, z * 5.5, 223, 4));
    const core = Math.exp(-Math.pow(lon / 0.9, 2)) * band;
    let v = band * (0.25 + 0.9 * cloud) * (1 - 0.62 * dust) + core * 0.35;
    v = clamp01(v) * 0.16;
    return [v * 0.82 + core * 0.012, v * 0.88, v * 1.0];
  });
}
